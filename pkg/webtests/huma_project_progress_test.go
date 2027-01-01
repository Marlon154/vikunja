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
	"net/http"
	"testing"

	"code.vikunja.io/api/pkg/models"
	"code.vikunja.io/api/pkg/modules/auth"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestHumaProjectProgress(t *testing.T) {
	e, err := setupTestEnv()
	require.NoError(t, err)

	type list struct {
		Items []map[string]any `json:"items"`
		Total int64            `json:"total"`
	}
	get := func(t *testing.T, token, query string) list {
		t.Helper()
		rec := humaRequest(t, e, http.MethodGet, "/api/v2/projects/progress"+query, "", token, "")
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		var body list
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
		return body
	}
	user1 := humaTokenFor(t, &testuser1)

	t.Run("some projects", func(t *testing.T) {
		body := get(t, user1, "?project_ids=22&project_ids=3")
		assert.Equal(t, int64(2), body.Total)
		assert.Equal(t, []map[string]any{
			{
				"project_id":    float64(3),
				"total_tasks":   float64(1),
				"done_tasks":    float64(0),
				"overdue_tasks": float64(0),
				"open_duration": float64(0),
			},
			{
				"project_id":    float64(22),
				"total_tasks":   float64(2),
				"done_tasks":    float64(1),
				"overdue_tasks": float64(1),
				"open_duration": float64(0),
				"next_due_date": "2018-10-30T22:25:24Z",
			},
		}, body.Items)
	})
	t.Run("all projects", func(t *testing.T) {
		body := get(t, user1, "")
		ids := make([]any, 0, len(body.Items))
		for _, item := range body.Items {
			ids = append(ids, item["project_id"])
		}
		assert.Contains(t, ids, float64(1))
		assert.NotContains(t, ids, float64(2))
		assert.NotContains(t, ids, float64(22))
	})
	t.Run("forbidden project is left out", func(t *testing.T) {
		body := get(t, humaTokenFor(t, &testuser13), "?project_ids=1")
		assert.Equal(t, int64(0), body.Total)
		assert.Empty(t, body.Items)
	})
	t.Run("link share", func(t *testing.T) {
		token, err := auth.NewLinkShareJWTAuthtoken(&models.LinkSharing{
			ID:         1,
			Hash:       "test",
			ProjectID:  1,
			Permission: models.PermissionRead,
		})
		require.NoError(t, err)
		body := get(t, token, "?project_ids=1&project_ids=2")
		require.Len(t, body.Items, 1)
		assert.InDelta(t, 1, body.Items[0]["project_id"], 0)
	})
	t.Run("without a token", func(t *testing.T) {
		rec := humaRequest(t, e, http.MethodGet, "/api/v2/projects/progress", "", "", "")
		assert.Equal(t, http.StatusUnauthorized, rec.Code, rec.Body.String())
	})
}
