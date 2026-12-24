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

package github

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"code.vikunja.io/api/pkg/config"
	"code.vikunja.io/api/pkg/models"
	"code.vikunja.io/api/pkg/modules/integrations/issues"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var testStart = time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)

// fakeGitHub answers like GitHub's list of repository issues.
type fakeGitHub struct {
	provider *Provider
	host     string
	now      time.Time
	issues   []*issues.Issue
	requests []*http.Request
	// Runs after a page was answered.
	afterRequest func()
}

func newFakeGitHub(t *testing.T) *fakeGitHub {
	t.Helper()
	fake := &fakeGitHub{now: testStart}
	server := httptest.NewTLSServer(fake)
	t.Cleanup(server.Close)

	fake.provider = &Provider{client: server.Client()}
	fake.host = strings.TrimPrefix(server.URL, "https://")
	allowHosts(t, fake.host)
	return fake
}

func allowHosts(t *testing.T, hosts ...string) {
	t.Helper()
	config.IntegrationsGithubEnterpriseHosts.Set(hosts)
	t.Cleanup(func() {
		config.IntegrationsGithubEnterpriseHosts.Set([]string{})
	})
}

func (f *fakeGitHub) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.requests = append(f.requests, r)
	query := r.URL.Query()

	matching := []*issues.Issue{}
	for _, i := range f.issues {
		since, _ := time.Parse(time.RFC3339, query.Get("since"))
		if (query.Get("state") == "all" || query.Get("state") == i.State) && !i.UpdatedAt.Before(since) {
			matching = append(matching, i)
		}
	}
	slices.SortStableFunc(matching, func(a, b *issues.Issue) int {
		return a.UpdatedAt.Compare(b.UpdatedAt)
	})

	page, _ := strconv.Atoi(query.Get("page"))
	size, _ := strconv.Atoi(query.Get("per_page"))
	start := min(max(page-1, 0)*size, len(matching))
	end := min(start+size, len(matching))
	if end < len(matching) {
		w.Header().Set("Link", `<https://example.com?after=1>; rel="next", <https://example.com?after=9>; rel="last"`)
	}
	w.Header().Set("Date", f.now.Format(http.TimeFormat))
	if err := json.NewEncoder(w).Encode(matching[start:end]); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
	}
	if f.afterRequest != nil {
		f.afterRequest()
	}
}

func (f *fakeGitHub) add(count int, updated time.Time) {
	for range count {
		number := int64(len(f.issues) + 1)
		f.issues = append(f.issues, &issues.Issue{
			ID:        1000 + number,
			Number:    number,
			Title:     "Issue " + strconv.FormatInt(number, 10),
			State:     "open",
			HTMLURL:   "https://github.com/owner/repo/issues/" + strconv.FormatInt(number, 10),
			UpdatedAt: updated,
		})
	}
}

// sync fetches all pages like the engine and returns the last seen state of every issue.
func (f *fakeGitHub) sync(t *testing.T, cfg map[string]any, cursor string) (seen map[string]*models.ExternalTask, next string) {
	t.Helper()
	cfg["repository"] = "https://" + f.host + "/owner/repo"
	seen = map[string]*models.ExternalTask{}
	for range 20 {
		result, err := f.provider.Fetch(context.Background(), &models.IntegrationFetchRequest{
			Config:     cfg,
			Credential: "token",
			Cursor:     cursor,
		})
		require.NoError(t, err)
		for _, task := range result.Tasks {
			seen[task.ID] = task
		}
		if !result.HasMore {
			return seen, result.Cursor
		}
		require.NotEqual(t, cursor, result.Cursor)
		cursor = result.Cursor
	}
	require.Fail(t, "the sync never ends")
	return nil, ""
}

func TestProvider_Fetch(t *testing.T) {
	t.Run("request", func(t *testing.T) {
		fake := newFakeGitHub(t)
		fake.sync(t, map[string]any{
			"labels":   []string{"bug", "help wanted"},
			"assignee": "octocat",
		}, "")

		require.Len(t, fake.requests, 1)
		request := fake.requests[0]
		assert.Equal(t, "/api/v3/repos/owner/repo/issues", request.URL.Path)
		assert.Equal(t, "Bearer token", request.Header.Get("Authorization"))
		assert.Equal(t, url.Values{
			"state":     {"open"},
			"sort":      {"updated"},
			"direction": {"asc"},
			"per_page":  {"100"},
			"labels":    {"bug,help wanted"},
			"assignee":  {"octocat"},
		}, request.URL.Query())
	})
	t.Run("issues become tasks", func(t *testing.T) {
		fake := newFakeGitHub(t)
		fake.add(2, testStart.Add(-time.Hour))
		fake.issues[0].Body = "Some **text**"
		fake.issues[1].PullRequest = &struct{}{}

		seen, _ := fake.sync(t, map[string]any{}, "")
		assert.Equal(t, map[string]*models.ExternalTask{
			"1001": {
				ID:          "1001",
				URL:         "https://github.com/owner/repo/issues/1",
				Title:       "Issue 1",
				Description: "[owner/repo#1](https://github.com/owner/repo/issues/1)\n\nSome **text**",
			},
		}, seen)

		seen, _ = fake.sync(t, map[string]any{"include_pull_requests": true}, "")
		assert.Len(t, seen, 2)
	})
	t.Run("only changes after the import", func(t *testing.T) {
		fake := newFakeGitHub(t)
		fake.add(3, testStart.Add(-time.Hour))
		seen, cursor := fake.sync(t, map[string]any{}, "")
		require.Len(t, seen, 3)

		fake.now = testStart.Add(time.Hour)
		fake.issues[0].State = "closed"
		fake.issues[0].UpdatedAt = testStart.Add(30 * time.Minute)
		seen, cursor = fake.sync(t, map[string]any{}, cursor)
		require.Len(t, seen, 1)
		assert.True(t, seen["1001"].Done)

		// The cursor stays when there is nothing new.
		_, unchanged := fake.sync(t, map[string]any{}, cursor)
		assert.JSONEq(t, cursor, unchanged)
	})
	t.Run("changes during the import", func(t *testing.T) {
		fake := newFakeGitHub(t)
		for i := range 250 {
			fake.add(1, testStart.Add(time.Duration(i-1000)*time.Minute))
		}
		// After every page, one of the first issues is closed, another one is edited and one is created.
		changes := 0
		fake.afterRequest = func() {
			if changes == 3 {
				return
			}
			fake.now = fake.now.Add(time.Minute)
			fake.issues[changes].State = "closed"
			fake.issues[changes].UpdatedAt = fake.now
			fake.issues[100+changes].Title = "Edited"
			fake.issues[100+changes].UpdatedAt = fake.now
			fake.add(1, fake.now)
			changes++
		}

		imported, cursor := fake.sync(t, map[string]any{}, "")
		changed, _ := fake.sync(t, map[string]any{}, cursor)

		for i, issue := range fake.issues {
			id := strconv.FormatInt(issue.ID, 10)
			latest := changed[id]
			if latest == nil {
				latest = imported[id]
			}
			require.NotNil(t, latest, "issue %d was missed", i+1)
			assert.Equal(t, issue.Title, latest.Title)
			assert.Equal(t, issue.State == "closed", latest.Done, "issue %d", i+1)
		}
	})
	t.Run("more than a page changed in the same second", func(t *testing.T) {
		fake := newFakeGitHub(t)
		fake.add(50, testStart.Add(-2*time.Hour))
		fake.add(330, testStart.Add(-time.Hour))
		fake.add(50, testStart.Add(-time.Minute))

		seen, _ := fake.sync(t, map[string]any{}, "")

		assert.Len(t, seen, 430)
	})
	t.Run("closed before the settings changed", func(t *testing.T) {
		fake := newFakeGitHub(t)
		fake.add(2, testStart.Add(-time.Hour))
		_, cursor := fake.sync(t, map[string]any{}, "")

		fake.issues[0].State = "closed"
		fake.issues[0].UpdatedAt = testStart.Add(time.Hour)
		fake.now = testStart.Add(24 * time.Hour)
		changed := map[string]any{"include_pull_requests": true}
		seen, cursor := fake.sync(t, changed, cursor)
		assert.NotContains(t, seen, "1001")
		assert.Contains(t, seen, "1002", "all open issues are imported again")

		seen, _ = fake.sync(t, changed, cursor)
		require.Contains(t, seen, "1001")
		assert.True(t, seen["1001"].Done)
	})
}

type roundTripper func(req *http.Request) (*http.Response, error)

func (r roundTripper) RoundTrip(req *http.Request) (*http.Response, error) {
	return r(req)
}

func TestProvider_FetchErrors(t *testing.T) {
	tests := []struct {
		name    string
		status  int
		header  http.Header
		body    string
		code    models.IntegrationSyncError
		retryIn time.Duration
	}{
		{
			name:   "bad token",
			status: http.StatusUnauthorized,
			body:   `{"message":"Bad credentials"}`,
			code:   models.IntegrationErrorAuth,
		},
		{
			name:   "unknown repository",
			status: http.StatusNotFound,
			body:   `{"message":"Not Found"}`,
			code:   models.IntegrationErrorNotFound,
		},
		{
			name:   "missing permission",
			status: http.StatusForbidden,
			header: http.Header{"X-Ratelimit-Remaining": {"4999"}},
			body:   `{"message":"Resource not accessible by personal access token"}`,
			code:   models.IntegrationErrorNotFound,
		},
		{
			name:   "rate limit",
			status: http.StatusForbidden,
			header: http.Header{
				"X-Ratelimit-Remaining": {"0"},
				"X-Ratelimit-Reset":     {strconv.FormatInt(time.Now().Add(time.Hour).Unix(), 10)},
			},
			body:    `{"message":"API rate limit exceeded"}`,
			code:    models.IntegrationErrorRateLimited,
			retryIn: time.Hour,
		},
		{
			name:    "secondary rate limit",
			status:  http.StatusTooManyRequests,
			header:  http.Header{"Retry-After": {"120"}},
			body:    `{"message":"You have exceeded a secondary rate limit"}`,
			code:    models.IntegrationErrorRateLimited,
			retryIn: 2 * time.Minute,
		},
		{
			name:   "unknown assignee",
			status: http.StatusUnprocessableEntity,
			body:   `{"message":"Validation Failed"}`,
			code:   models.IntegrationErrorConfig,
		},
		{
			name:   "outage",
			status: http.StatusBadGateway,
			body:   `<html>Bad gateway</html>`,
			code:   models.IntegrationErrorUnavailable,
		},
		{
			name:   "not an api",
			status: http.StatusOK,
			header: http.Header{"Date": {testStart.Format(http.TimeFormat)}},
			body:   `<html>Login</html>`,
			code:   models.IntegrationErrorUnavailable,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			provider := &Provider{
				client: &http.Client{
					Transport: roundTripper(func(req *http.Request) (*http.Response, error) {
						assert.Equal(t, "https://api.github.com/repos/owner/repo/issues", strings.Split(req.URL.String(), "?")[0])
						recorder := httptest.NewRecorder()
						for name, values := range tt.header {
							recorder.Header()[name] = values
						}
						recorder.WriteHeader(tt.status)
						_, _ = recorder.WriteString(tt.body)
						return recorder.Result(), nil
					}),
				},
			}

			_, err := provider.Fetch(context.Background(), &models.IntegrationFetchRequest{
				Config:     map[string]any{"repository": "owner/repo"},
				Credential: "secret-token",
			})

			var fetchErr *models.IntegrationFetchError
			require.ErrorAs(t, err, &fetchErr)
			assert.Equal(t, tt.code, fetchErr.Code)
			assert.NotContains(t, err.Error(), "secret-token")
			if tt.retryIn == 0 {
				assert.True(t, fetchErr.RetryAt.IsZero())
			} else {
				assert.WithinDuration(t, time.Now().Add(tt.retryIn), fetchErr.RetryAt, 10*time.Second)
			}
		})
	}

	t.Run("host not allowed anymore", func(t *testing.T) {
		_, err := NewProvider().Fetch(context.Background(), &models.IntegrationFetchRequest{
			Config:     map[string]any{"repository": "https://github.example.com/owner/repo"},
			Credential: "token",
		})

		var fetchErr *models.IntegrationFetchError
		require.ErrorAs(t, err, &fetchErr)
		assert.Equal(t, models.IntegrationErrorConfig, fetchErr.Code)
	})
}

func TestProvider_ValidateConfig(t *testing.T) {
	allowHosts(t, "GitHub.example.com")
	provider := NewProvider()

	t.Run("normalizes", func(t *testing.T) {
		cfg := map[string]any{
			"repository":            " https://github.com/owner/repo.git ",
			"labels":                []any{" bug ", "", "bug"},
			"assignee":              "@octocat",
			"include_pull_requests": false,
		}
		require.NoError(t, provider.ValidateConfig(cfg, true))

		assert.Equal(t, map[string]any{
			"repository": "owner/repo",
			"labels":     []any{"bug"},
			"assignee":   "octocat",
		}, cfg)
	})

	for value, expected := range map[string]string{
		"owner/repo":            "owner/repo",
		"github.com/owner/repo": "owner/repo",
		"https://github.com/owner/repo/issues?q=is%3Aopen": "owner/repo",
		"https://token@github.com/my-org/.github":          "my-org/.github",
		"https://github.example.com/owner/repo":            "https://github.example.com/owner/repo",
		"http://GITHUB.example.com/owner/repo/":            "https://github.example.com/owner/repo",
	} {
		t.Run(value, func(t *testing.T) {
			cfg := map[string]any{"repository": value}
			require.NoError(t, provider.ValidateConfig(cfg, true))
			assert.Equal(t, expected, cfg["repository"])
		})
	}

	for name, cfg := range map[string]map[string]any{
		"no repository":       {},
		"only an owner":       {"repository": "owner"},
		"only an owner url":   {"repository": "https://github.com/owner/"},
		"path traversal":      {"repository": "owner/.."},
		"path traversal url":  {"repository": "https://github.com/owner/%2E%2E%2F/x"},
		"query in the name":   {"repository": "owner/repo?x=1"},
		"host not allowed":    {"repository": "https://evil.example.com/owner/repo"},
		"host with user info": {"repository": "https://github.com@evil.example.com/owner/repo"},
		"wrong type":          {"repository": 5},
		"unknown setting": {
			"repository": "owner/repo",
			"token":      "secret",
		},
		"label with a comma": {
			"repository": "owner/repo",
			"labels":     []any{"a,b"},
		},
	} {
		t.Run(name, func(t *testing.T) {
			var validationErr models.ValidationHTTPError
			require.ErrorAs(t, provider.ValidateConfig(cfg, true), &validationErr)
		})
	}

	t.Run("no token", func(t *testing.T) {
		var validationErr models.ValidationHTTPError
		require.ErrorAs(t, provider.ValidateConfig(map[string]any{"repository": "owner/repo"}, false), &validationErr)
		assert.Equal(t, []string{"credential"}, validationErr.InvalidFields)
	})
}
