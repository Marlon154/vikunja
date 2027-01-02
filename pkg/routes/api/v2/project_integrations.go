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
	"code.vikunja.io/api/pkg/db"
	"code.vikunja.io/api/pkg/models"
	"code.vikunja.io/api/pkg/modules/humabridge"
	"code.vikunja.io/api/pkg/web/handler"

	"github.com/danielgtaylor/huma/v2"
)

type projectIntegrationListBody struct {
	Body Paginated[*models.ProjectIntegration]
}

// RegisterProjectIntegrationRoutes wires the integrations of a project onto the Huma API. Without a route to
// get a single one, AutoPatch adds no PATCH, so updates are PUT only.
func RegisterProjectIntegrationRoutes(api huma.API) {
	if !config.IntegrationsEnabled.GetBool() {
		return
	}

	tags := []string{"integrations"}

	Register(api, huma.Operation{
		OperationID: "project-integrations-list",
		Summary:     "List a project's integrations",
		Description: "Returns the external services the project imports tasks from, paginated, with the result of their last sync. Requires write access to the project. Credentials are never included, has_credential tells whether one is saved.",
		Method:      http.MethodGet,
		Path:        "/projects/{project}/integrations",
		Tags:        tags,
	}, projectIntegrationsList)

	Register(api, huma.Operation{
		OperationID: "project-integrations-create",
		Summary:     "Create an integration in a project",
		Description: "Imports tasks from an external service into the project and keeps them up to date, starting within a minute. The service is not contacted while saving, so a wrong credential or repository shows up as last_error after the first sync. Only for the owner of the project, unless allow_member_integrations of the project allows it for everyone with write access. Link shares can't create integrations.\n\nThe available providers are listed as integration_providers in the info endpoint.\n\ngithub and gitea import issues. They need an access token as credential, or the account_id of an integration account of the authenticated user on the same server. Their config has these keys: repository (required, a url, or owner/name on github.com), labels (a list, issues need all of them), assignee (a username, on github also none or *) and include_pull_requests (off by default).\n\noutlook imports the events of the user's main calendar. It has no credential, use the connect endpoint after creating it. Its config has these keys: days_ahead (1 to 90, defaults to 30) and include_private (off by default).\n\ncaldav imports the upcoming events and open tasks of a calendar on a CalDAV server. It needs the password of the user there as credential, or the account_id of an integration account of the authenticated user with the same username on the same server. API tokens can't use the account_id of a caldav account. Its config has these keys: url (required, the https address of a single calendar), username (required), import_events and import_tasks (at least one has to be true), days_ahead (only for events, 1 to 90, defaults to 30) and include_private (off by default).",
		Method:      http.MethodPost,
		Path:        "/projects/{project}/integrations",
		Tags:        tags,
	}, projectIntegrationsCreate)

	Register(api, huma.Operation{
		OperationID: "project-integrations-update",
		Summary:     "Update an integration",
		Description: "Replaces the settings and syncs again within a minute. Only the owner of the project can change the integrations of others, and turning one on again is up to its own owner. Users who may not add integrations to the project can only turn theirs off. The provider can't be changed. Without a credential and account_id the saved access is kept, with two exceptions. A saved credential has to be sent again when the config points to another server. And when someone other than the owner changes the config, they become the owner and have to send their own credential or account_id. The config of an integration with only_selected can't be changed.",
		Method:      http.MethodPut,
		Path:        "/projects/{project}/integrations/{integration}",
		Tags:        tags,
	}, projectIntegrationsUpdate)

	Register(api, huma.Operation{
		OperationID: "project-integrations-delete",
		Summary:     "Delete an integration",
		Description: "Only for the owner of the integration and the owner of the project. Stops importing and deletes the saved credential. Tasks which were already imported stay in the project.",
		Method:      http.MethodDelete,
		Path:        "/projects/{project}/integrations/{integration}",
		Tags:        tags,
	}, projectIntegrationsDelete)

	Register(api, huma.Operation{
		OperationID:   "project-integrations-sync",
		Summary:       "Sync an integration now",
		Description:   "Only for the owner of the integration and the owner of the project. Schedules a sync which starts within a minute, without waiting for the poll interval. While the external service limits our requests, next_sync_at stays when the limit ends.",
		Method:        http.MethodPost,
		Path:          "/projects/{project}/integrations/{integration}/sync",
		Tags:          tags,
		DefaultStatus: http.StatusAccepted,
	}, projectIntegrationsSync)

	Register(api, huma.Operation{
		OperationID:   "project-integrations-connect",
		Summary:       "Connect an integration by signing in",
		Description:   "Returns the url where the user signs in to the external service. It sends them back to the frontend with a code and a state, which have to be passed to the callback endpoint by the same user within 10 minutes. Only for providers with a sign-in, like outlook.",
		Method:        http.MethodPost,
		Path:          "/projects/{project}/integrations/{integration}/connect",
		Tags:          tags,
		DefaultStatus: http.StatusOK,
	}, projectIntegrationsConnect)

	Register(api, huma.Operation{
		OperationID:   "integrations-callback",
		Summary:       "Finish connecting an integration",
		Description:   "Saves the access the user granted while signing in, makes them the owner of the integration and starts a sync within a minute. Refuses with 400 if the state is expired, already used or belongs to another user, with 409 and the code 20007 if the config was changed since the sign-in started, and with 502 if the external service doesn't accept the code.",
		Method:        http.MethodPost,
		Path:          "/integrations/callback",
		Tags:          tags,
		DefaultStatus: http.StatusOK,
	}, integrationsCallback)
}

func init() { AddRouteRegistrar(RegisterProjectIntegrationRoutes) }

type integrationConnectBody struct {
	Body struct {
		URL string `json:"url" doc:"Where the user signs in to the external service."`
	}
}

func isAPITokenRequest(ctx context.Context) bool {
	ec := humabridge.EchoContextFrom(ctx)
	return ec != nil && (*ec).Get("api_token") != nil
}

func projectIntegrationsList(ctx context.Context, in *struct {
	ProjectID int64 `path:"project"`
	PageParams
}) (*projectIntegrationListBody, error) {
	a, err := authFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	result, _, total, err := handler.DoReadAll(ctx, &models.ProjectIntegration{ProjectID: in.ProjectID}, a, "", in.Page, in.PerPage)
	if err != nil {
		return nil, translateDomainError(err)
	}
	items, ok := result.([]*models.ProjectIntegration)
	if !ok {
		return nil, fmt.Errorf("projectIntegrations.ReadAll returned unexpected type %T (expected []*models.ProjectIntegration)", result)
	}
	return &projectIntegrationListBody{Body: NewPaginated(items, total, in.Page, in.PerPage)}, nil
}

func projectIntegrationsCreate(ctx context.Context, in *struct {
	ProjectID int64 `path:"project"`
	Body      models.ProjectIntegration
}) (*singleBody[models.ProjectIntegration], error) {
	a, err := authFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	in.Body.ProjectID = in.ProjectID
	in.Body.ByAPIToken = isAPITokenRequest(ctx)
	if err := handler.DoCreate(ctx, &in.Body, a); err != nil {
		return nil, translateDomainError(err)
	}
	return &singleBody[models.ProjectIntegration]{Body: &in.Body}, nil
}

func projectIntegrationsUpdate(ctx context.Context, in *struct {
	ProjectID int64 `path:"project"`
	ID        int64 `path:"integration"`
	Body      models.ProjectIntegration
}) (*singleBody[models.ProjectIntegration], error) {
	a, err := authFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	in.Body.ID = in.ID
	in.Body.ProjectID = in.ProjectID
	in.Body.ByAPIToken = isAPITokenRequest(ctx)
	if err := handler.DoUpdate(ctx, &in.Body, a); err != nil {
		return nil, translateDomainError(err)
	}
	return &singleBody[models.ProjectIntegration]{Body: &in.Body}, nil
}

func projectIntegrationsDelete(ctx context.Context, in *struct {
	ProjectID int64 `path:"project"`
	ID        int64 `path:"integration"`
}) (*emptyBody, error) {
	a, err := authFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	integration := &models.ProjectIntegration{
		ID:        in.ID,
		ProjectID: in.ProjectID,
	}
	if err := handler.DoDelete(ctx, integration, a); err != nil {
		return nil, translateDomainError(err)
	}
	return &emptyBody{}, nil
}

func projectIntegrationsSync(ctx context.Context, in *struct {
	ProjectID int64 `path:"project"`
	ID        int64 `path:"integration"`
}) (*singleBody[models.ProjectIntegration], error) {
	a, err := authFromCtx(ctx)
	if err != nil {
		return nil, err
	}

	s := db.NewSession()
	defer s.Close()

	integration := &models.ProjectIntegration{
		ID:        in.ID,
		ProjectID: in.ProjectID,
	}
	can, err := integration.CanUpdate(s, a)
	if err != nil {
		return nil, translateDomainError(err)
	}
	if !can {
		return nil, huma.Error403Forbidden("forbidden")
	}
	if err := integration.SyncNow(s); err != nil {
		return nil, translateDomainError(err)
	}
	if err := s.Commit(); err != nil {
		return nil, translateDomainError(err)
	}
	return &singleBody[models.ProjectIntegration]{Body: integration}, nil
}

func projectIntegrationsConnect(ctx context.Context, in *struct {
	ProjectID int64 `path:"project"`
	ID        int64 `path:"integration"`
}) (*integrationConnectBody, error) {
	a, err := authFromCtx(ctx)
	if err != nil {
		return nil, err
	}

	s := db.NewSession()
	defer s.Close()

	integration := &models.ProjectIntegration{
		ID:        in.ID,
		ProjectID: in.ProjectID,
	}
	can, err := integration.CanConnect(s, a)
	if err != nil {
		return nil, translateDomainError(err)
	}
	if !can {
		return nil, huma.Error403Forbidden("forbidden")
	}
	url, err := integration.StartConnect(s, a)
	if err != nil {
		return nil, translateDomainError(err)
	}
	response := &integrationConnectBody{}
	response.Body.URL = url
	return response, nil
}

func integrationsCallback(ctx context.Context, in *struct {
	Body struct {
		Code  string `json:"code" minLength:"1" doc:"The code the external service handed to the frontend."`
		State string `json:"state" minLength:"1" doc:"The state the external service handed to the frontend. It is single-use."`
	}
}) (*singleBody[models.ProjectIntegration], error) {
	a, err := authFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	integration, err := models.FinishIntegrationConnect(ctx, a, in.Body.Code, in.Body.State)
	if err != nil {
		return nil, translateDomainError(err)
	}
	return &singleBody[models.ProjectIntegration]{Body: integration}, nil
}
