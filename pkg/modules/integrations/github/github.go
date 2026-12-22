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
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"reflect"
	"strconv"
	"strings"
	"time"

	"code.vikunja.io/api/pkg/models"
	"code.vikunja.io/api/pkg/utils"
	"code.vikunja.io/api/pkg/version"
)

const (
	pageSize = 100
	// GitHub's lists can lag behind its own clock for a moment, so every sync also looks at what changed shortly
	// before the last one. Items which come back unchanged are ignored by the sync.
	overlap         = time.Minute
	maxResponseSize = 50 << 20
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

type issue struct {
	ID          int64     `json:"id"`
	Number      int64     `json:"number"`
	Title       string    `json:"title"`
	Body        string    `json:"body"`
	State       string    `json:"state"`
	HTMLURL     string    `json:"html_url"`
	UpdatedAt   time.Time `json:"updated_at"`
	PullRequest *struct{} `json:"pull_request"`
}

type issuePage struct {
	issues []*issue
	// GitHub's own time, so a wrong clock on this server can't make us miss changes.
	fetchedAt time.Time
	hasMore   bool
}

// cursor walks through the issues by the time they were changed. Going by page number alone would skip
// issues, because one which changes in the meantime moves to the end and all others move up.
type cursor struct {
	// Settings the cursor belongs to. New settings start a new import.
	Settings settings `json:"settings"`
	// ImportStarted is set during an import, which only looks at open issues. Afterwards the sync continues
	// from here, to catch issues which were closed while the import was running.
	ImportStarted time.Time `json:"import_started,omitzero"`
	Since         time.Time `json:"since,omitzero"`
	// Page is only needed when more than a whole page of issues changed in the same second.
	Page int `json:"page,omitzero"`
}

func (c cursor) next(page *issuePage) cursor {
	importing := !c.ImportStarted.IsZero()
	last := time.Time{}
	if len(page.issues) > 0 {
		last = page.issues[len(page.issues)-1].UpdatedAt
	}

	switch {
	case page.hasMore && last.After(c.Since):
		c.Since = last
		c.Page = 0
	case page.hasMore:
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

	encoded, err := json.Marshal(parsed)
	if err != nil {
		return err
	}
	clear(raw)
	return json.Unmarshal(encoded, &raw)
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

	page, err := p.fetchPage(ctx, repo.apiURL()+"/issues?"+query.Encode(), req.Credential)
	if err != nil {
		return nil, err
	}
	if startImport {
		current.ImportStarted = page.fetchedAt.Add(-overlap)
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
		HasMore: page.hasMore,
	}
	for _, i := range page.issues {
		if i.PullRequest != nil && !parsed.IncludePullRequests {
			continue
		}
		result.Tasks = append(result.Tasks, &models.ExternalTask{
			ID:          strconv.FormatInt(i.ID, 10),
			URL:         i.HTMLURL,
			Title:       i.Title,
			Description: fmt.Sprintf("[%s/%s#%d](%s)\n\n%s", repo.owner, repo.name, i.Number, i.HTMLURL, i.Body),
			Done:        i.State == "closed",
		})
	}
	return result, nil
}

func (p *Provider) fetchPage(ctx context.Context, address string, token string) (*issuePage, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(token))
	req.Header.Set("User-Agent", "Vikunja/"+version.Version)

	resp, err := p.client.Do(req)
	if err != nil {
		return nil, unavailable(err)
	}
	defer resp.Body.Close()
	body := json.NewDecoder(io.LimitReader(resp.Body, maxResponseSize))
	if resp.StatusCode != http.StatusOK {
		return nil, responseError(resp, body)
	}

	page := &issuePage{
		hasMore: strings.Contains(resp.Header.Get("Link"), `rel="next"`),
	}
	if err := body.Decode(&page.issues); err != nil {
		return nil, unavailable(fmt.Errorf("could not read the response: %w", err))
	}
	page.fetchedAt, err = http.ParseTime(resp.Header.Get("Date"))
	if err != nil {
		return nil, unavailable(fmt.Errorf("the response has no valid date: %w", err))
	}
	return page, nil
}

func unavailable(err error) error {
	return &models.IntegrationFetchError{
		Code: models.IntegrationErrorUnavailable,
		Err:  err,
	}
}

func responseError(resp *http.Response, body *json.Decoder) error {
	message := struct {
		Message string `json:"message"`
	}{}
	// Only for the log. Proxies in front of GitHub don't answer with JSON.
	if err := body.Decode(&message); err != nil {
		message.Message = "no message"
	}
	fetchErr := &models.IntegrationFetchError{
		Code: models.IntegrationErrorUnavailable,
		Err:  errors.New("GitHub answered with status " + strconv.Itoa(resp.StatusCode) + ": " + message.Message),
	}

	limited := resp.Header.Get("Retry-After") != "" || resp.Header.Get("X-RateLimit-Remaining") == "0"
	switch {
	case resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode == http.StatusForbidden && limited:
		fetchErr.Code = models.IntegrationErrorRateLimited
		fetchErr.RetryAt = retryAt(resp.Header)
	case resp.StatusCode == http.StatusUnauthorized:
		fetchErr.Code = models.IntegrationErrorAuth
	case resp.StatusCode == http.StatusForbidden || resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusGone:
		// 403 also means a token is still waiting for approval by the organization, so it is worth to keep trying.
		fetchErr.Code = models.IntegrationErrorNotFound
	case resp.StatusCode == http.StatusUnprocessableEntity:
		fetchErr.Code = models.IntegrationErrorConfig
	}
	return fetchErr
}

func retryAt(header http.Header) time.Time {
	if seconds, err := strconv.ParseInt(header.Get("Retry-After"), 10, 64); err == nil {
		return time.Now().Add(time.Duration(seconds) * time.Second)
	}
	if reset, err := strconv.ParseInt(header.Get("X-RateLimit-Reset"), 10, 64); err == nil {
		return time.Unix(reset, 0)
	}
	return time.Time{}
}
