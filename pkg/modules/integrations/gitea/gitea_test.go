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

package gitea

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

// fakeGitea answers like Gitea's list of repository issues.
type fakeGitea struct {
	provider *Provider
	url      string
	now      time.Time
	issues   []*issue
	requests []*http.Request
	// Runs after a page was answered.
	afterRequest func()
}

func newFakeGitea(t *testing.T) *fakeGitea {
	t.Helper()
	fake := &fakeGitea{now: testStart}
	server := httptest.NewTLSServer(fake)
	t.Cleanup(server.Close)

	fake.provider = &Provider{client: server.Client()}
	fake.url = server.URL
	return fake
}

func (f *fakeGitea) matches(i *issue, query url.Values) bool {
	since, _ := time.Parse(time.RFC3339, query.Get("since"))
	if query.Get("state") != "all" && query.Get("state") != i.State || i.UpdatedAt.Before(since) {
		return false
	}
	if query.Get("type") == "issues" && i.PullRequest != nil {
		return false
	}
	for name := range strings.SplitSeq(query.Get("labels"), ",") {
		known := slices.ContainsFunc(f.issues, func(other *issue) bool {
			return other.hasLabels([]string{name})
		})
		// Like the real one, it ignores labels which don't exist.
		if known && !i.hasLabels([]string{name}) {
			return false
		}
	}
	return true
}

func (f *fakeGitea) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.requests = append(f.requests, r)
	query := r.URL.Query()

	matching := []*issue{}
	for _, i := range slices.Backward(f.issues) {
		if f.matches(i, query) {
			matching = append(matching, i)
		}
	}

	page, _ := strconv.Atoi(query.Get("page"))
	size, _ := strconv.Atoi(query.Get("limit"))
	size = min(size, 50)
	start := min(max(page-1, 0)*size, len(matching))
	end := min(start+size, len(matching))
	if end < len(matching) {
		w.Header().Set("Link", `<https://example.com?page=2>; rel="next",<https://example.com?page=9>; rel="last"`)
	}
	w.Header().Set("X-Total-Count", strconv.Itoa(len(matching)))
	w.Header().Set("Date", f.now.Format(http.TimeFormat))
	if err := json.NewEncoder(w).Encode(matching[start:end]); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
	}
	if f.afterRequest != nil {
		f.afterRequest()
	}
}

func (f *fakeGitea) add(count int, updated time.Time) {
	for range count {
		number := int64(len(f.issues) + 1)
		f.issues = append(f.issues, &issue{
			Issue: issues.Issue{
				ID:        1000 + number,
				Number:    number,
				Title:     "Issue " + strconv.FormatInt(number, 10),
				State:     "open",
				HTMLURL:   "https://gitea.example.com/owner/repo/issues/" + strconv.FormatInt(number, 10),
				UpdatedAt: updated,
			},
		})
	}
}

func (f *fakeGitea) close(i *issue) {
	i.State = "closed"
	i.UpdatedAt = f.now
}

// sync fetches all pages like the engine and returns the last seen state of every issue.
func (f *fakeGitea) sync(t *testing.T, cfg map[string]any, cursor string) (seen map[string]*models.ExternalTask, next string) {
	t.Helper()
	cfg["repository"] = f.url + "/owner/repo"
	seen = map[string]*models.ExternalTask{}
	for range 20 {
		result, err := f.provider.Fetch(context.Background(), &models.IntegrationFetchRequest{
			Config:     cfg,
			Credential: " token ",
			Cursor:     cursor,
		})
		require.NoError(t, err)
		for _, task := range result.Tasks {
			server, id, _ := strings.Cut(task.ID, "#")
			require.Equal(t, strings.TrimPrefix(f.url, "https://"), server)
			seen[id] = task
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
	t.Run("requests", func(t *testing.T) {
		fake := newFakeGitea(t)
		cfg := map[string]any{
			"labels":   []string{"bug", "help wanted"},
			"assignee": "someone",
		}
		_, cursor := fake.sync(t, cfg, "")
		fake.sync(t, cfg, cursor)

		require.Len(t, fake.requests, 2)
		assert.Equal(t, "/api/v1/repos/owner/repo/issues", fake.requests[0].URL.Path)
		assert.Equal(t, "token token", fake.requests[0].Header.Get("Authorization"))
		expected := url.Values{
			"state":       {"open"},
			"type":        {"issues"},
			"page":        {"1"},
			"limit":       {"50"},
			"labels":      {"bug,help wanted"},
			"assigned_by": {"someone"},
		}
		assert.Equal(t, expected, fake.requests[0].URL.Query())
		expected.Set("state", "all")
		expected.Set("since", "2026-01-01T11:55:00Z")
		assert.Equal(t, expected, fake.requests[1].URL.Query())
	})
	t.Run("issues become tasks", func(t *testing.T) {
		fake := newFakeGitea(t)
		fake.add(3, testStart.Add(-time.Hour))
		fake.issues[0].Body = "Some **text**"
		fake.issues[1].PullRequest = &struct{}{}
		// What Gitea returns when it fails to load one.
		fake.issues[2] = &issue{Issue: issues.Issue{
			State:     "open",
			UpdatedAt: testStart,
		}}

		seen, _ := fake.sync(t, map[string]any{}, "")
		assert.Equal(t, map[string]*models.ExternalTask{
			"1001": {
				ID:          strings.TrimPrefix(fake.url, "https://") + "#1001",
				URL:         "https://gitea.example.com/owner/repo/issues/1",
				Title:       "Issue 1",
				Description: "[owner/repo#1](https://gitea.example.com/owner/repo/issues/1)\n\nSome **text**",
			},
		}, seen)

		seen, _ = fake.sync(t, map[string]any{"include_pull_requests": true}, "")
		assert.Len(t, seen, 2)
		assert.Contains(t, seen, "1002")
	})
	t.Run("labels", func(t *testing.T) {
		fake := newFakeGitea(t)
		fake.add(3, testStart.Add(-time.Hour))
		fake.issues[0].Labels = []*label{{Name: "Bug"}, {Name: "urgent"}}
		fake.issues[1].Labels = []*label{{Name: "Bug"}}

		seen, _ := fake.sync(t, map[string]any{"labels": []string{"bug", "urgent"}}, "")
		assert.Len(t, seen, 1)
		assert.Contains(t, seen, "1001")

		seen, _ = fake.sync(t, map[string]any{"labels": []string{"typo"}}, "")
		assert.Empty(t, seen, "Gitea ignores labels it doesn't know, which must not import everything")
	})
	t.Run("only changes after the import", func(t *testing.T) {
		fake := newFakeGitea(t)
		fake.add(3, testStart.Add(-time.Hour))
		seen, cursor := fake.sync(t, map[string]any{}, "")
		require.Len(t, seen, 3)

		fake.now = testStart.Add(30 * time.Minute)
		fake.close(fake.issues[0])
		fake.now = testStart.Add(time.Hour)
		seen, cursor = fake.sync(t, map[string]any{}, cursor)
		require.Len(t, seen, 1)
		assert.True(t, seen["1001"].Done)

		fake.now = testStart.Add(2 * time.Hour)
		seen, _ = fake.sync(t, map[string]any{}, cursor)
		assert.Empty(t, seen)
	})
	t.Run("changes during the import", func(t *testing.T) {
		fake := newFakeGitea(t)
		fake.add(230, testStart.Add(-time.Hour))
		// After every page, issues which were already fetched are closed and others are edited, which makes all older
		// ones move up. Not after the last page, because then there is nothing left to miss.
		fake.afterRequest = func() {
			if len(fake.requests) > 4 {
				return
			}
			fake.now = fake.now.Add(time.Minute)
			newest := len(fake.issues) - 1 - 3*len(fake.requests)
			fake.close(fake.issues[newest])
			fake.close(fake.issues[newest-1])
			fake.issues[len(fake.requests)].Title = "Edited"
			fake.issues[len(fake.requests)].UpdatedAt = fake.now
		}

		imported, cursor := fake.sync(t, map[string]any{}, "")
		changed, _ := fake.sync(t, map[string]any{}, cursor)

		for _, issue := range fake.issues {
			id := strconv.FormatInt(issue.ID, 10)
			latest := changed[id]
			if latest == nil {
				latest = imported[id]
			}
			require.NotNil(t, latest, "issue %d was missed", issue.Number)
			assert.Equal(t, issue.Title, latest.Title)
			assert.Equal(t, issue.State == "closed", latest.Done, "issue %d", issue.Number)
		}
	})
	t.Run("last page disappears during the import", func(t *testing.T) {
		fake := newFakeGitea(t)
		fake.add(51, testStart.Add(-time.Hour))
		fake.afterRequest = func() {
			fake.close(fake.issues[50])
		}

		seen, _ := fake.sync(t, map[string]any{}, "")

		assert.Len(t, seen, 51)
	})
	t.Run("closed before the settings changed", func(t *testing.T) {
		fake := newFakeGitea(t)
		fake.add(2, testStart.Add(-time.Hour))
		_, cursor := fake.sync(t, map[string]any{}, "")

		fake.now = testStart.Add(time.Hour)
		fake.close(fake.issues[0])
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

func fetchError(t *testing.T, provider *Provider, repository string) *models.IntegrationFetchError {
	t.Helper()
	_, err := provider.Fetch(context.Background(), &models.IntegrationFetchRequest{
		Config:     map[string]any{"repository": repository},
		Credential: "secret-token",
	})
	var fetchErr *models.IntegrationFetchError
	require.ErrorAs(t, err, &fetchErr)
	assert.NotContains(t, err.Error(), "secret-token")
	return fetchErr
}

func TestProvider_FetchErrors(t *testing.T) {
	for _, tt := range []struct {
		name   string
		status int
		body   string
		code   models.IntegrationSyncError
	}{
		{
			name:   "bad token",
			status: http.StatusUnauthorized,
			body:   `{"message":"invalid username, password or token"}`,
			code:   models.IntegrationErrorAuth,
		},
		{
			name:   "token without the scope",
			status: http.StatusForbidden,
			body:   `{"message":"token does not have at least one of required scope(s): [read:issue]"}`,
			code:   models.IntegrationErrorNotFound,
		},
		{
			name:   "unknown repository or assignee",
			status: http.StatusNotFound,
			body:   `{"message":"The target couldn't be found."}`,
			code:   models.IntegrationErrorNotFound,
		},
		{
			name:   "not Gitea",
			status: http.StatusOK,
			body:   `<html>Login</html>`,
			code:   models.IntegrationErrorUnavailable,
		},
	} {
		t.Run(tt.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.WriteHeader(tt.status)
				_, _ = w.Write([]byte(tt.body))
			}))
			defer server.Close()

			fetchErr := fetchError(t, &Provider{client: server.Client()}, server.URL+"/owner/repo")

			assert.Equal(t, tt.code, fetchErr.Code)
		})
	}

	t.Run("redirect to another host", func(t *testing.T) {
		reached := false
		other := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, _ *http.Request) {
			reached = true
		}))
		defer other.Close()
		server := httptest.NewServer(http.RedirectHandler(other.URL, http.StatusTemporaryRedirect))
		defer server.Close()

		fetchErr := fetchError(t, &Provider{client: server.Client()}, server.URL+"/owner/repo")

		assert.Equal(t, models.IntegrationErrorUnavailable, fetchErr.Code)
		assert.False(t, reached)
	})

	t.Run("private address", func(t *testing.T) {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			_, _ = w.Write([]byte(`[]`))
		}))
		defer server.Close()

		fetchErr := fetchError(t, NewProvider(), server.URL+"/owner/repo")
		assert.Equal(t, models.IntegrationErrorHostNotAllowed, fetchErr.Code)

		config.OutgoingRequestsAllowNonRoutableIPs.Set(true)
		defer config.OutgoingRequestsAllowNonRoutableIPs.Set(false)
		_, err := NewProvider().Fetch(context.Background(), &models.IntegrationFetchRequest{
			Config:     map[string]any{"repository": server.URL + "/owner/repo"},
			Credential: "token",
		})
		require.NoError(t, err)
	})
}

func TestProvider_ValidateConfig(t *testing.T) {
	provider := NewProvider()

	t.Run("normalizes", func(t *testing.T) {
		cfg := map[string]any{
			"repository":            " https://Gitea.example.com/owner/repo.git ",
			"labels":                []any{" bug ", "", "bug"},
			"assignee":              "@someone",
			"include_pull_requests": false,
		}
		require.NoError(t, provider.ValidateConfig(cfg, true))

		assert.Equal(t, map[string]any{
			"repository": "https://gitea.example.com/owner/repo",
			"labels":     []any{"bug"},
			"assignee":   "someone",
		}, cfg)
	})

	for value, expected := range map[string]string{
		"gitea.example.com/owner/repo":                           "https://gitea.example.com/owner/repo",
		"gitea.example.com:3000/owner/repo/":                     "https://gitea.example.com:3000/owner/repo",
		"http://gitea:3000/owner/repo":                           "http://gitea:3000/owner/repo",
		"https://gitea.example.com/owner/repo/issues?state=open": "https://gitea.example.com/owner/repo",
		"https://gitea.example.com/my.org/.profile/src/branch/x": "https://gitea.example.com/my.org/.profile",
		"https://token@gitea.example.com/owner/repo":             "https://gitea.example.com/owner/repo",
		"https://example.com/git/owner/repo/pulls/5":             "https://example.com/git/owner/repo",
		"https://gitea.example.com/owner/issues":                 "https://gitea.example.com/owner/issues",
	} {
		t.Run(value, func(t *testing.T) {
			cfg := map[string]any{"repository": value}
			require.NoError(t, provider.ValidateConfig(cfg, true))
			assert.Equal(t, expected, cfg["repository"])
		})
	}

	for name, cfg := range map[string]map[string]any{
		"no repository":      {},
		"no host":            {"repository": "owner/repo"},
		"only an owner":      {"repository": "https://gitea.example.com/owner/"},
		"other scheme":       {"repository": "ssh://git@gitea.example.com/owner/repo"},
		"path traversal":     {"repository": "https://gitea.example.com/owner/.."},
		"path traversal url": {"repository": "https://gitea.example.com/owner/%2E%2E%2F/x"},
		"long server":        {"repository": "https://" + strings.Repeat("a.", 100) + "example.com/owner/repo"},
		"encoded query":      {"repository": "https://gitea.example.com/owner/repo%3Fx=1"},
		"unknown setting": {
			"repository": "https://gitea.example.com/owner/repo",
			"token":      "secret",
		},
		"label with a comma": {
			"repository": "https://gitea.example.com/owner/repo",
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
		cfg := map[string]any{"repository": "https://gitea.example.com/owner/repo"}
		require.ErrorAs(t, provider.ValidateConfig(cfg, false), &validationErr)
		assert.Equal(t, []string{"credential"}, validationErr.InvalidFields)
	})
}
