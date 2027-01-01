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
	"net/http"

	"code.vikunja.io/api/pkg/db"
	"code.vikunja.io/api/pkg/models"

	"github.com/danielgtaylor/huma/v2"
)

func init() { AddRouteRegistrar(RegisterProjectProgressRoutes) }

func RegisterProjectProgressRoutes(api huma.API) {
	Register(api, huma.Operation{
		OperationID: "projects-progress-list",
		Summary:     "Get the task progress of projects",
		Description: "Returns task counts, the planned time left and the next due date per project, ordered by project id. Each project only counts its own tasks: subprojects are not rolled up into their parent. Without project_ids it covers every project the caller can read except archived ones; an archived project is returned when its id is asked for. Ids the caller can't read, trashed projects, saved filters and the Favorites project are left out without an error. Link shares only see their own project.",
		Method:      http.MethodGet,
		Path:        "/projects/progress",
		Tags:        []string{"projects"},
	}, projectsProgressList)
}

type projectProgressListBody struct {
	Body Paginated[*models.ProjectProgress]
}

func projectsProgressList(ctx context.Context, in *struct {
	PageParams
	ProjectIDs []int64 `query:"project_ids,explode" maxItems:"250" doc:"Only return these projects. Repeatable."`
}) (*projectProgressListBody, error) {
	a, err := authFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	s := db.NewSession()
	defer s.Close()

	progress, total, err := models.GetProjectsProgress(s, a, in.ProjectIDs, in.Page, in.PerPage)
	if err != nil {
		return nil, translateDomainError(err)
	}
	return &projectProgressListBody{Body: NewPaginated(progress, total, in.Page, in.PerPage)}, nil
}
