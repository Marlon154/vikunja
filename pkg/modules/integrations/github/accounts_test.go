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
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"code.vikunja.io/api/pkg/config"
	"code.vikunja.io/api/pkg/models"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const garden = `{"name":"garden","has_issues":true,"owner":{"login":"me","type":"User"}}`

// accountProvider answers requests to GitHub from a map of paths, and returns the requests.
func accountProvider(answers map[string]string) (provider *Provider, requests func() []*http.Request) {
	received := []*http.Request{}
	provider = &Provider{
		client: &http.Client{
			Transport: roundTripper(func(req *http.Request) (*http.Response, error) {
				received = append(received, req)
				status := http.StatusOK
				body, found := answers[req.URL.Path]
				if !found {
					status = http.StatusNotFound
					body = `{"message":"Not Found"}`
				}
				header := http.Header{"Date": {testStart.Format(http.TimeFormat)}}
				if req.URL.Path == "/user/repos" && req.URL.Query().Get("page") == "1" && answers["more"] != "" {
					header.Set("Link", `<https://api.github.com/user/repos?page=2>; rel="next"`)
				}
				return &http.Response{
					StatusCode: status,
					Header:     header,
					Body:       io.NopCloser(strings.NewReader(body)),
					Request:    req,
				}, nil
			}),
		},
	}
	return provider, func() []*http.Request { return received }
}

func publicAccess() *models.IntegrationAccess {
	return &models.IntegrationAccess{
		Server:     publicHost,
		Credential: "token",
	}
}

func TestProvider_NormalizeServer(t *testing.T) {
	allowHosts(t, "GitHub.example.com")
	provider := NewProvider()

	for server, expected := range map[string]string{
		"":                               "github.com",
		"https://GitHub.com/":            "github.com",
		"github.example.com":             "github.example.com",
		"https://github.example.com/foo": "github.example.com",
	} {
		normalized, err := provider.NormalizeServer(" " + server + " ")
		require.NoError(t, err, server)
		assert.Equal(t, expected, normalized)
	}
	for _, server := range []string{
		"evil.example.com",
		"https://",
		"https://github.com:444",
	} {
		_, err := provider.NormalizeServer(server)
		require.Error(t, err, server)
	}
}

func TestProvider_ServerOf(t *testing.T) {
	allowHosts(t, "github.example.com")
	provider := NewProvider()

	for name, expected := range map[string]string{
		"me/garden":                            "github.com",
		"https://github.com/me/garden":         "github.com",
		"https://github.example.com/me/garden": "github.example.com",
	} {
		server, err := provider.ServerOf(map[string]any{"repository": name})
		require.NoError(t, err)
		assert.Equal(t, expected, server)
	}
}

func TestProvider_ListRepositories(t *testing.T) {
	t.Run("all pages", func(t *testing.T) {
		provider, requests := accountProvider(map[string]string{
			"/user/repos": `[` + garden + `,
				{"name":"wiki","has_issues":false,"owner":{"login":"me"}},
				{"name":"old","has_issues":true,"archived":true,"owner":{"login":"me"}}]`,
			"more": "yes",
		})

		repositories, err := provider.ListRepositories(context.Background(), publicAccess())

		require.NoError(t, err)
		// The fake has the same repositories on both pages.
		assert.Equal(t, []string{"me/garden", "me/garden"}, repositories)
		require.Len(t, requests(), 2)
		assert.Equal(t, "api.github.com", requests()[0].URL.Host)
		assert.Equal(t, "Bearer token", requests()[0].Header.Get("Authorization"))
		assert.Equal(t, "2", requests()[1].URL.Query().Get("page"))
	})
	t.Run("enterprise", func(t *testing.T) {
		allowHosts(t, "github.example.com")
		provider, requests := accountProvider(map[string]string{"/api/v3/user/repos": `[` + garden + `]`})
		access := publicAccess()
		access.Server = "github.example.com"

		repositories, err := provider.ListRepositories(context.Background(), access)

		require.NoError(t, err)
		assert.Equal(t, []string{"https://github.example.com/me/garden"}, repositories)
		assert.Equal(t, "github.example.com", requests()[0].URL.Host)

		config.IntegrationsGithubEnterpriseHosts.Set([]string{})
		_, err = provider.ListRepositories(context.Background(), access)
		var fetchErr *models.IntegrationFetchError
		require.ErrorAs(t, err, &fetchErr)
		assert.Equal(t, models.IntegrationErrorConfig, fetchErr.Code)
		assert.Len(t, requests(), 1, "the host is not allowed anymore")
	})
}

func TestProvider_ListIssues(t *testing.T) {
	const found = `{"total_count":2300,"items":[{
		"id":7,
		"number":3,
		"title":"Water the plants",
		"html_url":"https://github.com/me/garden/issues/3",
		"repository_url":"https://api.github.com/repos/me/garden",
		"updated_at":"2026-01-01T10:00:00Z"
	}]}`
	list := func(t *testing.T, repositories string, filter *models.IntegrationIssueFilter) (*models.IntegrationIssuePage, []*http.Request) {
		t.Helper()
		provider, requests := accountProvider(map[string]string{
			"/user/repos":    `[` + repositories + `]`,
			"/search/issues": found,
		})
		if filter.Page == 0 {
			filter.Page = 1
		}
		page, err := provider.ListIssues(context.Background(), publicAccess(), filter)
		require.NoError(t, err)
		return page, requests()
	}

	t.Run("result", func(t *testing.T) {
		page, requests := list(t, garden, &models.IntegrationIssueFilter{Page: 2})

		assert.Equal(t, &models.IntegrationIssuePage{
			Issues: []*models.IntegrationIssue{
				{
					ID:         "7",
					Repository: "me/garden",
					Number:     3,
					Title:      "Water the plants",
					URL:        "https://github.com/me/garden/issues/3",
					Updated:    time.Date(2026, 1, 1, 10, 0, 0, 0, time.UTC),
				},
			},
			Total:   1000,
			PerPage: issuesPerPage,
		}, page)
		require.Len(t, requests, 2)
		assert.Equal(t, "2", requests[1].URL.Query().Get("page"))
	})

	const team = `{"name":"app","has_issues":true,"owner":{"login":"team","type":"Organization"}}`
	const prefix = "is:issue is:open archived:false "
	for name, tt := range map[string]struct {
		repositories string
		filter       models.IntegrationIssueFilter
		query        string
	}{
		"one owner": {
			repositories: garden + `,` + garden,
			query:        "user:me",
		},
		"several owners": {
			repositories: garden + `,` + team,
			query:        "(user:me OR org:team)",
		},
		"repository": {
			filter: models.IntegrationIssueFilter{
				Repository: "me/garden",
				Search:     `water repo:other/secret OR "x\`,
			},
			query: `repo:me/garden "water" "repo:other/secret" "OR" "x"`,
		},
		"owner": {
			filter: models.IntegrationIssueFilter{Owner: "team"},
			query:  "user:team",
		},
	} {
		t.Run(name, func(t *testing.T) {
			_, requests := list(t, tt.repositories, &tt.filter)

			search := requests[len(requests)-1]
			assert.Equal(t, "/search/issues", search.URL.Path)
			assert.Equal(t, prefix+tt.query, search.URL.Query().Get("q"))
		})
	}

	t.Run("without any repository", func(t *testing.T) {
		page, requests := list(t, "", &models.IntegrationIssueFilter{})

		assert.Empty(t, page.Issues)
		assert.Len(t, requests, 1, "an unlimited search would find issues of strangers")
	})
	t.Run("after the last page GitHub allows", func(t *testing.T) {
		page, requests := list(t, garden, &models.IntegrationIssueFilter{Page: 21})

		assert.Empty(t, page.Issues)
		assert.Len(t, requests, 1)
	})
	t.Run("invalid owner", func(t *testing.T) {
		provider, requests := accountProvider(nil)

		_, err := provider.ListIssues(context.Background(), publicAccess(), &models.IntegrationIssueFilter{Owner: "a OR repo:b/c"})

		require.Error(t, err)
		assert.Empty(t, requests())
	})
}

func TestProvider_FetchIssue(t *testing.T) {
	provider, _ := accountProvider(map[string]string{
		"/repos/me/garden/issues/3": `{"id":7,"number":3,"title":"Water the plants","state":"open"}`,
		"/repos/me/garden/issues/4": `{"id":8,"number":4,"title":"A change","state":"open","pull_request":{}}`,
	})

	task, fetchedAt, err := provider.FetchIssue(context.Background(), publicAccess(), "me/garden", 3)
	require.NoError(t, err)
	assert.Equal(t, "7", task.ID)
	assert.Equal(t, "Water the plants", task.Title)
	assert.Contains(t, task.Description, "me/garden#3")
	assert.Equal(t, testStart, fetchedAt.UTC())

	for _, number := range []int64{4, 5} {
		_, _, err = provider.FetchIssue(context.Background(), publicAccess(), "me/garden", number)
		var fetchErr *models.IntegrationFetchError
		require.ErrorAs(t, err, &fetchErr)
		assert.Equal(t, models.IntegrationErrorNotFound, fetchErr.Code)
	}
}

func TestProvider_CursorSince(t *testing.T) {
	fake := newFakeGitHub(t)
	fake.add(2, testStart.Add(-time.Hour))
	cfg := map[string]any{"repository": "https://" + fake.host + "/owner/repo"}
	encoded, err := fake.provider.CursorSince(cfg, testStart)
	require.NoError(t, err)
	require.True(t, json.Valid([]byte(encoded)))

	fake.now = testStart.Add(time.Hour)
	fake.issues[1].Title = "Changed"
	fake.issues[1].UpdatedAt = testStart.Add(time.Minute)
	seen, _ := fake.sync(t, cfg, encoded)

	require.Len(t, seen, 1, "the first one did not change since")
	assert.Equal(t, "Changed", seen["1002"].Title)
}
