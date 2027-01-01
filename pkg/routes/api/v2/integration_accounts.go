// Vikunja is a to-do list application to facilitate your life.
// Copyright 2018-present Vikunja and contributors. All rights reserved.
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU Affero General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU Affero General Public License for more details.
//
// You should have received a copy of the GNU Affero General Public License
// along with this program.  If not, see <https://www.gnu.org/licenses/>.

package apiv2

import (
	"context"
	"fmt"
	"net/http"

	"code.vikunja.io/api/pkg/config"
	"code.vikunja.io/api/pkg/models"
	"code.vikunja.io/api/pkg/web/handler"

	"github.com/danielgtaylor/huma/v2"
)

type integrationAccountListBody struct {
	Body Paginated[*models.IntegrationAccount]
}

type integrationRepositoriesBody struct {
	Body struct {
		Repositories []string `json:"repositories" doc:"In the form an integration has them in its config."`
	}
}

type integrationCalendarsBody struct {
	Body struct {
		Calendars []*models.IntegrationCalendar `json:"calendars"`
	}
}

type integrationIssueListBody struct {
	Body Paginated[*models.IntegrationIssue]
}

// RegisterIntegrationAccountRoutes wires the integration accounts of a user onto the Huma API. The /user/ prefix keeps
// them out of the API tokens.
func RegisterIntegrationAccountRoutes(api huma.API) {
	if !config.IntegrationsEnabled.GetBool() {
		return
	}

	tags := []string{"integrations"}

	Register(api, huma.Operation{
		OperationID: "integration-accounts-list",
		Summary:     "List your integration accounts",
		Description: "Returns the accounts the authenticated user saved for external services, paginated. Credentials are never included.",
		Method:      http.MethodGet,
		Path:        "/user/integration-accounts",
		Tags:        tags,
	}, integrationAccountsList)

	Register(api, huma.Operation{
		OperationID: "integration-accounts-create",
		Summary:     "Create an integration account",
		Description: "Saves the access to an external service, so it can be used for several integrations instead of entering it for each. github and gitea need an access token which may read issues. caldav needs the username and password of the user there. The service is not contacted while saving, so a wrong credential shows up when it is used. Nobody else can see or use the account.",
		Method:      http.MethodPost,
		Path:        "/user/integration-accounts",
		Tags:        tags,
	}, integrationAccountsCreate)

	Register(api, huma.Operation{
		OperationID: "integration-accounts-update",
		Summary:     "Update an integration account",
		Description: "Changes the title and, if one is sent, the credential. With a new credential all integrations which use this account sync again within a minute.",
		Method:      http.MethodPut,
		Path:        "/user/integration-accounts/{account}",
		Tags:        tags,
	}, integrationAccountsUpdate)

	Register(api, huma.Operation{
		OperationID: "integration-accounts-delete",
		Summary:     "Delete an integration account",
		Description: "Deletes the saved credential. Imported tasks stay, but integrations which use this account stop with the error auth_failed until they get another account or credential.",
		Method:      http.MethodDelete,
		Path:        "/user/integration-accounts/{account}",
		Tags:        tags,
	}, integrationAccountsDelete)

	Register(api, huma.Operation{
		OperationID: "integration-accounts-repositories",
		Summary:     "List the repositories of an integration account",
		Description: "Asks the external service for the repositories which have issues. The list is empty if the token can only read issues, which on gitea is not enough to list repositories, and it can be incomplete for accounts with very many. If the service can't be read, the error has the code 20006 and the reason in its details.",
		Method:      http.MethodGet,
		Path:        "/user/integration-accounts/{account}/repositories",
		Tags:        tags,
	}, integrationAccountsRepositories)

	Register(api, huma.Operation{
		OperationID: "integration-accounts-calendars",
		Summary:     "List the calendars of an integration account",
		Description: "Asks the CalDAV server for all calendars of the user which can contain events or tasks, including those others shared with them. To import one, create an integration in a project with the account_id, and with the url of the calendar and the username of the account in its config. Calendars on another domain than the server of the account are left out. Only for caldav. If the server can't be read, the error has the code 20006 and the reason in its details.",
		Method:      http.MethodGet,
		Path:        "/user/integration-accounts/{account}/calendars",
		Tags:        tags,
	}, integrationAccountsCalendars)

	Register(api, huma.Operation{
		OperationID: "integration-accounts-issues",
		Summary:     "List the open issues of an integration account",
		Description: "Asks the external service for the open issues of all repositories, without pull requests. On gitea this includes the public repositories of everyone else on the server, use owner or repository to leave them out. On github only the first 1000 can be read, and without owner or repository only those of the 6 owners whose repositories changed last. The number of items per page is fixed. If the service can't be read, the error has the code 20006 and the reason in its details.",
		Method:      http.MethodGet,
		Path:        "/user/integration-accounts/{account}/issues",
		Tags:        tags,
	}, integrationAccountsIssues)

	Register(api, huma.Operation{
		OperationID:   "integration-accounts-import",
		Summary:       "Import selected issues",
		Description:   "Creates a task for every issue and keeps it up to date from then on, through one integration per repository which only looks at selected issues. If the project already has one of this user which is turned off or failing, it uses this account from now on. Requires write access to the project. Closed issues and those which were already imported are skipped. If one of the issues can't be read, none is imported.",
		Method:        http.MethodPost,
		Path:          "/user/integration-accounts/{account}/import",
		Tags:          tags,
		DefaultStatus: http.StatusOK,
	}, integrationAccountsImport)
}

func init() { AddRouteRegistrar(RegisterIntegrationAccountRoutes) }

func integrationAccountsList(ctx context.Context, in *PageParams) (*integrationAccountListBody, error) {
	a, err := authFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	result, _, total, err := handler.DoReadAll(ctx, &models.IntegrationAccount{}, a, "", in.Page, in.PerPage)
	if err != nil {
		return nil, translateDomainError(err)
	}
	items, ok := result.([]*models.IntegrationAccount)
	if !ok {
		return nil, fmt.Errorf("integrationAccounts.ReadAll returned unexpected type %T (expected []*models.IntegrationAccount)", result)
	}
	return &integrationAccountListBody{Body: NewPaginated(items, total, in.Page, in.PerPage)}, nil
}

func integrationAccountsCreate(ctx context.Context, in *struct {
	Body models.IntegrationAccount
}) (*singleBody[models.IntegrationAccount], error) {
	a, err := authFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	if err := handler.DoCreate(ctx, &in.Body, a); err != nil {
		return nil, translateDomainError(err)
	}
	return &singleBody[models.IntegrationAccount]{Body: &in.Body}, nil
}

func integrationAccountsUpdate(ctx context.Context, in *struct {
	ID   int64 `path:"account"`
	Body models.IntegrationAccount
}) (*singleBody[models.IntegrationAccount], error) {
	a, err := authFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	in.Body.ID = in.ID
	if err := handler.DoUpdate(ctx, &in.Body, a); err != nil {
		return nil, translateDomainError(err)
	}
	return &singleBody[models.IntegrationAccount]{Body: &in.Body}, nil
}

func integrationAccountsDelete(ctx context.Context, in *struct {
	ID int64 `path:"account"`
}) (*emptyBody, error) {
	a, err := authFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	if err := handler.DoDelete(ctx, &models.IntegrationAccount{ID: in.ID}, a); err != nil {
		return nil, translateDomainError(err)
	}
	return &emptyBody{}, nil
}

func integrationAccountsRepositories(ctx context.Context, in *struct {
	ID int64 `path:"account"`
}) (*integrationRepositoriesBody, error) {
	a, err := authFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	repositories, err := models.ListIntegrationRepositories(ctx, a, in.ID)
	if err != nil {
		return nil, translateDomainError(err)
	}
	response := &integrationRepositoriesBody{}
	response.Body.Repositories = repositories
	return response, nil
}

func integrationAccountsCalendars(ctx context.Context, in *struct {
	ID int64 `path:"account"`
}) (*integrationCalendarsBody, error) {
	a, err := authFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	calendars, err := models.ListIntegrationCalendars(ctx, a, in.ID)
	if err != nil {
		return nil, translateDomainError(err)
	}
	response := &integrationCalendarsBody{}
	response.Body.Calendars = calendars
	return response, nil
}

func integrationAccountsIssues(ctx context.Context, in *struct {
	ID         int64  `path:"account"`
	Page       int    `query:"page" default:"1" minimum:"1" doc:"1-based page number."`
	Q          string `query:"q" doc:"Only issues which contain these words."`
	Repository string `query:"repository" doc:"Only issues of this repository, in the form an integration has it in its config."`
	Owner      string `query:"owner" doc:"Only issues of repositories which belong to this user or organization. Ignored with a repository."`
	ProjectID  int64  `query:"project" minimum:"0" doc:"The project to import to, to see which issues it already has. Requires write access to it."`
}) (*integrationIssueListBody, error) {
	a, err := authFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	page, err := models.ListIntegrationIssues(ctx, a, in.ID, in.ProjectID, &models.IntegrationIssueFilter{
		Repository: in.Repository,
		Owner:      in.Owner,
		Search:     in.Q,
		Page:       in.Page,
	})
	if err != nil {
		return nil, translateDomainError(err)
	}
	return &integrationIssueListBody{Body: NewPaginated(page.Issues, page.Total, in.Page, page.PerPage)}, nil
}

func integrationAccountsImport(ctx context.Context, in *struct {
	ID   int64 `path:"account"`
	Body struct {
		ProjectID int64                      `json:"project_id" required:"true" minimum:"1" doc:"The project to create the tasks in."`
		Issues    []*models.IntegrationIssue `json:"issues" required:"true" minItems:"1" maxItems:"100" doc:"The issues to import, only repository and number are used."`
	}
}) (*singleBody[models.IntegrationIssueImport], error) {
	a, err := authFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	result, err := models.ImportIntegrationIssues(ctx, a, in.ID, in.Body.ProjectID, in.Body.Issues)
	if err != nil {
		return nil, translateDomainError(err)
	}
	return &singleBody[models.IntegrationIssueImport]{Body: result}, nil
}
