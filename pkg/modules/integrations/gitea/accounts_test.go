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
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"code.vikunja.io/api/pkg/models"
	"code.vikunja.io/api/pkg/modules/integrations/issues"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// accountServer answers from a map of paths. Without an answer it refuses the token like Gitea does.
func accountServer(t *testing.T, answers map[string]string) (provider *Provider, access *models.IntegrationAccess, requests func() []*http.Request) {
	t.Helper()
	received := []*http.Request{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		received = append(received, r)
		w.Header().Set("Date", testStart.Format(http.TimeFormat))
		w.Header().Set("X-Total-Count", "31")
		if r.URL.Query().Get("page") == "1" {
			w.Header().Set("Link", `<https://example.com?page=2>; rel="next"`)
		}
		body, found := answers[r.URL.Path]
		if !found {
			w.WriteHeader(http.StatusForbidden)
			body = `{"message":"token does not have at least one of required scope(s), required=[read:user], token scope=read:issue"}`
		}
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(server.Close)
	access = &models.IntegrationAccess{
		Server:     server.URL,
		Credential: "secret-token",
	}
	return &Provider{client: server.Client()}, access, func() []*http.Request { return received }
}

func TestProvider_NormalizeServer(t *testing.T) {
	provider := NewProvider()

	for server, expected := range map[string]string{
		"gitea.example.com":           "https://gitea.example.com",
		"https://Gitea.example.com/":  "https://gitea.example.com",
		"http://gitea:3000":           "http://gitea:3000",
		"https://example.com/git/":    "https://example.com/git",
		"https://me:secret@gitea.com": "https://gitea.com",
	} {
		normalized, err := provider.NormalizeServer(" " + server + " ")
		require.NoError(t, err, server)
		assert.Equal(t, expected, normalized)
	}
	for _, server := range []string{
		"",
		"ftp://gitea.example.com",
		"https://example.com/../git",
		"https://gitea.example.com/" + strings.Repeat("a", maxServerLength),
	} {
		_, err := provider.NormalizeServer(server)
		require.Error(t, err, server)
	}
}

func TestProvider_ServerOf(t *testing.T) {
	provider := NewProvider()

	for name, expected := range map[string]string{
		"https://gitea.example.com/me/garden":   "https://gitea.example.com",
		"https://example.com/git/me/garden":     "https://example.com/git",
		"http://gitea:3000/me/garden/issues/12": "http://gitea:3000",
	} {
		server, err := provider.ServerOf(map[string]any{"repository": name})
		require.NoError(t, err)
		assert.Equal(t, expected, server)
	}
}

func TestProvider_ListRepositories(t *testing.T) {
	t.Run("all pages", func(t *testing.T) {
		provider, access, requests := accountServer(t, map[string]string{
			"/api/v1/user/repos": `[
				{"full_name":"me/garden","has_issues":true},
				{"full_name":"me/wiki","has_issues":false},
				{"full_name":"me/old","has_issues":true,"archived":true}
			]`,
		})

		repositories, err := provider.ListRepositories(context.Background(), access)

		require.NoError(t, err)
		// The fake has the same repositories on both pages.
		assert.Equal(t, []string{access.Server + "/me/garden", access.Server + "/me/garden"}, repositories)
		assert.Len(t, requests(), 2)
		assert.Equal(t, "token secret-token", requests()[0].Header.Get("Authorization"))
	})
	t.Run("token which can only read issues", func(t *testing.T) {
		provider, access, _ := accountServer(t, nil)

		repositories, err := provider.ListRepositories(context.Background(), access)

		require.NoError(t, err)
		assert.NotNil(t, repositories)
		assert.Empty(t, repositories)
	})
	t.Run("private address", func(t *testing.T) {
		_, access, requests := accountServer(t, nil)

		_, err := NewProvider().ListRepositories(context.Background(), access)

		var fetchErr *models.IntegrationFetchError
		require.ErrorAs(t, err, &fetchErr)
		assert.Equal(t, models.IntegrationErrorHostNotAllowed, fetchErr.Code)
		assert.Empty(t, requests())
	})
}

func TestProvider_ListIssues(t *testing.T) {
	const found = `[
		{"id":0},
		{
			"id":7,
			"number":3,
			"title":"Water the plants",
			"html_url":"https://gitea.example.com/me/garden/issues/3",
			"updated_at":"2026-01-01T10:00:00Z",
			"repository":{"full_name":"me/garden"}
		}
	]`

	t.Run("all repositories", func(t *testing.T) {
		provider, access, requests := accountServer(t, map[string]string{"/api/v1/repos/issues/search": found})

		page, err := provider.ListIssues(context.Background(), access, &models.IntegrationIssueFilter{
			Owner:  "me",
			Search: "water & plants",
			Page:   2,
		})

		require.NoError(t, err)
		assert.Equal(t, &models.IntegrationIssuePage{
			Issues: []*models.IntegrationIssue{
				{
					ID:         strings.TrimPrefix(access.Server, "http://") + "#7",
					Repository: access.Server + "/me/garden",
					Number:     3,
					Title:      "Water the plants",
					URL:        "https://gitea.example.com/me/garden/issues/3",
					Updated:    time.Date(2026, 1, 1, 10, 0, 0, 0, time.UTC),
				},
			},
			Total:   31,
			PerPage: issuesPerPage,
		}, page)
		query := requests()[0].URL.Query()
		assert.Equal(t, "open", query.Get("state"))
		assert.Equal(t, "issues", query.Get("type"))
		assert.Equal(t, "water & plants", query.Get("q"))
		assert.Equal(t, "me", query.Get("owner"))
		assert.Equal(t, "2", query.Get("page"))
	})
	t.Run("one repository", func(t *testing.T) {
		provider, access, requests := accountServer(t, map[string]string{"/api/v1/repos/me/garden/issues": found})

		page, err := provider.ListIssues(context.Background(), access, &models.IntegrationIssueFilter{
			Repository: access.Server + "/me/garden",
			Page:       1,
		})

		require.NoError(t, err)
		assert.Len(t, page.Issues, 1)
		assert.False(t, requests()[0].URL.Query().Has("q"))
	})
	t.Run("token without access to issues", func(t *testing.T) {
		provider, access, _ := accountServer(t, nil)

		_, err := provider.ListIssues(context.Background(), access, &models.IntegrationIssueFilter{Page: 1})

		var fetchErr *models.IntegrationFetchError
		require.ErrorAs(t, err, &fetchErr)
		assert.Equal(t, models.IntegrationErrorNotFound, fetchErr.Code)
		assert.NotContains(t, err.Error(), "secret-token")
	})
}

func TestProvider_FetchIssue(t *testing.T) {
	provider, access, _ := accountServer(t, map[string]string{
		"/api/v1/repos/me/garden/issues/3": `{"id":7,"number":3,"title":"Water the plants","state":"open","pull_request":null}`,
		"/api/v1/repos/me/garden/issues/4": `{"id":8,"number":4,"title":"A change","state":"open","pull_request":{}}`,
	})
	repository := access.Server + "/me/garden"

	task, fetchedAt, err := provider.FetchIssue(context.Background(), access, repository, 3)
	require.NoError(t, err)
	assert.Equal(t, strings.TrimPrefix(access.Server, "http://")+"#7", task.ID)
	assert.Equal(t, "Water the plants", task.Title)
	assert.Contains(t, task.Description, "me/garden#3")
	assert.Equal(t, testStart, fetchedAt.UTC())

	for _, number := range []int64{4, 5} {
		_, _, err = provider.FetchIssue(context.Background(), access, repository, number)
		var fetchErr *models.IntegrationFetchError
		require.ErrorAs(t, err, &fetchErr)
		assert.Equal(t, models.IntegrationErrorNotFound, fetchErr.Code)
	}
}

func TestProvider_HugeResponses(t *testing.T) {
	huge := strings.Repeat("a", issues.MaxIssueSize)
	provider, access, _ := accountServer(t, map[string]string{
		"/api/v1/repos/me/garden/issues/3": `{"id":7,"number":3,"title":"` + huge + `","state":"open"}`,
	})

	_, _, err := provider.FetchIssue(context.Background(), access, access.Server+"/me/garden", 3)
	var fetchErr *models.IntegrationFetchError
	require.ErrorAs(t, err, &fetchErr)
	assert.Equal(t, models.IntegrationErrorUnavailable, fetchErr.Code)

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
		_, _ = w.Write([]byte(`{"message":"` + huge + `"}`))
	}))
	t.Cleanup(server.Close)
	access.Server = server.URL
	_, err = provider.ListIssues(context.Background(), access, &models.IntegrationIssueFilter{Page: 1})
	require.Error(t, err)
	assert.Less(t, len(err.Error()), 200, "it is written to the log")
}

func TestProvider_CursorSince(t *testing.T) {
	fake := newFakeGitea(t)
	fake.add(2, testStart.Add(-time.Hour))
	cfg := map[string]any{"repository": fake.url + "/owner/repo"}
	encoded, err := fake.provider.CursorSince(cfg, testStart)
	require.NoError(t, err)

	fake.now = testStart.Add(time.Hour)
	fake.issues[1].Title = "Changed"
	fake.issues[1].UpdatedAt = testStart.Add(time.Minute)
	seen, _ := fake.sync(t, cfg, encoded)

	require.Len(t, seen, 1, "the first one did not change since")
	assert.Equal(t, "Changed", seen["1002"].Title)
}
