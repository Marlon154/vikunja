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

	"code.vikunja.io/api/pkg/models"
	"code.vikunja.io/api/pkg/web/handler"

	"github.com/danielgtaylor/huma/v2"
)

type taskPlaceListBody struct {
	Body Paginated[*models.TaskPlaceReference]
}

// RegisterTaskPlaceRoutes wires the places of a task onto the Huma API.
func RegisterTaskPlaceRoutes(api huma.API) {
	tags := []string{"places"}

	Register(api, huma.Operation{
		OperationID: "task-places-list",
		Summary:     "List the places of a task",
		Description: "Returns the id and title of the places attached to the given task, those of other users included. Addresses and coordinates are only available to the owner of a place through /places. Requires read access to the task. Not available to link shares.",
		Method:      http.MethodGet,
		Path:        "/tasks/{task}/places",
		Tags:        tags,
	}, taskPlacesList)

	Register(api, huma.Operation{
		OperationID: "task-places-create",
		Summary:     "Add a place to a task",
		Description: "Attaches one of the authenticated user's own places to the given task. Everyone who can read the task then sees the title of the place. Requires write access to the task. Fails if the place is already on the task.",
		Method:      http.MethodPost,
		Path:        "/tasks/{task}/places",
		Tags:        tags,
	}, taskPlacesCreate)

	Register(api, huma.Operation{
		OperationID: "task-places-delete",
		Summary:     "Remove a place from a task",
		Description: "Detaches a place from the given task. Write access to the task is enough, the place can belong to someone else.",
		Method:      http.MethodDelete,
		Path:        "/tasks/{task}/places/{place}",
		Tags:        tags,
	}, taskPlacesDelete)
}

func init() { AddRouteRegistrar(RegisterTaskPlaceRoutes) }

func taskPlacesList(ctx context.Context, in *struct {
	TaskID int64 `path:"task"`
	ListParams
}) (*taskPlaceListBody, error) {
	a, err := authFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	result, _, total, err := handler.DoReadAll(ctx, &models.TaskPlace{TaskID: in.TaskID}, a, in.Q, in.Page, in.PerPage)
	if err != nil {
		return nil, translateDomainError(err)
	}
	items, ok := result.([]*models.TaskPlaceReference)
	if !ok {
		return nil, fmt.Errorf("taskPlaces.ReadAll returned unexpected type %T (expected []*models.TaskPlaceReference)", result)
	}
	return &taskPlaceListBody{Body: NewPaginated(items, total, in.Page, in.PerPage)}, nil
}

func taskPlacesCreate(ctx context.Context, in *struct {
	TaskID int64 `path:"task"`
	Body   models.TaskPlace
}) (*singleBody[models.TaskPlace], error) {
	a, err := authFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	in.Body.TaskID = in.TaskID
	if err := handler.DoCreate(ctx, &in.Body, a); err != nil {
		return nil, translateDomainError(err)
	}
	return &singleBody[models.TaskPlace]{Body: &in.Body}, nil
}

func taskPlacesDelete(ctx context.Context, in *struct {
	TaskID  int64 `path:"task"`
	PlaceID int64 `path:"place"`
}) (*emptyBody, error) {
	a, err := authFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	link := &models.TaskPlace{
		TaskID:  in.TaskID,
		PlaceID: in.PlaceID,
	}
	if err := handler.DoDelete(ctx, link, a); err != nil {
		return nil, translateDomainError(err)
	}
	return &emptyBody{}, nil
}
