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
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"code.vikunja.io/api/pkg/models"
	"code.vikunja.io/api/pkg/modules/integrations/issues"
)

const (
	issuesPerPage = 50
	// GitHub answers with an error for everything after that.
	maxSearchResults = 1000
	// A search can't have more than five operators.
	maxSearchOwners = 6
	// Only the last changed ones of someone with even more repositories.
	maxRepositoryPages = 10
)

// NormalizeServer returns the host. Requests are sent to it, so it is checked against the allowed ones.
func (*Provider) NormalizeServer(server string) (string, error) {
	server = strings.TrimSpace(server)
	if server == "" {
		return publicHost, nil
	}
	if !strings.Contains(server, "://") {
		server = "https://" + server
	}
	parsed, err := url.Parse(server)
	if err != nil {
		return "", models.InvalidFieldErrorWithMessage([]string{"server"}, "The server is invalid.")
	}
	host := strings.ToLower(parsed.Host)
	if err := checkHost(host); err != nil {
		return "", models.InvalidFieldErrorWithMessage([]string{"server"}, err.Error())
	}
	return host, nil
}

// ServerOf returns the host of the repository
func (*Provider) ServerOf(config map[string]any) (string, error) {
	_, repo, err := parseSettings(config)
	if err != nil {
		return "", err
	}
	return repo.host, nil
}

type accountRepository struct {
	Name  string `json:"name"`
	Owner struct {
		Login string `json:"login"`
		Type  string `json:"type"`
	} `json:"owner"`
	HasIssues bool `json:"has_issues"`
	Archived  bool `json:"archived"`
}

func (p *Provider) get(ctx context.Context, access *models.IntegrationAccess, path string, query url.Values, maxSize int64, target any) (http.Header, error) {
	if err := checkHost(access.Server); err != nil {
		// Happens when an admin removes an allowed host.
		return nil, &models.IntegrationFetchError{
			Code: models.IntegrationErrorConfig,
			Err:  err,
		}
	}
	req, err := newRequest(ctx, apiURL(access.Server)+path+"?"+query.Encode(), access.Credential)
	if err != nil {
		return nil, err
	}
	return issues.Fetch(p.client, req, maxSize, target)
}

func (p *Provider) fetchRepositories(ctx context.Context, access *models.IntegrationAccess, page int) (repositories []*accountRepository, hasMore bool, err error) {
	found := []*accountRepository{}
	header, err := p.get(ctx, access, "/user/repos", url.Values{
		"sort":     {"pushed"},
		"per_page": {strconv.Itoa(pageSize)},
		"page":     {strconv.Itoa(page)},
	}, issues.MaxPageSize, &found)
	if err != nil {
		return nil, false, err
	}
	repositories = slices.DeleteFunc(found, func(r *accountRepository) bool {
		return !r.HasIssues || r.Archived
	})
	return repositories, strings.Contains(header.Get("Link"), `rel="next"`), nil
}

// ListRepositories returns the repositories with issues, the last changed ones first
func (p *Provider) ListRepositories(ctx context.Context, access *models.IntegrationAccess) ([]string, error) {
	names := []string{}
	for page := 1; page <= maxRepositoryPages; page++ {
		repositories, hasMore, err := p.fetchRepositories(ctx, access, page)
		if err != nil {
			return nil, err
		}
		for _, r := range repositories {
			repo := &repository{
				host:  access.Server,
				owner: r.Owner.Login,
				name:  r.Name,
			}
			names = append(names, repo.String())
		}
		if !hasMore {
			break
		}
	}
	return names, nil
}

// ListIssues uses the search, because GitHub's list of all issues has no text search and is mixed with pull requests.
func (p *Provider) ListIssues(ctx context.Context, access *models.IntegrationAccess, filter *models.IntegrationIssueFilter) (*models.IntegrationIssuePage, error) {
	result := &models.IntegrationIssuePage{
		Issues:  []*models.IntegrationIssue{},
		PerPage: issuesPerPage,
	}
	scope, err := p.searchScope(ctx, access, filter)
	if err != nil {
		return nil, err
	}
	if scope == "" || filter.Page > maxSearchResults/issuesPerPage {
		return result, nil
	}

	found := struct {
		TotalCount int64 `json:"total_count"`
		Items      []struct {
			issues.Issue
			RepositoryURL string `json:"repository_url"`
		} `json:"items"`
	}{}
	_, err = p.get(ctx, access, "/search/issues", url.Values{
		"q":               {strings.TrimSpace("is:issue is:open archived:false " + scope + " " + quoteSearch(filter.Search))},
		"advanced_search": {"true"},
		"sort":            {"updated"},
		"order":           {"desc"},
		"per_page":        {strconv.Itoa(issuesPerPage)},
		"page":            {strconv.Itoa(filter.Page)},
	}, issues.MaxPageSize, &found)
	if err != nil {
		return nil, err
	}

	result.Total = min(found.TotalCount, maxSearchResults)
	for _, item := range found.Items {
		segments := strings.Split(item.RepositoryURL, "/")
		if len(segments) < 2 {
			continue
		}
		repo := &repository{
			host:  access.Server,
			owner: segments[len(segments)-2],
			name:  segments[len(segments)-1],
		}
		result.Issues = append(result.Issues, item.Listed(repo.String()))
	}
	return result, nil
}

// searchScope limits a search to one repository, one owner, or everyone whose repositories the token has access to.
// Without it, the search would return the issues of all public repositories.
func (p *Provider) searchScope(ctx context.Context, access *models.IntegrationAccess, filter *models.IntegrationIssueFilter) (string, error) {
	if filter.Repository != "" {
		repo, err := parseRepository(filter.Repository)
		if err != nil {
			return "", err
		}
		return "repo:" + repo.owner + "/" + repo.name, nil
	}
	if filter.Owner != "" {
		if !ownerPattern.MatchString(filter.Owner) {
			return "", models.InvalidFieldErrorWithMessage([]string{"owner"}, "The owner is invalid.")
		}
		return "user:" + filter.Owner, nil
	}

	repositories, _, err := p.fetchRepositories(ctx, access, 1)
	if err != nil {
		return "", err
	}
	owners := []string{}
	for _, r := range repositories {
		qualifier := "user:"
		if r.Owner.Type == "Organization" {
			qualifier = "org:"
		}
		owner := qualifier + r.Owner.Login
		if !slices.Contains(owners, owner) {
			owners = append(owners, owner)
		}
	}
	owners = owners[:min(len(owners), maxSearchOwners)]
	if len(owners) < 2 {
		return strings.Join(owners, ""), nil
	}
	return "(" + strings.Join(owners, " OR ") + ")", nil
}

// quoteSearch makes GitHub search for the words, whatever they mean in its search syntax.
func quoteSearch(search string) string {
	words := strings.Fields(strings.NewReplacer(`"`, " ", `\`, " ").Replace(search))
	for i, word := range words {
		words[i] = `"` + word + `"`
	}
	return strings.Join(words, " ")
}

// FetchIssue returns a single issue
func (p *Provider) FetchIssue(ctx context.Context, access *models.IntegrationAccess, name string, number int64) (*models.ExternalTask, time.Time, error) {
	repo, err := parseRepository(name)
	if err != nil {
		return nil, time.Time{}, err
	}
	issue := &issues.Issue{}
	header, err := p.get(ctx, access, "/repos/"+repo.owner+"/"+repo.name+"/issues/"+strconv.FormatInt(number, 10), nil, issues.MaxIssueSize, issue)
	if err != nil {
		return nil, time.Time{}, err
	}
	if issue.PullRequest != nil {
		return nil, time.Time{}, &models.IntegrationFetchError{
			Code: models.IntegrationErrorNotFound,
			Err:  fmt.Errorf("%s#%d is a pull request", name, number),
		}
	}
	fetchedAt, err := issues.FetchedAt(header)
	return issue.Task(repo.owner + "/" + repo.name), fetchedAt, err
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
