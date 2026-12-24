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
	"github.com/danielgtaylor/huma/v2/conditional"
)

type placeListBody struct {
	Body Paginated[*models.Place]
}

// RegisterPlaceRoutes wires Place CRUD onto the Huma API.
func RegisterPlaceRoutes(api huma.API) { //nolint:dupl // every CRUD resource registers the same five operations
	tags := []string{"places"}

	Register(api, huma.Operation{
		OperationID: "places-list",
		Summary:     "List places",
		Description: "Returns the authenticated user's own places with all their spots, oldest first. Places of other users are never included, not even those on shared tasks. The search only matches the title, never an address or coordinates. Not available to link shares.",
		Method:      http.MethodGet,
		Path:        "/places",
		Tags:        tags,
	}, placesList)

	Register(api, huma.Operation{
		OperationID: "places-read",
		Summary:     "Get a place",
		Description: "Returns a single place with all its spots. Only the owner may read it; everyone else sees its id and title on the tasks it is attached to. Sends an ETag; pass it as If-None-Match on a later read to get a 304 Not Modified.",
		Method:      http.MethodGet,
		Path:        "/places/{id}",
		Tags:        tags,
	}, placesRead)

	Register(api, huma.Operation{
		OperationID: "places-create",
		Summary:     "Create a place",
		Description: "Creates a place; the authenticated user becomes its owner. A place without spots is allowed.",
		Method:      http.MethodPost,
		Path:        "/places",
		Tags:        tags,
	}, placesCreate)

	Register(api, huma.Operation{
		OperationID: "places-update",
		Summary:     "Update a place",
		Description: "Replaces the title and all spots of a place, so leaving out the spots removes them. Only the owner may update it. Use PATCH for a partial update; a PATCH with spots also replaces all of them.",
		Method:      http.MethodPut,
		Path:        "/places/{id}",
		Tags:        tags,
	}, placesUpdate)

	Register(api, huma.Operation{
		OperationID: "places-delete",
		Summary:     "Delete a place",
		Description: "Deletes a place and removes it from every task it is attached to. Only the owner may delete it.",
		Method:      http.MethodDelete,
		Path:        "/places/{id}",
		Tags:        tags,
	}, placesDelete)
}

func init() { AddRouteRegistrar(RegisterPlaceRoutes) }

func placesList(ctx context.Context, in *ListParams) (*placeListBody, error) {
	a, err := authFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	result, _, total, err := handler.DoReadAll(ctx, &models.Place{}, a, in.Q, in.Page, in.PerPage)
	if err != nil {
		return nil, translateDomainError(err)
	}
	items, ok := result.([]*models.Place)
	if !ok {
		return nil, fmt.Errorf("places.ReadAll returned unexpected type %T (expected []*models.Place)", result)
	}
	return &placeListBody{Body: NewPaginated(items, total, in.Page, in.PerPage)}, nil
}

type placeReadBody struct {
	models.Place
	MaxPermission models.Permission `json:"max_permission" readOnly:"true" doc:"The maximum permission the requesting user has on this place. Always 2 (admin), because only the owner can read it."`
}

func placesRead(ctx context.Context, in *struct {
	ID int64 `path:"id"`
	conditional.Params
}) (*singleReadBody[placeReadBody], error) {
	a, err := authFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	place := &models.Place{ID: in.ID}
	maxPermission, err := handler.DoReadOne(ctx, place, a)
	if err != nil {
		return nil, translateDomainError(err)
	}
	body := &placeReadBody{
		Place:         *place,
		MaxPermission: models.Permission(maxPermission),
	}
	return conditionalReadResponse(&in.Params, body, place.Updated)
}

func placesCreate(ctx context.Context, in *struct {
	Body models.Place
}) (*singleBody[models.Place], error) {
	a, err := authFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	if err := handler.DoCreate(ctx, &in.Body, a); err != nil {
		return nil, translateDomainError(err)
	}
	return &singleBody[models.Place]{Body: &in.Body}, nil
}

// Body matches the read shape so AutoPatch's GET→PUT echo of max_permission validates.
func placesUpdate(ctx context.Context, in *struct {
	ID   int64 `path:"id"`
	Body placeReadBody
}) (*singleBody[models.Place], error) {
	a, err := authFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	place := &in.Body.Place
	place.ID = in.ID // URL wins over body
	if err := handler.DoUpdate(ctx, place, a); err != nil {
		return nil, translateDomainError(err)
	}
	return &singleBody[models.Place]{Body: place}, nil
}

func placesDelete(ctx context.Context, in *struct {
	ID int64 `path:"id"`
}) (*emptyBody, error) {
	a, err := authFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	if err := handler.DoDelete(ctx, &models.Place{ID: in.ID}, a); err != nil {
		return nil, translateDomainError(err)
	}
	return &emptyBody{}, nil
}
