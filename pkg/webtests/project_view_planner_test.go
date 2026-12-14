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
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type plannerViewResponse struct {
	ID              int64  `json:"id"`
	ViewKind        string `json:"view_kind"`
	PlannerShowBusy *bool  `json:"planner_show_busy"`
}

func decodePlannerView(t *testing.T, body []byte) plannerViewResponse {
	t.Helper()
	var v plannerViewResponse
	require.NoError(t, json.Unmarshal(body, &v))
	// The field is always present so clients can tell null from missing.
	var raw map[string]json.RawMessage
	require.NoError(t, json.Unmarshal(body, &raw))
	require.Contains(t, raw, "planner_show_busy")
	return v
}

// v1 goes through the full Echo stack: the v1 harness reloads the fixtures on
// every request, which would undo each update before it could be read back.
func TestProjectViewPlannerV1(t *testing.T) {
	e, err := setupTestEnv()
	require.NoError(t, err)
	token := humaTokenFor(t, &testuser1)

	rec := humaRequest(t, e, http.MethodPut, "/api/v1/projects/1/views", `{"title":"Planner","view_kind":"planner"}`, token, "")
	require.Equal(t, http.StatusCreated, rec.Code, "body: %s", rec.Body.String())
	created := decodePlannerView(t, rec.Body.Bytes())
	assert.Equal(t, "planner", created.ViewKind)
	assert.Nil(t, created.PlannerShowBusy)
	assert.Contains(t, rec.Body.String(), `"bucket_configuration_mode":"none"`)

	path := fmt.Sprintf("/api/v1/projects/1/views/%d", created.ID)
	for _, tc := range []struct {
		name string
		body string
		want *bool
	}{
		{"true", `{"title":"Planner","view_kind":"planner","planner_show_busy":true}`, new(true)},
		{"false", `{"title":"Planner","view_kind":"planner","planner_show_busy":false}`, new(false)},
		{"explicit null", `{"title":"Planner","view_kind":"planner","planner_show_busy":null}`, nil},
		{"true again", `{"title":"Planner","view_kind":"planner","planner_show_busy":true}`, new(true)},
		{"omitted", `{"title":"Planner","view_kind":"planner"}`, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rec := humaRequest(t, e, http.MethodPost, path, tc.body, token, "")
			require.Equal(t, http.StatusOK, rec.Code, "body: %s", rec.Body.String())
			assert.Equal(t, tc.want, decodePlannerView(t, rec.Body.Bytes()).PlannerShowBusy)

			rec = humaRequest(t, e, http.MethodGet, path, "", token, "")
			require.Equal(t, http.StatusOK, rec.Code, "body: %s", rec.Body.String())
			read := decodePlannerView(t, rec.Body.Bytes())
			assert.Equal(t, "planner", read.ViewKind)
			assert.Equal(t, tc.want, read.PlannerShowBusy)
		})
	}

	t.Run("unknown kind", func(t *testing.T) {
		rec := humaRequest(t, e, http.MethodPut, "/api/v1/projects/1/views", `{"title":"Nope","view_kind":"planer"}`, token, "")
		assert.Equal(t, http.StatusBadRequest, rec.Code, "body: %s", rec.Body.String())
	})
}

func TestProjectViewPlannerV2(t *testing.T) {
	e, err := setupTestEnv()
	require.NoError(t, err)
	token := humaTokenFor(t, &testuser1)

	rec := humaRequest(t, e, http.MethodPost, "/api/v2/projects/1/views",
		`{"title":"Planner","view_kind":"planner","planner_show_busy":true}`, token, "")
	require.Equal(t, http.StatusCreated, rec.Code, "body: %s", rec.Body.String())
	created := decodePlannerView(t, rec.Body.Bytes())
	assert.Equal(t, "planner", created.ViewKind)
	assert.Equal(t, new(true), created.PlannerShowBusy)

	path := fmt.Sprintf("/api/v2/projects/1/views/%d", created.ID)
	read := func(t *testing.T) plannerViewResponse {
		t.Helper()
		rec := humaRequest(t, e, http.MethodGet, path, "", token, "")
		require.Equal(t, http.StatusOK, rec.Code, "body: %s", rec.Body.String())
		return decodePlannerView(t, rec.Body.Bytes())
	}
	assert.Equal(t, new(true), read(t).PlannerShowBusy)

	steps := []struct {
		name        string
		method      string
		body        string
		contentType string
		want        *bool
	}{
		{"put false", http.MethodPut, `{"title":"Planner","view_kind":"planner","planner_show_busy":false}`, "", new(false)},
		{"put null", http.MethodPut, `{"title":"Planner","view_kind":"planner","planner_show_busy":null}`, "", nil},
		{"put omitted keeps null", http.MethodPut, `{"title":"Planner","view_kind":"planner"}`, "", nil},
		{"patch true", http.MethodPatch, `{"planner_show_busy":true}`, "application/merge-patch+json", new(true)},
		{"patch without the field keeps it", http.MethodPatch, `{"title":"Renamed planner"}`, "application/merge-patch+json", new(true)},
		{"patch null", http.MethodPatch, `{"planner_show_busy":null}`, "application/merge-patch+json", nil},
		{"patch without the field keeps null", http.MethodPatch, `{"title":"Planner"}`, "application/merge-patch+json", nil},
	}
	for _, step := range steps {
		t.Run(step.name, func(t *testing.T) {
			rec := humaRequest(t, e, step.method, path, step.body, token, step.contentType)
			require.Equal(t, http.StatusOK, rec.Code, "body: %s", rec.Body.String())
			assert.Equal(t, step.want, decodePlannerView(t, rec.Body.Bytes()).PlannerShowBusy)
			got := read(t)
			assert.Equal(t, "planner", got.ViewKind)
			assert.Equal(t, step.want, got.PlannerShowBusy)
		})
	}

	t.Run("unknown kind", func(t *testing.T) {
		rec := humaRequest(t, e, http.MethodPost, "/api/v2/projects/1/views", `{"title":"Nope","view_kind":"planer"}`, token, "")
		assert.Equal(t, http.StatusUnprocessableEntity, rec.Code, "body: %s", rec.Body.String())
	})
}

func TestProjectViewPlannerDefaultViewsV2(t *testing.T) {
	e, err := setupTestEnv()
	require.NoError(t, err)
	token := humaTokenFor(t, &testuser1)

	assertDefaultViews := func(t *testing.T, projectID int64) {
		t.Helper()
		rec := humaRequest(t, e, http.MethodGet, fmt.Sprintf("/api/v2/projects/%d/views", projectID), "", token, "")
		require.Equal(t, http.StatusOK, rec.Code, "body: %s", rec.Body.String())
		var env struct {
			Items []struct {
				Title           string  `json:"title"`
				ViewKind        string  `json:"view_kind"`
				Position        float64 `json:"position"`
				PlannerShowBusy *bool   `json:"planner_show_busy"`
			} `json:"items"`
		}
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &env))
		require.Len(t, env.Items, 5)
		kinds := make([]string, 0, len(env.Items))
		for _, v := range env.Items {
			kinds = append(kinds, v.ViewKind)
		}
		assert.Equal(t, []string{"list", "gantt", "table", "kanban", "planner"}, kinds)
		last := env.Items[4]
		assert.Equal(t, "Planner", last.Title)
		assert.InDelta(t, 500, last.Position, 0)
		assert.Nil(t, last.PlannerShowBusy)
	}

	t.Run("new project", func(t *testing.T) {
		rec := humaRequest(t, e, http.MethodPost, "/api/v2/projects", `{"title":"Fresh project"}`, token, "")
		require.Equal(t, http.StatusCreated, rec.Code, "body: %s", rec.Body.String())
		var project struct {
			ID int64 `json:"id"`
		}
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &project))
		assertDefaultViews(t, project.ID)
	})

	t.Run("new saved filter", func(t *testing.T) {
		rec := humaRequest(t, e, http.MethodPost, "/api/v2/filters", `{"title":"Fresh filter","filters":{"filter":"done = false"}}`, token, "")
		require.Equal(t, http.StatusCreated, rec.Code, "body: %s", rec.Body.String())
		var filter struct {
			ID int64 `json:"id"`
		}
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &filter))
		// Saved filters expose their views under the pseudo project id -id-1.
		assertDefaultViews(t, -filter.ID-1)
	})
}
