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

package webtests

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"code.vikunja.io/api/pkg/config"
	"code.vikunja.io/api/pkg/db"
	"code.vikunja.io/api/pkg/models"
	"code.vikunja.io/api/pkg/modules/geocoder"

	"github.com/labstack/echo/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type placeResponse struct {
	ID    int64  `json:"id"`
	Title string `json:"title"`
	Spots []struct {
		Address   string  `json:"address"`
		Latitude  float64 `json:"latitude"`
		Longitude float64 `json:"longitude"`
		Radius    int64   `json:"radius"`
	} `json:"spots"`
}

func decodePlace(t *testing.T, rec *httptest.ResponseRecorder) placeResponse {
	t.Helper()
	place := placeResponse{}
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &place), rec.Body.String())
	return place
}

// itemIDs returns the ids of a paginated list in the order of the response.
func itemIDs(t *testing.T, rec *httptest.ResponseRecorder) []int64 {
	t.Helper()
	var body struct {
		Items []struct {
			ID int64 `json:"id"`
		} `json:"items"`
	}
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body), rec.Body.String())
	ids := make([]int64, 0, len(body.Items))
	for _, item := range body.Items {
		ids = append(ids, item.ID)
	}
	return ids
}

// createPlacesToken saves an API token of user 1 and returns it in plaintext.
func createPlacesToken(t *testing.T, e *echo.Echo, permissions models.APIPermissions) string {
	t.Helper()
	body, err := json.Marshal(map[string]any{
		"title":       "places",
		"permissions": permissions,
		"expires_at":  time.Now().Add(24 * time.Hour),
	})
	require.NoError(t, err)
	rec := humaRequest(t, e, http.MethodPost, "/api/v2/tokens", string(body), humaTokenFor(t, &testuser1), "")
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	var created struct {
		Token string `json:"token"`
	}
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &created))
	require.NotEmpty(t, created.Token)
	return created.Token
}

// Fixtures: user 1 owns places 1 to 3, user 6 owns 4, user 2 owns 5. User 1 can
// write to task 22, which has the places 1 and 2.
func TestHumaPlace(t *testing.T) {
	testHandler := webHandlerTestV2{
		user:     &testuser1,
		basePath: "/api/v2/places",
		idParam:  "place",
		t:        t,
	}
	require.NoError(t, testHandler.ensureEnv())
	collaborator := webHandlerTestV2{
		user:     &testuser2,
		basePath: "/api/v2/places",
		idParam:  "place",
		t:        t,
		e:        testHandler.e,
	}

	t.Run("ReadAll", func(t *testing.T) {
		t.Run("Normal - only the own places", func(t *testing.T) {
			rec, err := testHandler.testReadAllWithUser(nil, nil)
			require.NoError(t, err)
			assert.Equal(t, []int64{1, 2, 3}, itemIDs(t, rec))
			assert.Contains(t, rec.Body.String(), `"address":"Main Street 1"`)
			assert.Contains(t, rec.Body.String(), `"spots":[]`, "a place without spots must have an empty array")
		})
		t.Run("Places on shared tasks are not listed", func(t *testing.T) {
			rec, err := collaborator.testReadAllWithUser(nil, nil)
			require.NoError(t, err)
			assert.Equal(t, []int64{5}, itemIDs(t, rec))
		})
		t.Run("Search matches the title", func(t *testing.T) {
			rec, err := testHandler.testReadAllWithUser(url.Values{"q": {"superMARKET"}}, nil)
			require.NoError(t, err)
			assert.Equal(t, []int64{1}, itemIDs(t, rec))
		})
		t.Run("Search does not match the address", func(t *testing.T) {
			rec, err := testHandler.testReadAllWithUser(url.Values{"q": {"Main Street"}}, nil)
			require.NoError(t, err)
			assert.Empty(t, itemIDs(t, rec))
		})
		t.Run("Pagination", func(t *testing.T) {
			rec, err := testHandler.testReadAllWithUser(url.Values{"page": {"2"}, "per_page": {"2"}}, nil)
			require.NoError(t, err)
			assert.Equal(t, []int64{3}, itemIDs(t, rec))
			assert.EqualValues(t, 3, totalFromReadAll(t, rec.Body.Bytes()))
		})
	})

	t.Run("ReadOne", func(t *testing.T) {
		t.Run("Normal", func(t *testing.T) {
			rec, err := testHandler.testReadOneWithUser(nil, map[string]string{"place": "1"})
			require.NoError(t, err)
			place := decodePlace(t, rec)
			assert.Equal(t, "Supermarket", place.Title)
			require.Len(t, place.Spots, 2)
			assert.InDelta(t, 52.52, place.Spots[0].Latitude, 0)
			assert.InDelta(t, 13.405, place.Spots[0].Longitude, 0)
			assert.Contains(t, rec.Body.String(), `"max_permission":2`)
			assert.NotContains(t, rec.Body.String(), "owner")
		})
		t.Run("Nonexisting", func(t *testing.T) {
			_, err := testHandler.testReadOneWithUser(nil, map[string]string{"place": "9999"})
			require.Error(t, err)
			assert.Equal(t, http.StatusNotFound, getHTTPErrorCode(err))
			assertHandlerErrorCode(t, err, models.ErrCodePlaceDoesNotExist)
		})
		t.Run("Forbidden - place of someone else on a shared task", func(t *testing.T) {
			rec, err := collaborator.testReadOneWithUser(nil, map[string]string{"place": "1"})
			require.Error(t, err)
			assert.Equal(t, http.StatusForbidden, getHTTPErrorCode(err))
			assert.NotContains(t, rec.Body.String(), "Supermarket")
		})
	})

	t.Run("Create", func(t *testing.T) {
		t.Run("Normal", func(t *testing.T) {
			rec, err := testHandler.testCreateWithUser(nil, nil, `{"title":" Gym ","spots":[{"address":"Gym Street","latitude":1.5,"longitude":-2.5}]}`)
			require.NoError(t, err)
			assert.Equal(t, http.StatusCreated, rec.Code)
			place := decodePlace(t, rec)
			assert.Equal(t, "Gym", place.Title)
			require.Len(t, place.Spots, 1)
			assert.InDelta(t, -2.5, place.Spots[0].Longitude, 0)
			assert.EqualValues(t, 200, place.Spots[0].Radius)
			db.AssertExists(t, "places", map[string]interface{}{
				"id":       place.ID,
				"title":    "Gym",
				"owner_id": testuser1.ID,
			}, false)
		})
		t.Run("Without spots", func(t *testing.T) {
			rec, err := testHandler.testCreateWithUser(nil, nil, `{"title":"Somewhere"}`)
			require.NoError(t, err)
			assert.Contains(t, rec.Body.String(), `"spots":[]`)
		})
		t.Run("Latitude and longitude 0 are valid", func(t *testing.T) {
			rec, err := testHandler.testCreateWithUser(nil, nil, `{"title":"Null Island","spots":[{"latitude":0,"longitude":0}]}`)
			require.NoError(t, err)
			place := decodePlace(t, rec)
			require.Len(t, place.Spots, 1)
			assert.Zero(t, place.Spots[0].Latitude)
			assert.Zero(t, place.Spots[0].Longitude)
		})
		t.Run("A blank or missing title", func(t *testing.T) {
			for _, payload := range []string{
				`{"title":"  "}`,
				`{}`,
			} {
				_, err := testHandler.testCreateWithUser(nil, nil, payload)
				require.Error(t, err)
				assert.Equal(t, http.StatusBadRequest, getHTTPErrorCode(err))
				assertHandlerErrorCode(t, err, models.ErrCodeInvalidPlace)
			}
		})

		tooManySpots := strings.TrimSuffix(strings.Repeat(`{"latitude":1,"longitude":1},`, 51), ",")
		for name, payload := range map[string]string{
			"empty title":       `{"title":""}`,
			"no latitude":       `{"title":"x","spots":[{"longitude":13.4}]}`,
			"no longitude":      `{"title":"x","spots":[{"latitude":52.5}]}`,
			"only an address":   `{"title":"x","spots":[{"address":"Main Street 1"}]}`,
			"null latitude":     `{"title":"x","spots":[{"latitude":null,"longitude":13.4}]}`,
			"latitude too big":  `{"title":"x","spots":[{"latitude":90.1,"longitude":13.4}]}`,
			"longitude too big": `{"title":"x","spots":[{"latitude":52.5,"longitude":-180.1}]}`,
			"radius 0":          `{"title":"x","spots":[{"latitude":52.5,"longitude":13.4,"radius":0}]}`,
			"radius too small":  `{"title":"x","spots":[{"latitude":52.5,"longitude":13.4,"radius":24}]}`,
			"radius too big":    `{"title":"x","spots":[{"latitude":52.5,"longitude":13.4,"radius":50001}]}`,
			"too many spots":    `{"title":"x","spots":[` + tooManySpots + `]}`,
		} {
			t.Run("Invalid - "+name, func(t *testing.T) {
				rec, err := testHandler.testCreateWithUser(nil, nil, payload)
				require.Error(t, err)
				assert.Equal(t, http.StatusUnprocessableEntity, getHTTPErrorCode(err), rec.Body.String())
			})
		}
	})

	t.Run("Update", func(t *testing.T) {
		t.Run("Normal", func(t *testing.T) {
			rec, err := testHandler.testUpdateWithUser(nil, map[string]string{"place": "3"}, `{"id":1,"title":"Chemist","spots":[]}`)
			require.NoError(t, err)
			place := decodePlace(t, rec)
			assert.EqualValues(t, 3, place.ID, "the id in the URL wins")
			assert.Equal(t, "Chemist", place.Title)
			assert.Empty(t, place.Spots)
		})
		t.Run("Missing coordinates", func(t *testing.T) {
			_, err := testHandler.testUpdateWithUser(nil, map[string]string{"place": "1"}, `{"title":"x","spots":[{"address":"Main Street 1"}]}`)
			require.Error(t, err)
			assert.Equal(t, http.StatusUnprocessableEntity, getHTTPErrorCode(err))
		})
		t.Run("Nonexisting", func(t *testing.T) {
			_, err := testHandler.testUpdateWithUser(nil, map[string]string{"place": "9999"}, `{"title":"x"}`)
			require.Error(t, err)
			assert.Equal(t, http.StatusNotFound, getHTTPErrorCode(err))
		})
		t.Run("Forbidden", func(t *testing.T) {
			_, err := collaborator.testUpdateWithUser(nil, map[string]string{"place": "1"}, `{"title":"x"}`)
			require.Error(t, err)
			assert.Equal(t, http.StatusForbidden, getHTTPErrorCode(err))
			db.AssertExists(t, "places", map[string]interface{}{
				"id":    1,
				"title": "Supermarket",
			}, false)
		})
	})

	t.Run("Delete", func(t *testing.T) {
		t.Run("Forbidden", func(t *testing.T) {
			_, err := collaborator.testDeleteWithUser(nil, map[string]string{"place": "1"})
			require.Error(t, err)
			assert.Equal(t, http.StatusForbidden, getHTTPErrorCode(err))
			db.AssertExists(t, "places", map[string]interface{}{"id": 1}, false)
		})
		t.Run("Nonexisting", func(t *testing.T) {
			_, err := testHandler.testDeleteWithUser(nil, map[string]string{"place": "9999"})
			require.Error(t, err)
			assert.Equal(t, http.StatusNotFound, getHTTPErrorCode(err))
		})
		t.Run("Normal", func(t *testing.T) {
			rec, err := testHandler.testDeleteWithUser(nil, map[string]string{"place": "2"})
			require.NoError(t, err)
			assert.Equal(t, http.StatusNoContent, rec.Code)
			db.AssertMissing(t, "places", map[string]interface{}{"id": 2})
			db.AssertMissing(t, "task_places", map[string]interface{}{"place_id": 2})
		})
	})
}

func TestHumaPlace_BotsAreNotTheirOwner(t *testing.T) {
	e, err := setupTestEnv()
	require.NoError(t, err)
	owner := humaTokenFor(t, &testuser21)
	bot := humaTokenFor(t, &testbot23)

	rec := humaRequest(t, e, http.MethodPost, "/api/v2/places", `{"title":"Home","spots":[{"latitude":1,"longitude":2}]}`, owner, "")
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	path := fmt.Sprintf("/api/v2/places/%d", decodePlace(t, rec).ID)
	rec = humaRequest(t, e, http.MethodGet, path, "", owner, "")
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	rec = humaRequest(t, e, http.MethodGet, path, "", bot, "")
	assert.Equal(t, http.StatusForbidden, rec.Code, rec.Body.String())
	rec = humaRequest(t, e, http.MethodGet, "/api/v2/places", "", bot, "")
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.Empty(t, itemIDs(t, rec))
}

func TestHumaPlace_ETag(t *testing.T) {
	e, err := setupTestEnv()
	require.NoError(t, err)
	token := humaTokenFor(t, &testuser1)

	rec := humaRequest(t, e, http.MethodGet, "/api/v2/places/1", "", token, "")
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	etag := rec.Header().Get("ETag")
	require.NotEmpty(t, etag)

	read := func() *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, "/api/v2/places/1", nil)
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("If-None-Match", etag)
		rec := httptest.NewRecorder()
		e.ServeHTTP(rec, req)
		return rec
	}
	assert.Equal(t, http.StatusNotModified, read().Code)

	rec = humaRequest(t, e, http.MethodPut, "/api/v2/places/1", `{"title":"Supermarket","spots":[{"latitude":1,"longitude":2}]}`, token, "")
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.Equal(t, http.StatusOK, read().Code, "a moved spot must change the ETag")
}

func TestHumaPlace_PATCHMergePatch(t *testing.T) {
	e, err := setupTestEnv()
	require.NoError(t, err)
	token := humaTokenFor(t, &testuser1)
	patch := func(token, path, body string) *httptest.ResponseRecorder {
		return humaRequest(t, e, http.MethodPatch, path, body, token, "application/merge-patch+json")
	}

	rec := patch(token, "/api/v2/places/1", `{"title":"Market"}`)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	place := decodePlace(t, rec)
	assert.Equal(t, "Market", place.Title)
	require.Len(t, place.Spots, 2, "a patch of the title keeps the spots")
	assert.InDelta(t, 13.41, place.Spots[1].Longitude, 0)

	rec = patch(token, "/api/v2/places/1", `{"spots":[{"latitude":0,"longitude":0}]}`)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	place = decodePlace(t, rec)
	assert.Equal(t, "Market", place.Title)
	assert.Len(t, place.Spots, 1)

	rec = patch(token, "/api/v2/places/1", `{"spots":[{"latitude":0}]}`)
	assert.Equal(t, http.StatusUnprocessableEntity, rec.Code, rec.Body.String())

	rec = patch(humaTokenFor(t, &testuser2), "/api/v2/places/1", `{"title":"x"}`)
	assert.Equal(t, http.StatusForbidden, rec.Code, rec.Body.String())
}

func TestHumaPlace_LinkShare(t *testing.T) {
	config.PlacesGeocoderURL.Set("http://localhost:1")
	t.Cleanup(func() { config.PlacesGeocoderURL.Set("") })
	e, err := setupTestEnv()
	require.NoError(t, err)
	shares := map[string]string{
		"the id equals that of the place's owner": linkShareToken(t, 1, "test", 1, models.PermissionRead),
		"admin permissions":                       linkShareToken(t, 3, "test3", 3, models.PermissionAdmin),
	}

	for name, token := range shares {
		t.Run(name, func(t *testing.T) {
			for _, request := range []struct {
				method string
				path   string
				body   string
			}{
				{http.MethodGet, "/api/v2/places", ""},
				{http.MethodPost, "/api/v2/places", `{"title":"x"}`},
				{http.MethodGet, "/api/v2/places/1", ""},
				{http.MethodPut, "/api/v2/places/1", `{"title":"x"}`},
				{http.MethodPatch, "/api/v2/places/1", `{"title":"x"}`},
				{http.MethodDelete, "/api/v2/places/1", ""},
				{http.MethodPost, "/api/v2/places/search", `{"query":"Main Street"}`},
				{http.MethodGet, "/api/v2/tasks/32/places", ""},
				{http.MethodPost, "/api/v2/tasks/32/places", `{"place_id":1}`},
				{http.MethodDelete, "/api/v2/tasks/32/places/1", ""},
			} {
				rec := humaRequest(t, e, request.method, request.path, request.body, token, "")
				assert.Equal(t, http.StatusForbidden, rec.Code, "%s %s: %s", request.method, request.path, rec.Body.String())
			}
		})
	}
	db.AssertExists(t, "places", map[string]interface{}{
		"id":    1,
		"title": "Supermarket",
	}, false)
}

func TestHumaPlace_APITokenScopes(t *testing.T) {
	// The search is a permission of its own, since it uses a service outside of Vikunja.
	config.PlacesGeocoderURL.Set("http://localhost:1")
	t.Cleanup(func() { config.PlacesGeocoderURL.Set("") })
	e, err := setupTestEnv()
	require.NoError(t, err)

	routes := map[string]map[string]tokenRoute{
		"places": {
			"read_all": {http.MethodGet, "/api/v2/places"},
			"read_one": {http.MethodGet, "/api/v2/places/:id"},
			"create":   {http.MethodPost, "/api/v2/places"},
			"update":   {http.MethodPut, "/api/v2/places/:id"},
			"delete":   {http.MethodDelete, "/api/v2/places/:id"},
			"search":   {http.MethodPost, "/api/v2/places/search"},
		},
		"tasks_places": {
			"read_all": {http.MethodGet, "/api/v2/tasks/:task/places"},
			"create":   {http.MethodPost, "/api/v2/tasks/:task/places"},
			"delete":   {http.MethodDelete, "/api/v2/tasks/:task/places/:place"},
		},
	}
	advertised := models.GetAPITokenRoutes()
	for group, permissions := range routes {
		assert.Len(t, advertised[group], len(permissions), group)
		for permission := range permissions {
			t.Run(group+"."+permission, func(t *testing.T) {
				require.NoError(t, models.PermissionsAreValid(models.APIPermissions{group: {permission}}))
				token := &models.APIToken{APIPermissions: models.APIPermissions{group: {permission}}}
				for otherGroup, others := range routes {
					for otherPermission, other := range others {
						c := e.NewContext(httptest.NewRequest(other.Method, other.Path, nil), httptest.NewRecorder())
						assert.Equal(t,
							otherGroup == group && otherPermission == permission,
							models.CanDoAPIRoute(c, token),
							"%s %s", other.Method, other.Path,
						)
					}
				}
			})
		}
	}

	t.Run("A token for tasks cannot read places", func(t *testing.T) {
		token := createPlacesToken(t, e, models.APIPermissions{"tasks": {"read_one", "read_all"}})
		rec := humaRequest(t, e, http.MethodGet, "/api/v2/tasks/22", "", token, "")
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		assert.NotContains(t, rec.Body.String(), "latitude")
		for _, path := range []string{"/api/v2/places", "/api/v2/places/1"} {
			rec = humaRequest(t, e, http.MethodGet, path, "", token, "")
			assert.Equal(t, http.StatusUnauthorized, rec.Code, "%s: %s", path, rec.Body.String())
		}
	})

	t.Run("A read-only token cannot change places", func(t *testing.T) {
		token := createPlacesToken(t, e, models.APIPermissions{"places": {"read_all"}})
		rec := humaRequest(t, e, http.MethodGet, "/api/v2/places", "", token, "")
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		assert.Equal(t, []int64{1, 2, 3}, itemIDs(t, rec))
		rec = humaRequest(t, e, http.MethodPost, "/api/v2/places", `{"title":"x"}`, token, "")
		assert.Equal(t, http.StatusUnauthorized, rec.Code, rec.Body.String())
	})
}

// fakePhoton stands in for the geocoder, so no test ever calls a public service.
type fakePhoton struct {
	mu       sync.Mutex
	requests []string
	status   int
}

func (f *fakePhoton) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.requests = append(f.requests, r.URL.Query().Get("q"))
	w.WriteHeader(f.status)
	_, _ = io.WriteString(w, `{"features":[{
		"geometry": {"type": "Point", "coordinates": [13.3849, 52.5321]},
		"properties": {"name": "Bakery", "city": "Berlin"}
	}]}`)
}

func (f *fakePhoton) setStatus(status int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.status = status
}

func (f *fakePhoton) received() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string{}, f.requests...)
}

func TestHumaPlaceSearch(t *testing.T) {
	upstream := &fakePhoton{status: http.StatusOK}
	server := httptest.NewServer(upstream)
	defer server.Close()
	config.PlacesGeocoderType.Set("photon")
	config.PlacesGeocoderURL.Set(server.URL)
	t.Cleanup(func() {
		config.PlacesGeocoderType.Set("nominatim")
		config.PlacesGeocoderURL.Set("")
	})
	e, err := setupTestEnv()
	require.NoError(t, err)
	token := humaTokenFor(t, &testuser1)
	search := func(body, token string) *httptest.ResponseRecorder {
		return humaRequest(t, e, http.MethodPost, "/api/v2/places/search", body, token, "")
	}
	code := func(rec *httptest.ResponseRecorder) int {
		return newV2Error(rec).(*v2HTTPError).code
	}

	t.Run("Normal", func(t *testing.T) {
		rec := search(`{"query":"bakery berlin"}`, token)
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		var body struct {
			Results []geocoder.Result `json:"results"`
		}
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
		assert.Equal(t, []geocoder.Result{
			{
				Address:   "Bakery, Berlin",
				Latitude:  52.5321,
				Longitude: 13.3849,
			},
		}, body.Results)
		assert.Equal(t, []string{"bakery berlin"}, upstream.received())
	})
	t.Run("Invalid queries never reach the geocoder", func(t *testing.T) {
		before := len(upstream.received())
		for _, body := range []string{
			`{}`,
			`{"query":"ab"}`,
			`{"query":"` + strings.Repeat("a", 201) + `"}`,
		} {
			rec := search(body, token)
			assert.Equal(t, http.StatusUnprocessableEntity, rec.Code, rec.Body.String())
		}
		assert.Len(t, upstream.received(), before)
	})
	t.Run("Needs a login", func(t *testing.T) {
		before := len(upstream.received())
		assert.Equal(t, http.StatusUnauthorized, search(`{"query":"no login"}`, "").Code)
		assert.Equal(t, http.StatusForbidden, search(`{"query":"link share"}`, linkShareToken(t, 3, "test3", 3, models.PermissionAdmin)).Code)
		assert.Len(t, upstream.received(), before)
	})
	t.Run("The geocoder fails", func(t *testing.T) {
		upstream.setStatus(http.StatusInternalServerError)
		rec := search(`{"query":"broken"}`, token)
		assert.Equal(t, http.StatusBadGateway, rec.Code, rec.Body.String())
		assert.Equal(t, geocoder.ErrCodeGeocoderUnavailable, code(rec))
		assert.NotContains(t, rec.Body.String(), server.URL)
	})
	t.Run("Too many searches", func(t *testing.T) {
		upstream.setStatus(http.StatusTooManyRequests)
		rec := search(`{"query":"limited"}`, token)
		assert.Equal(t, http.StatusTooManyRequests, rec.Code, rec.Body.String())
		assert.Equal(t, geocoder.ErrCodeGeocoderRateLimited, code(rec))
	})
}

func TestHumaPlaceSearch_NotConfigured(t *testing.T) {
	e, err := setupTestEnv()
	require.NoError(t, err)

	for _, route := range e.Router().Routes() {
		assert.NotEqual(t, "/api/v2/places/search", route.Path)
	}
	// The path itself still matches GET /places/{id}.
	rec := humaRequest(t, e, http.MethodPost, "/api/v2/places/search", `{"query":"bakery"}`, humaTokenFor(t, &testuser1), "")
	assert.Equal(t, http.StatusMethodNotAllowed, rec.Code, rec.Body.String())
}
