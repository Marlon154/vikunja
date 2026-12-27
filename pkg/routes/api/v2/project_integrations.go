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
		Description: "Imports tasks from an external service into the project and keeps them up to date, starting within a minute. The service is not contacted while saving, so a wrong credential or source shows up as last_error after the first sync. Requires write access to the project, and link shares can't create integrations.\n\nThe providers github and gitea import issues. Their credential is an access token, and their config has these keys: repository (required, a url, or owner/name on github.com), labels (a list, issues need all of them), assignee (a username, on github also none or *) and include_pull_requests (off by default).\n\nThe provider mealie imports the items of a shopping list. Its credential is an API token, and its config has the key shopping_list (required, the url of the list's page). Items which are checked off or removed in Mealie complete their task.",
		Method:      http.MethodPost,
		Path:        "/projects/{project}/integrations",
		Tags:        tags,
	}, projectIntegrationsCreate)

	Register(api, huma.Operation{
		OperationID: "project-integrations-update",
		Summary:     "Update an integration",
		Description: "Replaces the settings and syncs again within a minute. The provider can't be changed. An empty credential keeps the saved one, except when someone other than the owner changes the config: they become the owner and have to send their own credential.",
		Method:      http.MethodPut,
		Path:        "/projects/{project}/integrations/{integration}",
		Tags:        tags,
	}, projectIntegrationsUpdate)

	Register(api, huma.Operation{
		OperationID: "project-integrations-delete",
		Summary:     "Delete an integration",
		Description: "Stops importing and deletes the saved credential. Tasks which were already imported stay in the project.",
		Method:      http.MethodDelete,
		Path:        "/projects/{project}/integrations/{integration}",
		Tags:        tags,
	}, projectIntegrationsDelete)

	Register(api, huma.Operation{
		OperationID:   "project-integrations-sync",
		Summary:       "Sync an integration now",
		Description:   "Schedules a sync which starts within a minute, without waiting for the poll interval. While the external service limits our requests, next_sync_at stays when the limit ends.",
		Method:        http.MethodPost,
		Path:          "/projects/{project}/integrations/{integration}/sync",
		Tags:          tags,
		DefaultStatus: http.StatusAccepted,
	}, projectIntegrationsSync)
}

func init() { AddRouteRegistrar(RegisterProjectIntegrationRoutes) }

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
