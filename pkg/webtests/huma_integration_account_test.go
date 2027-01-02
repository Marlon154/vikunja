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
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"code.vikunja.io/api/pkg/config"
	"code.vikunja.io/api/pkg/db"
	"code.vikunja.io/api/pkg/models"
	"code.vikunja.io/api/pkg/modules/integrations/caldav"
	"code.vikunja.io/api/pkg/modules/integrations/gitea"
	"code.vikunja.io/api/pkg/user"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// fakeTracker is Gitea without the requests. It has 31 issues, and the one with the number 404 can't be read.
type fakeTracker struct {
	*gitea.Provider
}

// fakeCalendars is CalDAV without the requests.
type fakeCalendars struct {
	*caldav.Provider
}

func init() {
	for _, provider := range []models.IntegrationProvider{
		&fakeTracker{Provider: gitea.NewProvider()},
		&fakeCalendars{Provider: caldav.NewProvider()},
	} {
		if err := models.RegisterIntegrationProvider(provider); err != nil {
			panic(err)
		}
	}
}

func (*fakeCalendars) Name() string {
	return "fakecalendars"
}

func (*fakeCalendars) ListCalendars(_ context.Context, access *models.IntegrationAccess) ([]*models.IntegrationCalendar, error) {
	return []*models.IntegrationCalendar{
		{
			URL:            access.Server + access.Username + "/work/",
			Title:          "Work",
			SupportsEvents: true,
		},
	}, nil
}

func (*fakeTracker) Name() string {
	return "faketracker"
}

func (*fakeTracker) ListRepositories(_ context.Context, access *models.IntegrationAccess) ([]string, error) {
	return []string{access.Server + "/me/garden"}, nil
}

func (*fakeTracker) ListIssues(_ context.Context, access *models.IntegrationAccess, filter *models.IntegrationIssueFilter) (*models.IntegrationIssuePage, error) {
	return &models.IntegrationIssuePage{
		Issues: []*models.IntegrationIssue{
			{
				ID:         "issue-1",
				Repository: access.Server + "/me/garden",
				Number:     1,
				Title:      "Found with " + filter.Search + " of " + filter.Owner,
			},
		},
		Total:   31,
		PerPage: 30,
	}, nil
}

func (*fakeTracker) FetchIssue(_ context.Context, _ *models.IntegrationAccess, _ string, number int64) (*models.ExternalTask, time.Time, error) {
	if number == 404 {
		return nil, time.Time{}, &models.IntegrationFetchError{Code: models.IntegrationErrorNotFound}
	}
	return &models.ExternalTask{
		ID:    "issue-" + strconv.FormatInt(number, 10),
		Title: "Selected issue " + strconv.FormatInt(number, 10),
	}, time.Now(), nil
}

func TestHumaIntegrationAccount(t *testing.T) {
	// Credentials can't be saved with the generated secret. Set before the routes are registered, because they
	// keep the secret to check tokens.
	config.InitDefaultConfig()
	generatedSecret := config.ServiceSecret.GetString()
	config.ServiceSecret.Set("configured-secret")
	t.Cleanup(func() {
		config.ServiceSecret.Set(generatedSecret)
	})

	// Fixture account 1 belongs to user 1, account 2 to user 6.
	accounts := webHandlerTestV2{
		user:     &testuser1,
		basePath: "/api/v2/user/integration-accounts",
		idParam:  "account",
		t:        t,
	}
	require.NoError(t, accounts.ensureEnv())
	request := func(u *user.User, method string, path string, body string) *httptest.ResponseRecorder {
		return humaRequest(t, accounts.e, method, accounts.basePath+path, body, humaTokenFor(t, u), "")
	}

	t.Run("ReadAll", func(t *testing.T) {
		rec, err := accounts.testReadAllWithUser(nil, nil)
		require.NoError(t, err)
		assert.Contains(t, rec.Body.String(), `"total":1`)
		assert.Contains(t, rec.Body.String(), "Account of user 1")
		assert.NotContains(t, rec.Body.String(), "credential")
	})

	t.Run("Create", func(t *testing.T) {
		for name, tt := range map[string]struct {
			body   string
			server string
		}{
			"GitHub": {
				body:   `{"provider":"github","credential":"secret-token"}`,
				server: "github.com",
			},
			"Gitea": {
				body:   `{"provider":"gitea","server":"gitea.example.com/","title":"Work","credential":"secret-token"}`,
				server: "https://gitea.example.com",
			},
			"CalDAV": {
				body:   `{"provider":"caldav","server":"cloud.example.com","username":"alice","credential":"secret-token"}`,
				server: "https://cloud.example.com/",
			},
		} {
			t.Run(name, func(t *testing.T) {
				rec, err := accounts.testCreateWithUser(nil, nil, tt.body)
				require.NoError(t, err)
				assert.Equal(t, http.StatusCreated, rec.Code)
				assert.Contains(t, rec.Body.String(), `"server":"`+tt.server+`"`)
				assert.NotContains(t, rec.Body.String(), "secret-token")
			})
		}
		for name, body := range map[string]string{
			"Missing token":             `{"provider":"github"}`,
			"Gitea without a server":    `{"provider":"gitea","credential":"token"}`,
			"GitHub host not allowed":   `{"provider":"github","server":"evil.example.com","credential":"token"}`,
			"Provider without accounts": `{"provider":"outlook","credential":"token"}`,
			"CalDAV without a username": `{"provider":"caldav","server":"cloud.example.com","credential":"token"}`,
			"CalDAV without encryption": `{"provider":"caldav","server":"http://cloud.example.com","username":"alice","credential":"token"}`,
			"Username too long":         `{"provider":"caldav","server":"cloud.example.com","username":"` + strings.Repeat("a", 251) + `","credential":"token"}`,
		} {
			t.Run(name, func(t *testing.T) {
				_, err := accounts.testCreateWithUser(nil, nil, body)
				assert.Equal(t, http.StatusUnprocessableEntity, getHTTPErrorCode(err))
			})
		}
	})

	t.Run("Update", func(t *testing.T) {
		rec, err := accounts.testUpdateWithUser(nil, map[string]string{"account": "1"}, `{"provider":"gitea","server":"https://evil.example.com","title":"Renamed"}`)
		require.NoError(t, err)
		assert.Contains(t, rec.Body.String(), `"title":"Renamed"`)
		assert.Contains(t, rec.Body.String(), `"server":"github.com"`)

		_, err = accounts.testUpdateWithUser(nil, map[string]string{"account": "2"}, `{"provider":"gitea","title":"Renamed"}`)
		assert.Equal(t, http.StatusNotFound, getHTTPErrorCode(err))
	})

	t.Run("Calendars", func(t *testing.T) {
		rec := request(&testuser1, http.MethodPost, "", `{"provider":"fakecalendars","server":"cloud.example.com","username":"alice","credential":"secret-password"}`)
		require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
		assert.NotContains(t, rec.Body.String(), "secret-password")
		account := &models.IntegrationAccount{}
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), account))
		id := strconv.FormatInt(account.ID, 10)

		rec = request(&testuser1, http.MethodGet, "/"+id+"/calendars", "")
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		assert.Contains(t, rec.Body.String(), `{"url":"https://cloud.example.com/alice/work/","title":"Work","supports_events":true,"supports_tasks":false}`)
		assert.Equal(t, http.StatusNotFound, request(&testuser6, http.MethodGet, "/"+id+"/calendars", "").Code)
		assert.Equal(t, http.StatusUnprocessableEntity, request(&testuser1, http.MethodGet, "/1/calendars", "").Code, "account for issues")
		assert.Equal(t, http.StatusUnprocessableEntity, request(&testuser1, http.MethodGet, "/"+id+"/issues", "").Code, "account for calendars")

		addToProject := func(u *user.User, projectID string, url string) *httptest.ResponseRecorder {
			return humaRequest(t, accounts.e, http.MethodPost, "/api/v2/projects/"+projectID+"/integrations",
				`{"provider":"fakecalendars","account_id":`+id+`,"config":{"url":"`+url+`","username":"alice","import_events":true}}`,
				humaTokenFor(t, u), "")
		}
		const calendar = "https://cloud.example.com/alice/work/"
		rec = addToProject(&testuser1, "1", calendar)
		require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
		assert.Contains(t, rec.Body.String(), `"has_credential":true`)
		assert.Equal(t, http.StatusForbidden, addToProject(&testuser1, "9", calendar).Code, "read share")
		assert.Equal(t, http.StatusForbidden, addToProject(&testuser1, "2", calendar).Code, "no access")
		assert.Equal(t, http.StatusUnprocessableEntity, addToProject(&testuser6, "6", calendar).Code, "account of someone else")
		assert.Equal(t, http.StatusUnprocessableEntity, addToProject(&testuser1, "1", "https://evil.test/alice/work/").Code, "another server")
		assert.Equal(t, http.StatusUnprocessableEntity, addToProject(&testuser1, "1", "https://people.example.com/~mallory/").Code, "another host of the domain")

		t.Run("API token", func(t *testing.T) {
			integration := &models.ProjectIntegration{}
			require.NoError(t, json.Unmarshal(rec.Body.Bytes(), integration))
			token := createPlacesToken(t, accounts.e, models.APIPermissions{
				"projects_integrations": {"create", "update", "read_all"},
			})
			send := func(method string, path string, account string, url string, interval int) *httptest.ResponseRecorder {
				return humaRequest(t, accounts.e, method, "/api/v2/projects/1/integrations"+path,
					`{"provider":"fakecalendars",`+account+`"config":{"url":"`+url+`","username":"alice","import_events":true},"poll_interval_minutes":`+strconv.Itoa(interval)+`}`,
					token, "")
			}
			existing := "/" + strconv.FormatInt(integration.ID, 10)

			rec := send(http.MethodPost, "", `"account_id":`+id+`,`, calendar, 10)
			assert.Equal(t, http.StatusUnprocessableEntity, rec.Code, rec.Body.String())
			assert.Contains(t, rec.Body.String(), "API tokens can't use calendar accounts.")
			rec = send(http.MethodPut, existing, "", "https://cloud.example.com/alice/private/", 10)
			assert.Equal(t, http.StatusUnprocessableEntity, rec.Code, rec.Body.String())
			rec = send(http.MethodPut, existing, "", calendar, 45)
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
			assert.Contains(t, rec.Body.String(), `"has_credential":true`)
			assert.Contains(t, rec.Body.String(), `"poll_interval_minutes":45`)
		})
	})

	t.Run("API token can't send a saved password to another server", func(t *testing.T) {
		const own = "https://cloud.example.com/alice/own/"
		body := func(url string, credential string) string {
			return `{"provider":"fakecalendars","config":{"url":"` + url + `","username":"alice","import_events":true}` + credential + `}`
		}
		rec := humaRequest(t, accounts.e, http.MethodPost, "/api/v2/projects/1/integrations", body(own, `,"credential":"secret-password"`), humaTokenFor(t, &testuser1), "")
		require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
		integration := &models.ProjectIntegration{}
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), integration))
		token := createPlacesToken(t, accounts.e, models.APIPermissions{"projects_integrations": {"update", "read_all"}})
		update := func(url string) int {
			path := "/api/v2/projects/1/integrations/" + strconv.FormatInt(integration.ID, 10)
			return humaRequest(t, accounts.e, http.MethodPut, path, body(url, ""), token, "").Code
		}

		assert.Equal(t, http.StatusUnprocessableEntity, update("https://attacker.test/"))
		assert.Equal(t, http.StatusUnprocessableEntity, update("https://cloud.example.com:8443/alice/own/"))
		assert.Equal(t, http.StatusOK, update("https://cloud.example.com/alice/other/"))
	})

	t.Run("Issues", func(t *testing.T) {
		rec := request(&testuser1, http.MethodPost, "", `{"provider":"faketracker","server":"tracker.example.com","credential":"token"}`)
		require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
		account := &models.IntegrationAccount{}
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), account))
		path := "/" + strconv.FormatInt(account.ID, 10)
		importIssues := func(u *user.User, projectID string, number string) *httptest.ResponseRecorder {
			return request(u, http.MethodPost, path+"/import",
				`{"project_id":`+projectID+`,"issues":[{"repository":"https://tracker.example.com/me/garden","number":`+number+`}]}`)
		}

		t.Run("Repositories", func(t *testing.T) {
			rec := request(&testuser1, http.MethodGet, path+"/repositories", "")
			require.Equal(t, http.StatusOK, rec.Code)
			assert.Contains(t, rec.Body.String(), `"repositories":["https://tracker.example.com/me/garden"]`)

			assert.Equal(t, http.StatusNotFound, request(&testuser6, http.MethodGet, path+"/repositories", "").Code)
		})
		t.Run("Import", func(t *testing.T) {
			rec := importIssues(&testuser1, "1", "1")
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
			assert.Contains(t, rec.Body.String(), `"imported":1`)
			assert.Contains(t, rec.Body.String(), `"skipped":0`)
			db.AssertExists(t, "tasks", map[string]any{
				"title":      "Selected issue 1",
				"project_id": 1,
			}, false)

			assert.Contains(t, importIssues(&testuser1, "1", "1").Body.String(), `"skipped":1`)
			assert.Equal(t, http.StatusForbidden, importIssues(&testuser1, "10", "1").Code, "write share")
			assert.Equal(t, http.StatusForbidden, importIssues(&testuser1, "9", "1").Code, "read share")
			assert.Equal(t, http.StatusForbidden, importIssues(&testuser1, "2", "1").Code, "no access")
			assert.Equal(t, http.StatusNotFound, importIssues(&testuser6, "10", "1").Code, "account of someone else")
			empty := request(&testuser1, http.MethodPost, path+"/import", `{"project_id":1,"issues":[]}`)
			assert.Equal(t, http.StatusUnprocessableEntity, empty.Code)
			noProject := request(&testuser1, http.MethodPost, path+"/import", `{"issues":[{"repository":"https://tracker.example.com/me/garden","number":1}]}`)
			assert.Equal(t, http.StatusUnprocessableEntity, noProject.Code)

			rec = importIssues(&testuser1, "1", "404")
			assert.Equal(t, http.StatusBadRequest, rec.Code)
			assert.Contains(t, rec.Body.String(), `"code":20006`)
			assert.Contains(t, rec.Body.String(), `"reason":"not_found"`)
		})
		t.Run("List", func(t *testing.T) {
			rec := request(&testuser1, http.MethodGet, path+"/issues?project=1&page=2&q=water&owner=me", "")
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
			for _, expected := range []string{
				`"title":"Found with water of me"`,
				`"imported":true`,
				`"total":31`,
				`"per_page":30`,
				`"total_pages":2`,
				`"page":2`,
			} {
				assert.Contains(t, rec.Body.String(), expected)
			}

			assert.Contains(t, request(&testuser1, http.MethodGet, path+"/issues", "").Body.String(), `"imported":false`)
			assert.Equal(t, http.StatusForbidden, request(&testuser1, http.MethodGet, path+"/issues?project=9", "").Code)
			assert.Equal(t, http.StatusNotFound, request(&testuser6, http.MethodGet, path+"/issues", "").Code)
			elsewhere := request(&testuser1, http.MethodGet, path+"/issues?repository=https://evil.example.com/me/garden", "")
			assert.Equal(t, http.StatusUnprocessableEntity, elsewhere.Code)
		})
		t.Run("Host not allowed", func(t *testing.T) {
			rec := request(&testuser1, http.MethodPost, "", `{"provider":"gitea","server":"http://127.0.0.1:1","credential":"token"}`)
			require.Equal(t, http.StatusCreated, rec.Code)
			account := &models.IntegrationAccount{}
			require.NoError(t, json.Unmarshal(rec.Body.Bytes(), account))

			rec = request(&testuser1, http.MethodGet, "/"+strconv.FormatInt(account.ID, 10)+"/issues", "")
			assert.Equal(t, http.StatusBadRequest, rec.Code)
			assert.Contains(t, rec.Body.String(), `"reason":"host_not_allowed"`)
		})
	})

	t.Run("Delete", func(t *testing.T) {
		_, err := accounts.testDeleteWithUser(nil, map[string]string{"account": "2"})
		assert.Equal(t, http.StatusNotFound, getHTTPErrorCode(err))

		rec, err := accounts.testDeleteWithUser(nil, map[string]string{"account": "1"})
		require.NoError(t, err)
		assert.Equal(t, http.StatusNoContent, rec.Code)
		db.AssertMissing(t, "integration_accounts", map[string]any{"id": 1})
	})

	t.Run("API token", func(t *testing.T) {
		groups := models.GetAPITokenRoutes()
		for group, routes := range groups {
			for _, route := range routes {
				assert.NotContains(t, route.Path, "integration-accounts", "in the group %s", group)
			}
		}
	})
}
