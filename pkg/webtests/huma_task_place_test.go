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
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"

	"code.vikunja.io/api/pkg/db"
	"code.vikunja.io/api/pkg/models"
	"code.vikunja.io/api/pkg/user"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Fixtures: tasks 22 and 23 have places of user 1, users 1 and 2 can write to them.
// User 1 owns task 1, can only read task 15 and has no access to task 34.
// User 14 can only read task 49, which has place 4 of user 6.
func TestHumaTaskPlace(t *testing.T) {
	e, err := setupTestEnv()
	require.NoError(t, err)
	handlerFor := func(u *user.User, taskID int64) *webHandlerTestV2 {
		return &webHandlerTestV2{
			user:     u,
			basePath: fmt.Sprintf("/api/v2/tasks/%d/places", taskID),
			idParam:  "place",
			t:        t,
			e:        e,
		}
	}

	t.Run("ReadAll", func(t *testing.T) {
		t.Run("Normal - sorted by title", func(t *testing.T) {
			rec, err := handlerFor(&testuser1, 22).testReadAllWithUser(nil, nil)
			require.NoError(t, err)
			assert.Equal(t, []int64{2, 1}, itemIDs(t, rec))
			assert.EqualValues(t, 2, totalFromReadAll(t, rec.Body.Bytes()))
		})
		t.Run("Collaborators see only the id and the title", func(t *testing.T) {
			rec, err := handlerFor(&testuser14, 49).testReadAllWithUser(nil, nil)
			require.NoError(t, err)
			var body struct {
				Items json.RawMessage `json:"items"`
			}
			require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
			assert.JSONEq(t, `[{"id":4,"title":"Home"}]`, string(body.Items))
		})
		t.Run("Search", func(t *testing.T) {
			rec, err := handlerFor(&testuser1, 22).testReadAllWithUser(url.Values{"q": {"office"}}, nil)
			require.NoError(t, err)
			assert.Equal(t, []int64{2}, itemIDs(t, rec))
		})
		t.Run("Forbidden", func(t *testing.T) {
			_, err := handlerFor(&testuser1, 34).testReadAllWithUser(nil, nil)
			require.Error(t, err)
			assert.Equal(t, http.StatusForbidden, getHTTPErrorCode(err))
		})
		t.Run("Nonexisting task", func(t *testing.T) {
			_, err := handlerFor(&testuser1, 9999).testReadAllWithUser(nil, nil)
			require.Error(t, err)
			assertHandlerErrorCode(t, err, models.ErrCodeTaskDoesNotExist)
		})
	})

	t.Run("Create", func(t *testing.T) {
		t.Run("Normal", func(t *testing.T) {
			rec, err := handlerFor(&testuser1, 1).testCreateWithUser(nil, nil, `{"place_id":3}`)
			require.NoError(t, err)
			assert.Equal(t, http.StatusCreated, rec.Code)
			assert.Contains(t, rec.Body.String(), `"place_id":3`)
			db.AssertExists(t, "task_places", map[string]interface{}{
				"task_id":  1,
				"place_id": 3,
			}, false)
		})
		t.Run("Collaborator with write access attaches an own place", func(t *testing.T) {
			rec, err := handlerFor(&testuser2, 23).testCreateWithUser(nil, nil, `{"place_id":5}`)
			require.NoError(t, err)
			assert.Equal(t, http.StatusCreated, rec.Code)
		})
		t.Run("Already on the task", func(t *testing.T) {
			_, err := handlerFor(&testuser1, 22).testCreateWithUser(nil, nil, `{"place_id":1}`)
			require.Error(t, err)
			assert.Equal(t, http.StatusBadRequest, getHTTPErrorCode(err))
			assertHandlerErrorCode(t, err, models.ErrCodePlaceIsAlreadyOnTask)
		})
		t.Run("Place of someone else", func(t *testing.T) {
			// User 2 can see place 1 on task 23, but must not be able to spread it.
			_, err := handlerFor(&testuser2, 22).testCreateWithUser(nil, nil, `{"place_id":1}`)
			require.Error(t, err)
			assert.Equal(t, http.StatusForbidden, getHTTPErrorCode(err))
		})
		t.Run("Nonexisting place", func(t *testing.T) {
			_, err := handlerFor(&testuser1, 1).testCreateWithUser(nil, nil, `{"place_id":9999}`)
			require.Error(t, err)
			assert.Equal(t, http.StatusNotFound, getHTTPErrorCode(err))
			assertHandlerErrorCode(t, err, models.ErrCodePlaceDoesNotExist)
		})
		t.Run("No place id", func(t *testing.T) {
			_, err := handlerFor(&testuser1, 1).testCreateWithUser(nil, nil, `{}`)
			require.Error(t, err)
			assert.Equal(t, http.StatusUnprocessableEntity, getHTTPErrorCode(err))
		})
		t.Run("Read-only access to the task", func(t *testing.T) {
			_, err := handlerFor(&testuser1, 15).testCreateWithUser(nil, nil, `{"place_id":1}`)
			require.Error(t, err)
			assert.Equal(t, http.StatusForbidden, getHTTPErrorCode(err))
		})
		t.Run("No access to the task", func(t *testing.T) {
			_, err := handlerFor(&testuser1, 34).testCreateWithUser(nil, nil, `{"place_id":1}`)
			require.Error(t, err)
			assert.Equal(t, http.StatusForbidden, getHTTPErrorCode(err))
		})
	})

	t.Run("Delete", func(t *testing.T) {
		t.Run("Normal", func(t *testing.T) {
			rec, err := handlerFor(&testuser1, 22).testDeleteWithUser(nil, map[string]string{"place": "2"})
			require.NoError(t, err)
			assert.Equal(t, http.StatusNoContent, rec.Code)
			db.AssertMissing(t, "task_places", map[string]interface{}{
				"task_id":  22,
				"place_id": 2,
			})
			db.AssertExists(t, "places", map[string]interface{}{"id": 2}, false)
		})
		t.Run("Collaborator with write access detaches someone else's place", func(t *testing.T) {
			rec, err := handlerFor(&testuser2, 22).testDeleteWithUser(nil, map[string]string{"place": "1"})
			require.NoError(t, err)
			assert.Equal(t, http.StatusNoContent, rec.Code)
		})
		t.Run("Not on the task", func(t *testing.T) {
			_, err := handlerFor(&testuser1, 1).testDeleteWithUser(nil, map[string]string{"place": "2"})
			require.Error(t, err)
			assert.Equal(t, http.StatusForbidden, getHTTPErrorCode(err))
		})
		t.Run("Read-only access to the task", func(t *testing.T) {
			_, err := handlerFor(&testuser14, 49).testDeleteWithUser(nil, map[string]string{"place": "4"})
			require.Error(t, err)
			assert.Equal(t, http.StatusForbidden, getHTTPErrorCode(err))
			db.AssertExists(t, "task_places", map[string]interface{}{
				"task_id":  49,
				"place_id": 4,
			}, false)
		})
	})
}

func placesOfTask(t *testing.T, rec *httptest.ResponseRecorder) string {
	t.Helper()
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	var task struct {
		Places json.RawMessage `json:"places"`
	}
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &task))
	return string(task.Places)
}

func TestHumaTaskPlace_OnTheTask(t *testing.T) {
	e, err := setupTestEnv()
	require.NoError(t, err)
	owner := humaTokenFor(t, &testuser1)
	collaborator := humaTokenFor(t, &testuser2)
	reader := humaTokenFor(t, &testuser14)

	t.Run("Someone else's place shows only the id and the title", func(t *testing.T) {
		for _, path := range []string{
			"/api/v2/tasks/49",
			"/api/v1/tasks/49",
		} {
			rec := humaRequest(t, e, http.MethodGet, path, "", reader, "")
			assert.JSONEq(t, `[{"id":4,"title":"Home"}]`, placesOfTask(t, rec), path)
			assert.NotContains(t, rec.Body.String(), "Secret Street", path)
			assert.NotContains(t, rec.Body.String(), "latitude", path)
		}
	})
	t.Run("The owner gets no spots on a task either", func(t *testing.T) {
		rec := humaRequest(t, e, http.MethodGet, "/api/v2/tasks/22", "", owner, "")
		assert.JSONEq(t, `[{"id":2,"title":"Office"},{"id":1,"title":"Supermarket"}]`, placesOfTask(t, rec))
		assert.NotContains(t, rec.Body.String(), "latitude")
	})
	t.Run("Without places the field is left out", func(t *testing.T) {
		for _, path := range []string{
			"/api/v2/tasks/1",
			"/api/v1/tasks/1",
		} {
			rec := humaRequest(t, e, http.MethodGet, path, "", owner, "")
			assert.Empty(t, placesOfTask(t, rec), path)
		}
	})

	// PATCH sends the places of the read back as part of its PUT.
	t.Run("Edits by a collaborator keep the owner's place", func(t *testing.T) {
		want := `[{"id":1,"title":"Supermarket"}]`
		stored := func() string {
			return placesOfTask(t, humaRequest(t, e, http.MethodGet, "/api/v2/tasks/23", "", owner, ""))
		}

		rec := humaRequest(t, e, http.MethodPatch, "/api/v2/tasks/23", `{"title":"patched"}`, collaborator, "application/merge-patch+json")
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		assert.Contains(t, rec.Body.String(), `"title":"patched"`)
		assert.JSONEq(t, want, stored())

		rec = humaRequest(t, e, http.MethodPatch, "/api/v2/tasks/23", `{"places":[{"id":5,"title":"Forged"}]}`, collaborator, "application/merge-patch+json")
		require.Less(t, rec.Code, http.StatusBadRequest, rec.Body.String())
		assert.NotContains(t, rec.Body.String(), "Forged")
		assert.JSONEq(t, want, stored())

		rec = humaRequest(t, e, http.MethodPut, "/api/v2/tasks/23", `{"title":"put"}`, collaborator, "")
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		assert.JSONEq(t, want, stored())

		rec = humaRequest(t, e, http.MethodPost, "/api/v1/tasks/23", `{"title":"v1","places":[]}`, collaborator, "")
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		assert.JSONEq(t, want, stored())
	})

	t.Run("Link share visitors see no places", func(t *testing.T) {
		rec := humaRequest(t, e, http.MethodPost, "/api/v2/tasks/1/places", `{"place_id":1}`, owner, "")
		require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())

		share := linkShareToken(t, 1, "test", 1, models.PermissionRead)
		for _, path := range []string{
			"/api/v2/tasks/1",
			"/api/v2/projects/1/tasks",
			"/api/v1/tasks/1",
			"/api/v1/projects/1/tasks",
		} {
			rec = humaRequest(t, e, http.MethodGet, path, "", owner, "")
			require.Equal(t, http.StatusOK, rec.Code, "%s: %s", path, rec.Body.String())
			assert.Contains(t, rec.Body.String(), `"places":[{"id":1,"title":"Supermarket"}]`, path)

			rec = humaRequest(t, e, http.MethodGet, path, "", share, "")
			require.Equal(t, http.StatusOK, rec.Code, "%s: %s", path, rec.Body.String())
			assert.Contains(t, rec.Body.String(), "task #1", path)
			assert.NotContains(t, rec.Body.String(), `"places"`, path)
			assert.NotContains(t, rec.Body.String(), "Supermarket", path)
		}
	})
}

func TestHumaTaskCollection_FilterPlaces(t *testing.T) {
	e, err := setupTestEnv()
	require.NoError(t, err)
	token := humaTokenFor(t, &testuser1)
	list := func(path, filter string) *httptest.ResponseRecorder {
		query := url.Values{
			"filter":   {filter},
			"per_page": {"100"},
		}
		return humaRequest(t, e, http.MethodGet, path+"?"+query.Encode(), "", token, "")
	}

	all := itemIDs(t, list("/api/v2/tasks", ""))
	require.Subset(t, all, []int64{1, 22, 23})
	withoutPlace := make([]int64, 0, len(all))
	for _, id := range all {
		if id != 22 && id != 23 {
			withoutPlace = append(withoutPlace, id)
		}
	}

	for filter, want := range map[string][]int64{
		"places in 1, 2":                {22, 23},
		"places = 2":                    {22},
		"places in 5":                   {},
		"places not in 2":               append([]int64{23}, withoutPlace...),
		"places != 1":                   withoutPlace,
		"places = null":                 withoutPlace,
		"places != null":                {22, 23},
		"places in 1, 2 && done = true": {},
	} {
		t.Run(filter, func(t *testing.T) {
			rec := list("/api/v2/tasks", filter)
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
			assert.ElementsMatch(t, want, itemIDs(t, rec))
		})
	}

	t.Run("In a project", func(t *testing.T) {
		rec := list("/api/v2/projects/34/tasks", "places in 1, 2")
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		assert.Equal(t, []int64{23}, itemIDs(t, rec))
	})
	t.Run("In a saved filter", func(t *testing.T) {
		rec := humaRequest(t, e, http.MethodPost, "/api/v2/filters", `{"title":"nearby","filters":{"filter":"places in 2"}}`, token, "")
		require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
		var saved struct {
			ID int64 `json:"id"`
		}
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &saved))
		rec = list(fmt.Sprintf("/api/v2/projects/%d/tasks", -(saved.ID+1)), "")
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		assert.Equal(t, []int64{22}, itemIDs(t, rec))
	})
	t.Run("On v1", func(t *testing.T) {
		rec := list("/api/v1/tasks", "places in 2")
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		var tasks []*models.Task
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &tasks))
		require.Len(t, tasks, 1)
		assert.EqualValues(t, 22, tasks[0].ID)
	})

	for _, filter := range []string{
		"places = Supermarket",
		"places in 1, null",
		"places > 1",
		"places like 1",
	} {
		t.Run("Invalid - "+filter, func(t *testing.T) {
			rec := list("/api/v2/tasks", filter)
			require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
			assertHandlerErrorCode(t, newV2Error(rec), models.ErrCodeInvalidTaskFilterValue)
		})
	}
	t.Run("Not sortable", func(t *testing.T) {
		rec := humaRequest(t, e, http.MethodGet, "/api/v2/tasks?sort_by=places", "", token, "")
		assert.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
	})
}

// What a link share filters by must not tell it which tasks have a place.
func TestHumaTaskCollection_FilterPlacesLinkShare(t *testing.T) {
	e, err := setupTestEnv()
	require.NoError(t, err)
	owner := humaTokenFor(t, &testuser1)
	s := db.NewSession()
	_, err = s.Insert(
		&models.TaskPlace{
			TaskID:  1,
			PlaceID: 1,
		},
		&models.TaskPlace{
			TaskID:  32,
			PlaceID: 1,
		},
	)
	require.NoError(t, err)
	require.NoError(t, s.Commit())
	require.NoError(t, s.Close())

	assertRejected := func(t *testing.T, rec *httptest.ResponseRecorder) {
		t.Helper()
		require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
		assertHandlerErrorCode(t, newV2Error(rec), models.ErrCodeInvalidTaskField)
	}

	t.Run("In a request", func(t *testing.T) {
		share := linkShareToken(t, 1, "test", 1, models.PermissionRead)
		for _, path := range []string{
			"/api/v2/tasks",
			"/api/v2/projects/1/tasks",
			"/api/v2/projects/1/views/1/tasks",
			"/api/v2/projects/1/views/4/tasks",
			"/api/v2/projects/1/views/4/buckets/tasks",
			"/api/v1/tasks",
			"/api/v1/projects/1/tasks",
			"/api/v1/projects/1/views/4/tasks",
		} {
			for _, filter := range []string{
				"places != null",
				"places = null",
				"places = 1",
				"places in 1, 2",
				"done = false && (priority > 0 || (places not in 2))",
			} {
				t.Run(path+" "+filter, func(t *testing.T) {
					path := path + "?filter=" + url.QueryEscape(filter)
					rec := humaRequest(t, e, http.MethodGet, path, "", owner, "")
					require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
					assertRejected(t, humaRequest(t, e, http.MethodGet, path, "", share, ""))
				})
			}
		}

		rec := humaRequest(t, e, http.MethodGet, "/api/v2/projects/1/tasks?filter="+url.QueryEscape("title like 'places = 1' || id = 1"), "", share, "")
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		assert.Equal(t, []int64{1}, itemIDs(t, rec), "other filters keep working")
	})

	member := humaTokenFor(t, &user.User{
		ID:       3,
		Username: "user3",
		Issuer:   "local",
	})
	admin := linkShareToken(t, 3, "test3", 3, models.PermissionAdmin)
	createView := func(t *testing.T, body, token string) int64 {
		t.Helper()
		rec := humaRequest(t, e, http.MethodPost, "/api/v2/projects/3/views", body, token, "")
		require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
		var view struct {
			ID int64 `json:"id"`
		}
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &view))
		return view.ID
	}
	viewPath := func(version, id int64) string {
		return fmt.Sprintf("/api/v%d/projects/3/views/%d", version, id)
	}
	const (
		listView         = `{"title":"x","view_kind":"list","filter":{"filter":"places = 1"}}`
		filterKanban     = `{"title":"x","view_kind":"kanban","bucket_configuration_mode":"filter","bucket_configuration":[{"title":"b","filter":{"filter":"places = 1"}}]}`
		manualKanban     = `{"title":"x","view_kind":"kanban","bucket_configuration_mode":"manual","bucket_configuration":[{"title":"b","filter":{"filter":"places = 1"}}]}`
		harmlessListView = `{"title":"x","view_kind":"list","filter":{"filter":"done = false"}}`
	)

	t.Run("In a view it creates or changes", func(t *testing.T) {
		id := createView(t, harmlessListView, admin)
		for _, body := range []string{
			listView,
			filterKanban,
			manualKanban,
		} {
			assertRejected(t, humaRequest(t, e, http.MethodPost, "/api/v2/projects/3/views", body, admin, ""))
			assertRejected(t, humaRequest(t, e, http.MethodPut, "/api/v1/projects/3/views", body, admin, ""))
			assertRejected(t, humaRequest(t, e, http.MethodPut, viewPath(2, id), body, admin, ""))
			assertRejected(t, humaRequest(t, e, http.MethodPost, viewPath(1, id), body, admin, ""))
		}
		assertRejected(t, humaRequest(t, e, http.MethodPatch, viewPath(2, id), `{"filter":{"filter":"places != null"}}`, admin, "application/merge-patch+json"))
	})
	t.Run("In a view of a member", func(t *testing.T) {
		id := createView(t, listView, member)

		rec := humaRequest(t, e, http.MethodGet, viewPath(2, id)+"/tasks", "", admin, "")
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		assert.Equal(t, []int64{32}, itemIDs(t, rec), "the view still works")

		rec = humaRequest(t, e, http.MethodPatch, viewPath(2, id), `{"title":"renamed"}`, admin, "application/merge-patch+json")
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

		assertRejected(t, humaRequest(t, e, http.MethodPatch, viewPath(2, id), `{"filter":{"filter":"places = 2"}}`, admin, "application/merge-patch+json"))
		assertRejected(t, humaRequest(t, e, http.MethodPatch, viewPath(2, id), `{"filter":{"filter_include_nulls":true}}`, admin, "application/merge-patch+json"))
	})
	t.Run("Nulls don't add tasks without a place to the view of a member", func(t *testing.T) {
		id := createView(t, `{"title":"x","view_kind":"list","filter":{"filter":"places = 2"}}`, member)
		rec := humaRequest(t, e, http.MethodPost, "/api/v2/projects/3/tasks", `{"title":"without a place"}`, member, "")
		require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
		path := viewPath(2, id) + "/tasks?filter_include_nulls=true"

		rec = humaRequest(t, e, http.MethodGet, path, "", member, "")
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		assert.NotEmpty(t, itemIDs(t, rec))
		rec = humaRequest(t, e, http.MethodGet, path, "", admin, "")
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		assert.Empty(t, itemIDs(t, rec))
	})
	t.Run("An unbalanced filter cannot escape into the view's filter", func(t *testing.T) {
		filter := url.QueryEscape("done = true) || (places = 1")
		id := createView(t, harmlessListView, member)
		rec := humaRequest(t, e, http.MethodGet, viewPath(2, id)+"/tasks?filter="+filter, "", admin, "")
		require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
	})
}
