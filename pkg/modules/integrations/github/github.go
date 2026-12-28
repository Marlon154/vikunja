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

// Package github imports GitHub issues into projects.
package github

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"reflect"
	"strconv"
	"strings"
	"time"

	"code.vikunja.io/api/pkg/models"
	"code.vikunja.io/api/pkg/modules/integrations/issues"
	"code.vikunja.io/api/pkg/utils"
)

const (
	pageSize = 100
	// GitHub's lists can lag behind its own clock for a moment, so every sync also looks at what changed shortly
	// before the last one. Items which come back unchanged are ignored by the sync.
	overlap = time.Minute
)

// Provider fetches issues through GitHub's REST API.
type Provider struct {
	client *http.Client
}

// NewProvider creates the provider. The client needs no SSRF guard, because requests only go to
// github.com and the hosts allowed in the config.
func NewProvider() *Provider {
	return &Provider{
		client: utils.NewUnguardedHTTPClient(),
	}
}

// cursor walks through the issues by the time they were changed. Going by page number alone would skip
// issues, because one which changes in the meantime moves to the end and all others move up.
type cursor struct {
	// Settings the cursor belongs to. New settings start a new import.
	Settings issues.Settings `json:"settings"`
	// ImportStarted is set during an import, which only looks at open issues. Afterwards the sync continues
	// from here, to catch issues which were closed while the import was running.
	ImportStarted time.Time `json:"import_started,omitzero"`
	Since         time.Time `json:"since,omitzero"`
	// Page is only needed when more than a whole page of issues changed in the same second.
	Page int `json:"page,omitzero"`
}

func (c cursor) next(page *issues.Page[issues.Issue]) cursor {
	importing := !c.ImportStarted.IsZero()
	last := time.Time{}
	if len(page.Issues) > 0 {
		last = page.Issues[len(page.Issues)-1].UpdatedAt
	}

	switch {
	case page.HasMore && last.After(c.Since):
		c.Since = last
		c.Page = 0
	case page.HasMore:
		c.Page = max(c.Page, 1) + 1
	case importing:
		return cursor{
			Settings: c.Settings,
			Since:    c.ImportStarted,
		}
	default:
		if since := last.Add(-overlap); since.After(c.Since) {
			c.Since = since
		}
		c.Page = 0
	}
	return c
}

// Name returns the name of the provider
func (*Provider) Name() string {
	return "github"
}

// ValidateConfig checks and normalizes the settings
func (*Provider) ValidateConfig(raw map[string]any, hasCredential bool) error {
	parsed, _, err := parseSettings(raw)
	if err != nil {
		return err
	}
	if !hasCredential {
		// Without one, all integrations would share the few requests GitHub allows per IP address.
		return models.InvalidFieldErrorWithMessage([]string{"credential"}, "A personal access token is required.")
	}

	return models.ReplaceIntegrationConfig(raw, parsed)
}

// Fetch returns the next page of changed issues
func (p *Provider) Fetch(ctx context.Context, req *models.IntegrationFetchRequest) (*models.IntegrationFetchResult, error) {
	parsed, repo, err := parseSettings(req.Config)
	if err != nil {
		// Happens when an admin removes an allowed host.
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
	startImport := !reflect.DeepEqual(current.Settings, *parsed)
	completedSince := current.Since
	if !current.ImportStarted.IsZero() {
		completedSince = current.ImportStarted
	}
	if startImport {
		current = cursor{Settings: *parsed}
	}

	query := url.Values{
		"sort":      {"updated"},
		"direction": {"asc"},
		"per_page":  {strconv.Itoa(pageSize)},
		"state":     {"all"},
	}
	if startImport || !current.ImportStarted.IsZero() {
		query.Set("state", "open")
	}
	if !current.Since.IsZero() {
		query.Set("since", current.Since.UTC().Format(time.RFC3339))
	}
	if current.Page > 1 {
		query.Set("page", strconv.Itoa(current.Page))
	}
	if len(parsed.Labels) > 0 {
		query.Set("labels", strings.Join(parsed.Labels, ","))
	}
	if parsed.Assignee != "" {
		query.Set("assignee", parsed.Assignee)
	}

	httpReq, err := newRequest(ctx, repo.apiURL()+"/issues?"+query.Encode(), req.Credential)
	if err != nil {
		return nil, err
	}
	page, err := issues.FetchPage[issues.Issue](p.client, httpReq)
	if err != nil {
		return nil, err
	}
	if startImport {
		current.ImportStarted = page.FetchedAt.Add(-overlap)
		// Issues imported with the old settings could have been closed before this import.
		if !completedSince.IsZero() && completedSince.Before(current.ImportStarted) {
			current.ImportStarted = completedSince
		}
	}
	next, err := json.Marshal(current.next(page))
	if err != nil {
		return nil, err
	}

	result := &models.IntegrationFetchResult{
		Tasks:   []*models.ExternalTask{},
		Cursor:  string(next),
		HasMore: page.HasMore,
	}
	for _, i := range page.Issues {
		if i.PullRequest != nil && !parsed.IncludePullRequests {
			continue
		}
		result.Tasks = append(result.Tasks, i.Task(repo.owner+"/"+repo.name))
	}
	return result, nil
}

func newRequest(ctx context.Context, target string, credential string) (*http.Request, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(credential))
	return req, nil
}
