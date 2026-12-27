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

	"code.vikunja.io/api/pkg/modules/geocoder"
	"code.vikunja.io/api/pkg/user"

	"github.com/danielgtaylor/huma/v2"
)

// PlaceSearchQuery is what to look up. It is a body and not a query parameter, so
// that it stays out of the access logs of reverse proxies.
type PlaceSearchQuery struct {
	Query string `json:"query" required:"true" minLength:"3" maxLength:"200" doc:"The address or the name of the location to search for."`
}

// PlaceSearchResult gives the generic geocoder.Result a telling name in the API schema.
type PlaceSearchResult geocoder.Result

// PlaceSearchResults wraps the matches of a search.
type PlaceSearchResults struct {
	Results []PlaceSearchResult `json:"results" doc:"The best matches first, at most five. Empty if nothing was found."`
}

type placeSearchBody struct {
	Body PlaceSearchResults
}

// RegisterPlaceSearchRoutes wires the address search onto the Huma API if a geocoder is configured.
func RegisterPlaceSearchRoutes(api huma.API) {
	if !geocoder.Enabled() {
		return
	}

	Register(api, huma.Operation{
		OperationID:   "places-search",
		Summary:       "Search for an address",
		Description:   "Returns the coordinates of the locations matching an address. The server sends the search text to the geocoder configured by the administrator, without any information about the user. This does not search saved places. Only available if /info reports places.search_enabled. Returns 429 if there are too many searches on this instance at the moment and 502 if the geocoder does not answer. Not available to link shares.",
		Method:        http.MethodPost,
		Path:          "/places/search",
		Tags:          []string{"places"},
		DefaultStatus: http.StatusOK,
	}, placesSearch)
}

func init() { AddRouteRegistrar(RegisterPlaceSearchRoutes) }

func placesSearch(ctx context.Context, in *struct {
	Body PlaceSearchQuery
}) (*placeSearchBody, error) {
	a, err := authFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	// Refuses link shares.
	if _, err := user.GetFromAuth(a); err != nil {
		return nil, translateDomainError(err)
	}

	found, err := geocoder.Search(ctx, in.Body.Query)
	if err != nil {
		return nil, translateDomainError(err)
	}
	results := make([]PlaceSearchResult, 0, len(found))
	for _, result := range found {
		results = append(results, PlaceSearchResult(result))
	}
	return &placeSearchBody{Body: PlaceSearchResults{Results: results}}, nil
}
