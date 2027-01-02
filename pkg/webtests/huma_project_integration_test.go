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
	"net/http/httptest"
	"net/url"
	"strconv"
	"testing"
	"time"

	"code.vikunja.io/api/pkg/config"
	"code.vikunja.io/api/pkg/db"
	"code.vikunja.io/api/pkg/models"
	"code.vikunja.io/api/pkg/modules/integrations/caldav"
	"code.vikunja.io/api/pkg/modules/integrations/gitea"
	"code.vikunja.io/api/pkg/modules/integrations/github"
	"code.vikunja.io/api/pkg/modules/integrations/outlook"

	"code.vikunja.io/api/pkg/user"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Providers are registered once per process, by FullInit in production.
func init() {
	for _, provider := range []models.IntegrationProvider{
		caldav.NewProvider(),
		gitea.NewProvider(),
		github.NewProvider(),
		outlook.NewProvider(),
	} {
		if err := models.RegisterIntegrationProvider(provider); err != nil {
			panic(err)
		}
	}
}

func TestHumaProjectIntegration(t *testing.T) {
	// Credentials can't be saved with the generated secret. Set before the routes are registered, because they
	// keep the secret to check tokens.
	config.InitDefaultConfig()
	generatedSecret := config.ServiceSecret.GetString()
	config.ServiceSecret.Set("configured-secret")
	t.Cleanup(func() {
		config.ServiceSecret.Set(generatedSecret)
	})

	owned := webHandlerTestV2{
		user:     &testuser1,
		basePath: "/api/v2/projects/1/integrations",
		idParam:  "integration",
		t:        t,
	}
	require.NoError(t, owned.ensureEnv())

	// Fixture integrations 1 to 4 are in projects user 1 owns or has read, write and admin access to.
	on := func(projectID string) *webHandlerTestV2 {
		return &webHandlerTestV2{
			user:     &testuser1,
			basePath: "/api/v2/projects/" + projectID + "/integrations",
			idParam:  "integration",
			t:        t,
			e:        owned.e,
		}
	}
	sync := func(projectID string, id string) int {
		path := "/api/v2/projects/" + projectID + "/integrations/" + id + "/sync"
		return humaRequest(t, owned.e, http.MethodPost, path, "", humaTokenFor(t, &testuser1), "").Code
	}
	const validBody = `{"provider":"github","config":{"repository":"owner/repo"},"credential":"secret-token"}`

	t.Run("ReadAll", func(t *testing.T) {
		t.Run("Normal", func(t *testing.T) {
			rec, err := owned.testReadAllWithUser(nil, nil)
			require.NoError(t, err)
			assert.Contains(t, rec.Body.String(), `"total":1`)
			assert.Contains(t, rec.Body.String(), `"provider":"test"`)
			assert.NotContains(t, rec.Body.String(), "fixture-cursor")
		})
		t.Run("Write share", func(t *testing.T) {
			_, err := on("10").testReadAllWithUser(nil, nil)
			require.NoError(t, err)
		})
		t.Run("Read share", func(t *testing.T) {
			_, err := on("9").testReadAllWithUser(nil, nil)
			assert.Equal(t, http.StatusForbidden, getHTTPErrorCode(err))
		})
		t.Run("No access", func(t *testing.T) {
			_, err := on("2").testReadAllWithUser(nil, nil)
			assert.Equal(t, http.StatusForbidden, getHTTPErrorCode(err))
		})
	})

	t.Run("Create", func(t *testing.T) {
		t.Run("Normal", func(t *testing.T) {
			rec, err := owned.testCreateWithUser(nil, nil, `{"provider":"github","config":{"repository":"https://github.com/owner/repo"},"credential":"secret-token","project_id":2}`)
			require.NoError(t, err)
			assert.Equal(t, http.StatusCreated, rec.Code)
			assert.Contains(t, rec.Body.String(), `"project_id":1`)
			assert.Contains(t, rec.Body.String(), `"config":{"repository":"owner/repo"}`)
			assert.Contains(t, rec.Body.String(), `"has_credential":true`)
			assert.NotContains(t, rec.Body.String(), "secret-token")
		})
		t.Run("Gitea", func(t *testing.T) {
			rec, err := owned.testCreateWithUser(nil, nil, `{"provider":"gitea","config":{"repository":"gitea.example.com/owner/repo/issues","labels":["bug"]},"credential":"secret-token"}`)
			require.NoError(t, err)
			assert.Contains(t, rec.Body.String(), `"provider":"gitea"`)
			assert.Contains(t, rec.Body.String(), `"config":{"labels":["bug"],"repository":"https://gitea.example.com/owner/repo"}`)
			assert.NotContains(t, rec.Body.String(), "secret-token")
		})
		t.Run("CalDAV", func(t *testing.T) {
			const config = `{"url":"https://dav.example.com/alice/work","username":"alice","import_tasks":true}`
			rec, err := owned.testCreateWithUser(nil, nil, `{"provider":"caldav","config":`+config+`,"credential":"secret-password"}`)
			require.NoError(t, err)
			assert.Contains(t, rec.Body.String(), `"url":"https://dav.example.com/alice/work/"`)
			assert.Contains(t, rec.Body.String(), `"has_credential":true`)
			assert.NotContains(t, rec.Body.String(), "secret-password")
			rec, err = owned.testReadAllWithUser(nil, nil)
			require.NoError(t, err)
			assert.Contains(t, rec.Body.String(), `"provider":"caldav"`)
			assert.NotContains(t, rec.Body.String(), "secret-password")
			_, err = owned.testCreateWithUser(nil, nil, `{"provider":"caldav","config":`+config+`}`)
			assert.Equal(t, http.StatusUnprocessableEntity, getHTTPErrorCode(err))

			s := db.NewSession()
			defer s.Close()
			stored := &models.ProjectIntegration{}
			has, err := s.Where("provider = ?", "caldav").Get(stored)
			require.NoError(t, err)
			require.True(t, has)
			assert.NotEmpty(t, stored.EncryptedCredential)
			assert.NotContains(t, stored.EncryptedCredential, "secret-password")
		})
		t.Run("Write share", func(t *testing.T) {
			_, err := on("10").testCreateWithUser(nil, nil, validBody)
			assert.Equal(t, http.StatusForbidden, getHTTPErrorCode(err))
		})
		t.Run("Write share when members are allowed to", func(t *testing.T) {
			setting := func(u *user.User, allow string) int {
				body := `{"allow_member_integrations":` + allow + `}`
				return humaRequest(t, owned.e, http.MethodPatch, "/api/v2/projects/10", body, humaTokenFor(t, u), "application/merge-patch+json").Code
			}
			assert.Equal(t, http.StatusForbidden, setting(&testuser1, "true"), "not the owner")
			require.Equal(t, http.StatusOK, setting(&testuser6, "true"))

			rec, err := on("10").testCreateWithUser(nil, nil, validBody)
			require.NoError(t, err)
			created := &models.ProjectIntegration{}
			require.NoError(t, json.Unmarshal(rec.Body.Bytes(), created))
			own := map[string]string{"integration": strconv.FormatInt(created.ID, 10)}

			require.Equal(t, http.StatusOK, setting(&testuser6, "false"))
			_, err = on("10").testUpdateWithUser(nil, own, `{"provider":"github","config":{"repository":"owner/other"}}`)
			assert.Equal(t, http.StatusForbidden, getHTTPErrorCode(err))
			rec, err = on("10").testUpdateWithUser(nil, own, `{"provider":"github","config":{"repository":"owner/repo"},"disabled":true}`)
			require.NoError(t, err)
			assert.Contains(t, rec.Body.String(), `"disabled":true`)
			_, err = on("10").testDeleteWithUser(nil, own)
			require.NoError(t, err)
		})
		t.Run("Read share", func(t *testing.T) {
			_, err := on("9").testCreateWithUser(nil, nil, validBody)
			assert.Equal(t, http.StatusForbidden, getHTTPErrorCode(err))
		})
		t.Run("No access", func(t *testing.T) {
			_, err := on("2").testCreateWithUser(nil, nil, validBody)
			assert.Equal(t, http.StatusForbidden, getHTTPErrorCode(err))
		})
		for name, body := range map[string]string{
			"Missing token":        `{"provider":"github","config":{"repository":"owner/repo"}}`,
			"Invalid repository":   `{"provider":"github","config":{"repository":"https://evil.example.com/owner/repo"},"credential":"token"}`,
			"Gitea without a host": `{"provider":"gitea","config":{"repository":"owner/repo"},"credential":"token"}`,
			"Unknown provider":     `{"provider":"unknown","config":{"repository":"owner/repo"},"credential":"token"}`,
		} {
			t.Run(name, func(t *testing.T) {
				_, err := owned.testCreateWithUser(nil, nil, body)
				assert.Equal(t, http.StatusUnprocessableEntity, getHTTPErrorCode(err))
			})
		}
	})

	t.Run("Update", func(t *testing.T) {
		rec, err := owned.testCreateWithUser(nil, nil, validBody)
		require.NoError(t, err)
		created := &models.ProjectIntegration{}
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), created))
		id := map[string]string{"integration": strconv.FormatInt(created.ID, 10)}

		t.Run("Normal", func(t *testing.T) {
			rec, err := owned.testUpdateWithUser(nil, id, `{"provider":"github","config":{"repository":"owner/repo","labels":["bug"]},"poll_interval_minutes":30}`)
			require.NoError(t, err)
			assert.Contains(t, rec.Body.String(), `"labels":["bug"]`)
			assert.Contains(t, rec.Body.String(), `"poll_interval_minutes":30`)
			assert.Contains(t, rec.Body.String(), `"has_credential":true`)
		})
		t.Run("Integration of another project", func(t *testing.T) {
			_, err := on("10").testUpdateWithUser(nil, id, validBody)
			assert.Equal(t, http.StatusForbidden, getHTTPErrorCode(err))
		})
		t.Run("Read share", func(t *testing.T) {
			_, err := on("9").testUpdateWithUser(nil, map[string]string{"integration": "2"}, validBody)
			assert.Equal(t, http.StatusForbidden, getHTTPErrorCode(err))
		})
	})

	t.Run("Sync", func(t *testing.T) {
		assert.Equal(t, http.StatusAccepted, sync("1", "1"))
		assert.Equal(t, http.StatusForbidden, sync("10", "3"), "integration of someone else")
		assert.Equal(t, http.StatusForbidden, sync("9", "2"))
		assert.Equal(t, http.StatusForbidden, sync("1", "3"), "integration of another project")
		assert.Equal(t, http.StatusForbidden, sync("1", "9999"))

		s := db.NewSession()
		defer s.Close()
		due, err := s.Where("next_sync_at <= ?", time.Now().UTC()).In("id", []int64{1, 2, 3}).Count(&models.ProjectIntegration{})
		require.NoError(t, err)
		assert.Equal(t, int64(1), due)
	})

	t.Run("Connect", func(t *testing.T) {
		connect := func(projectID string, id string) *httptest.ResponseRecorder {
			path := "/api/v2/projects/" + projectID + "/integrations/" + id + "/connect"
			return humaRequest(t, owned.e, http.MethodPost, path, "", humaTokenFor(t, &testuser1), "")
		}
		callback := func(u *user.User, state string) int {
			body := `{"code":"code","state":"` + state + `"}`
			return humaRequest(t, owned.e, http.MethodPost, "/api/v2/integrations/callback", body, humaTokenFor(t, u), "").Code
		}
		rec, err := owned.testCreateWithUser(nil, nil, `{"provider":"outlook","config":{}}`)
		require.NoError(t, err)
		assert.Contains(t, rec.Body.String(), `"config":{"days_ahead":30}`)
		assert.Contains(t, rec.Body.String(), `"has_credential":false`)
		created := &models.ProjectIntegration{}
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), created))
		id := strconv.FormatInt(created.ID, 10)

		started := connect("1", id)
		require.Equal(t, http.StatusOK, started.Code)
		answer := struct {
			URL string `json:"url"`
		}{}
		require.NoError(t, json.Unmarshal(started.Body.Bytes(), &answer))
		authURL, err := url.Parse(answer.URL)
		require.NoError(t, err)
		assert.Equal(t, "login.microsoftonline.com", authURL.Host)
		state := authURL.Query().Get("state")
		require.NotEmpty(t, state)

		assert.Equal(t, http.StatusBadRequest, callback(&testuser1, "unknown"))
		assert.Equal(t, http.StatusBadRequest, callback(&testuser6, state), "started by another user")

		assert.Equal(t, http.StatusForbidden, connect("9", "2").Code, "read share")
		assert.Equal(t, http.StatusForbidden, connect("10", "3").Code, "integration of someone else")
		assert.Equal(t, http.StatusForbidden, connect("10", id).Code, "integration of another project")
		_, err = owned.testCreateWithUser(nil, nil, `{"provider":"outlook","config":{},"credential":"token"}`)
		assert.Equal(t, http.StatusUnprocessableEntity, getHTTPErrorCode(err))
	})

	t.Run("Delete", func(t *testing.T) {
		_, err := on("9").testDeleteWithUser(nil, map[string]string{"integration": "2"})
		assert.Equal(t, http.StatusForbidden, getHTTPErrorCode(err))

		_, err = on("11").testDeleteWithUser(nil, map[string]string{"integration": "4"})
		assert.Equal(t, http.StatusForbidden, getHTTPErrorCode(err), "integration of someone else")

		rec, err := owned.testDeleteWithUser(nil, map[string]string{"integration": "1"})
		require.NoError(t, err)
		assert.Equal(t, http.StatusNoContent, rec.Code)
		db.AssertMissing(t, "project_integrations", map[string]any{"id": 1})
	})
}

func TestHumaProjectIntegration_Disabled(t *testing.T) {
	config.IntegrationsEnabled.Set(false)
	defer config.IntegrationsEnabled.Set(true)
	e, err := setupTestEnv()
	require.NoError(t, err)

	rec := humaRequest(t, e, http.MethodGet, "/api/v2/projects/1/integrations", "", humaTokenFor(t, &testuser1), "")

	assert.Equal(t, http.StatusNotFound, rec.Code)
}
