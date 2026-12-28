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
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"code.vikunja.io/api/pkg/models"
	"code.vikunja.io/api/pkg/modules/integrations/issues"
)

const (
	// Less than the most Gitea returns by default. A server with a lower limit would make us skip issues, because the
	// number of pages is calculated from this.
	issuesPerPage = 30
	// Enough for a list to choose from.
	maxRepositoryPages = 20
)

// NormalizeServer returns the url Gitea runs at
func (*Provider) NormalizeServer(server string) (string, error) {
	normalized, err := parseServer(server)
	if err != nil {
		return "", models.InvalidFieldErrorWithMessage([]string{"server"}, err.Error())
	}
	return normalized, nil
}

// ServerOf returns the url of the server the repository is on
func (*Provider) ServerOf(config map[string]any) (string, error) {
	_, repo, err := parseSettings(config)
	if err != nil {
		return "", err
	}
	return repo.server, nil
}

func (p *Provider) get(ctx context.Context, access *models.IntegrationAccess, target string, query url.Values, maxSize int64, result any) (http.Header, error) {
	client, req, err := p.newRequest(ctx, target+"?"+query.Encode(), access.Credential)
	if err != nil {
		return nil, err
	}
	header, err := issues.Fetch(client, req, maxSize, result)
	return header, explainBlockedHost(err)
}

// ListRepositories returns the repositories with issues. Tokens which can only read issues can't list repositories.
func (p *Provider) ListRepositories(ctx context.Context, access *models.IntegrationAccess) ([]string, error) {
	names := []string{}
	for page := 1; page <= maxRepositoryPages; page++ {
		repositories := []struct {
			FullName  string `json:"full_name"`
			HasIssues bool   `json:"has_issues"`
			Archived  bool   `json:"archived"`
		}{}
		header, err := p.get(ctx, access, apiURL(access.Server)+"/user/repos", url.Values{
			"limit": {strconv.Itoa(pageSize)},
			"page":  {strconv.Itoa(page)},
		}, issues.MaxPageSize, &repositories)
		var fetchErr *models.IntegrationFetchError
		if errors.As(err, &fetchErr) && fetchErr.Code == models.IntegrationErrorNotFound {
			return names, nil
		}
		if err != nil {
			return nil, err
		}
		for _, r := range repositories {
			if r.HasIssues && !r.Archived {
				names = append(names, access.Server+"/"+r.FullName)
			}
		}
		if !strings.Contains(header.Get("Link"), `rel="next"`) {
			break
		}
	}
	return names, nil
}

// ListIssues returns a page of the open issues of one or all repositories. All means everything the user can see, which
// includes the public repositories of everyone else on the server.
func (p *Provider) ListIssues(ctx context.Context, access *models.IntegrationAccess, filter *models.IntegrationIssueFilter) (*models.IntegrationIssuePage, error) {
	target := apiURL(access.Server) + "/repos/issues/search"
	if filter.Repository != "" {
		repo, err := parseRepository(filter.Repository)
		if err != nil {
			return nil, err
		}
		target = repo.apiURL() + "/issues"
	}
	query := url.Values{
		"state": {"open"},
		"type":  {"issues"},
		"limit": {strconv.Itoa(issuesPerPage)},
		"page":  {strconv.Itoa(filter.Page)},
	}
	if filter.Search != "" {
		query.Set("q", filter.Search)
	}
	if filter.Owner != "" {
		query.Set("owner", filter.Owner)
	}

	found := []struct {
		issue
		Repository struct {
			FullName string `json:"full_name"`
		} `json:"repository"`
	}{}
	header, err := p.get(ctx, access, target, query, issues.MaxPageSize, &found)
	if err != nil {
		return nil, err
	}

	result := &models.IntegrationIssuePage{
		Issues:  []*models.IntegrationIssue{},
		Total:   issues.Total(header),
		PerPage: issuesPerPage,
	}
	for _, item := range found {
		// Gitea returns an empty issue when it fails to load one.
		if item.ID == 0 {
			continue
		}
		listed := item.Listed(access.Server + "/" + item.Repository.FullName)
		listed.ID = externalID(access.Server, listed.ID)
		result.Issues = append(result.Issues, listed)
	}
	return result, nil
}

// FetchIssue returns a single issue
func (p *Provider) FetchIssue(ctx context.Context, access *models.IntegrationAccess, name string, number int64) (*models.ExternalTask, time.Time, error) {
	repo, err := parseRepository(name)
	if err != nil {
		return nil, time.Time{}, err
	}
	found := &issue{}
	header, err := p.get(ctx, access, repo.apiURL()+"/issues/"+strconv.FormatInt(number, 10), nil, issues.MaxIssueSize, found)
	if err != nil {
		return nil, time.Time{}, err
	}
	if found.PullRequest != nil {
		return nil, time.Time{}, &models.IntegrationFetchError{
			Code: models.IntegrationErrorNotFound,
			Err:  fmt.Errorf("%s#%d is a pull request", name, number),
		}
	}
	fetchedAt, err := issues.FetchedAt(header)
	return found.externalTask(repo), fetchedAt, err
}

// CursorSince returns a cursor which skips the import of all open issues
func (*Provider) CursorSince(config map[string]any, fetchedAt time.Time) (string, error) {
	parsed, _, err := parseSettings(config)
	if err != nil {
		return "", err
	}
	encoded, err := json.Marshal(cursor{
		Settings: *parsed,
		Since:    fetchedAt.Add(-overlap),
	})
	return string(encoded), err
}
