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

// Package gitea imports issues from Gitea into projects. Its fork Forgejo has the same API.
package gitea

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"time"

	"code.vikunja.io/api/pkg/models"
	"code.vikunja.io/api/pkg/modules/integrations/issues"
	"code.vikunja.io/api/pkg/modules/migration"
	"code.vikunja.io/api/pkg/utils"

	"code.dny.dev/ssrf"
)

const (
	// The most Gitea returns by default.
	pageSize = 50
	// The time can come from a proxy in front of Gitea whose clock differs, so every sync also looks at what changed
	// shortly before the last one. Items which come back unchanged are ignored by the sync.
	overlap = 5 * time.Minute
)

// Provider fetches issues through Gitea's REST API.
type Provider struct {
	client *http.Client
}

// NewProvider creates the provider. Users choose the server, so requests need the SSRF guard.
func NewProvider() *Provider {
	return &Provider{
		client: utils.NewSSRFSafeHTTPClient(),
	}
}

type issue struct {
	issues.Issue
	Labels []*label `json:"labels"`
}

type label struct {
	Name string `json:"name"`
}

func (i *issue) hasLabels(names []string) bool {
	for _, name := range names {
		if !slices.ContainsFunc(i.Labels, func(l *label) bool {
			return strings.EqualFold(l.Name, name)
		}) {
			return false
		}
	}
	return true
}

func (i *issue) externalTask(repo *repository) *models.ExternalTask {
	task := i.Task(repo.owner + "/" + repo.name)
	task.ID = externalID(repo.server, task.ID)
	return task
}

// Issue ids are only unique per server. Without it, changing the server would overwrite the tasks of the old one.
func externalID(server string, id string) string {
	_, host, _ := strings.Cut(server, "://")
	return host + "#" + id
}

// cursor walks through the issues by page number, because Gitea always returns the newest ones first and can't sort
// them by the time they were changed.
type cursor struct {
	// Settings the cursor belongs to. New settings start a new import.
	Settings issues.Settings `json:"settings"`
	// Since is empty during an import, which only looks at open issues.
	Since time.Time `json:"since,omitzero"`
	// NextSince is where the next sync starts. It is set while going through the pages, and is the time of the first
	// one, to catch everything that changes in the meantime.
	NextSince time.Time `json:"next_since,omitzero"`
	Page      int       `json:"page,omitzero"`
	// Total is how many issues matched when the last page was fetched.
	Total int64 `json:"total,omitzero"`
}

// next returns the cursor for the following page. Without one, it is the cursor for the next sync.
func (c cursor) next(page *issues.Page[issue]) cursor {
	current := max(c.Page, 1)
	missing := c.Total - page.Total
	c.Total = page.Total

	switch {
	case current > 1 && missing > 0:
		// Issues which don't match anymore, like closed ones during an import, make all older ones move up, past the
		// page we just fetched. A page has at least one issue, so one page back for each is always enough.
		c.Page = int(max(int64(current)-missing, 1))
	case page.HasMore:
		c.Page = current + 1
	default:
		return cursor{
			Settings: c.Settings,
			Since:    c.NextSince,
		}
	}
	return c
}

// Name returns the name of the provider
func (*Provider) Name() string {
	return "gitea"
}

// ValidateConfig checks and normalizes the settings
func (*Provider) ValidateConfig(raw map[string]any, hasCredential bool) error {
	parsed, _, err := parseSettings(raw)
	if err != nil {
		return err
	}
	if !hasCredential {
		return models.InvalidFieldErrorWithMessage([]string{"credential"}, "An access token is required.")
	}
	return models.ReplaceIntegrationConfig(raw, parsed)
}

// Fetch returns the next page of changed issues
func (p *Provider) Fetch(ctx context.Context, req *models.IntegrationFetchRequest) (*models.IntegrationFetchResult, error) {
	parsed, repo, err := parseSettings(req.Config)
	if err != nil {
		return nil, &models.IntegrationFetchError{
			Code: models.IntegrationErrorConfig,
			Err:  err,
		}
	}

	current := cursor{}
	if req.Cursor != "" {
		if err := json.Unmarshal([]byte(req.Cursor), &current); err != nil {
			return nil, fmt.Errorf("could not read the cursor: %w", err)
		}
	}
	// Issues imported with the old settings could have been closed since then.
	completedSince := time.Time{}
	if !reflect.DeepEqual(current.Settings, *parsed) {
		completedSince = current.Since
		if completedSince.IsZero() {
			completedSince = current.NextSince
		}
		current = cursor{Settings: *parsed}
	}

	page, err := p.fetchPage(ctx, repo, req.Credential, &current)
	if err != nil {
		return nil, err
	}
	if current.NextSince.IsZero() {
		current.NextSince = page.FetchedAt.Add(-overlap)
		if !completedSince.IsZero() && completedSince.Before(current.NextSince) {
			current.NextSince = completedSince
		}
	}
	following := current.next(page)
	next, err := json.Marshal(following)
	if err != nil {
		return nil, err
	}

	result := &models.IntegrationFetchResult{
		Tasks:   []*models.ExternalTask{},
		Cursor:  string(next),
		HasMore: following.Page > 0,
	}
	for _, i := range page.Issues {
		// Gitea returns an empty issue when it fails to load one. It also ignores labels it doesn't know, which
		// includes those of the organization, and would return issues without them.
		if i.ID == 0 || !i.hasLabels(parsed.Labels) || i.PullRequest != nil && !parsed.IncludePullRequests {
			continue
		}
		result.Tasks = append(result.Tasks, i.externalTask(repo))
	}
	return result, nil
}

func (p *Provider) fetchPage(ctx context.Context, repo *repository, token string, current *cursor) (*issues.Page[issue], error) {
	query := url.Values{
		"state": {"all"},
		"limit": {strconv.Itoa(pageSize)},
		"page":  {strconv.Itoa(max(current.Page, 1))},
	}
	if current.Since.IsZero() {
		query.Set("state", "open")
	} else {
		query.Set("since", current.Since.UTC().Format(time.RFC3339))
	}
	if !current.Settings.IncludePullRequests {
		query.Set("type", "issues")
	}
	if len(current.Settings.Labels) > 0 {
		query.Set("labels", strings.Join(current.Settings.Labels, ","))
	}
	if current.Settings.Assignee != "" {
		query.Set("assigned_by", current.Settings.Assignee)
	}

	client, req, err := p.newRequest(ctx, repo.apiURL()+"/issues?"+query.Encode(), token)
	if err != nil {
		return nil, err
	}
	page, err := issues.FetchPage[issue](client, req)
	return page, explainBlockedHost(err)
}

func (p *Provider) newRequest(ctx context.Context, target string, token string) (*http.Client, *http.Request, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return nil, nil, err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Authorization", "token "+strings.TrimSpace(token))

	client := *p.client
	client.CheckRedirect = migration.RedirectPolicy(req.URL)
	return &client, req, nil
}

func explainBlockedHost(err error) error {
	if errors.Is(err, ssrf.ErrProhibitedIP) {
		return &models.IntegrationFetchError{
			Code: models.IntegrationErrorHostNotAllowed,
			Err:  err,
		}
	}
	return err
}
