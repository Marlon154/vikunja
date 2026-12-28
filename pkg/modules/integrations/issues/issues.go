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

// Package issues holds what the integrations for issue trackers with a GitHub-like API share.
package issues

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"code.vikunja.io/api/pkg/models"
	"code.vikunja.io/api/pkg/version"
)

const (
	MaxPageSize = 50 << 20
	// An import keeps many single issues in memory at once.
	MaxIssueSize = 1 << 20
	// The message of an error ends up in the log.
	maxErrorSize = 4 << 10
)

// Settings are what users can configure for a repository.
type Settings struct {
	// Every provider defines the form, but it always contains the owner and the name.
	Repository          string   `json:"repository"`
	Labels              []string `json:"labels,omitempty"`
	Assignee            string   `json:"assignee,omitempty"`
	IncludePullRequests bool     `json:"include_pull_requests,omitempty"`
}

// ParseSettings reads and normalizes everything except the repository.
func ParseSettings(raw map[string]any) (*Settings, error) {
	parsed := &Settings{}
	if err := models.DecodeIntegrationConfig(raw, parsed); err != nil {
		return nil, err
	}

	// Stays nil without labels, like after reading the settings from the cursor.
	var labels []string
	for _, label := range parsed.Labels {
		label = strings.TrimSpace(label)
		// The APIs take the labels as one comma-separated value.
		if strings.Contains(label, ",") {
			return nil, models.InvalidFieldErrorWithMessage([]string{"config.labels"}, "Labels can't contain a comma.")
		}
		if label != "" && !slices.Contains(labels, label) {
			labels = append(labels, label)
		}
	}
	parsed.Labels = labels
	parsed.Assignee = strings.TrimPrefix(strings.TrimSpace(parsed.Assignee), "@")
	return parsed, nil
}

// Issue is an issue or a pull request.
type Issue struct {
	ID          int64     `json:"id"`
	Number      int64     `json:"number"`
	Title       string    `json:"title"`
	Body        string    `json:"body"`
	State       string    `json:"state"`
	HTMLURL     string    `json:"html_url"`
	UpdatedAt   time.Time `json:"updated_at"`
	PullRequest *struct{} `json:"pull_request"`
}

// Task converts the issue. The repository is its name as owner/name.
func (i *Issue) Task(repository string) *models.ExternalTask {
	return &models.ExternalTask{
		ID:          strconv.FormatInt(i.ID, 10),
		URL:         i.HTMLURL,
		Title:       i.Title,
		Description: fmt.Sprintf("[%s#%d](%s)\n\n%s", repository, i.Number, i.HTMLURL, i.Body),
		Done:        i.State == "closed",
	}
}

// Listed converts the issue to choose it from a list. The repository is in the form the config takes.
func (i *Issue) Listed(repository string) *models.IntegrationIssue {
	return &models.IntegrationIssue{
		ID:         strconv.FormatInt(i.ID, 10),
		Repository: repository,
		Number:     i.Number,
		Title:      i.Title,
		URL:        i.HTMLURL,
		Updated:    i.UpdatedAt,
	}
}

// Page is one page of a list of issues. T is Issue, or embeds it to read more fields.
type Page[T any] struct {
	Issues []*T
	// The service's own time, so a wrong clock on this server can't make us miss changes.
	FetchedAt time.Time
	HasMore   bool
	// Total is how many issues match on all pages, or 0 if the service doesn't say so.
	Total int64
}

// FetchPage returns one page of a list of issues.
func FetchPage[T any](client *http.Client, req *http.Request) (*Page[T], error) {
	page := &Page[T]{}
	header, err := Fetch(client, req, MaxPageSize, &page.Issues)
	if err != nil {
		return nil, err
	}
	page.HasMore = strings.Contains(header.Get("Link"), `rel="next"`)
	page.Total = Total(header)
	page.FetchedAt, err = FetchedAt(header)
	return page, err
}

// Fetch decodes the response into target. The request already has to contain the credential. The client needs the SSRF
// guard if users choose the server.
func Fetch(client *http.Client, req *http.Request, maxSize int64, target any) (http.Header, error) {
	req.Header.Set("User-Agent", "Vikunja/"+version.Version)

	resp, err := client.Do(req) //nolint:gosec // the providers choose a client which fits their urls
	if err != nil {
		return nil, unavailable(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, responseError(resp)
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxSize)).Decode(target); err != nil {
		return nil, unavailable(fmt.Errorf("could not read the response: %w", err))
	}
	return resp.Header, nil
}

// Total is how many issues match on all pages, or 0 if the service doesn't say so.
func Total(header http.Header) int64 {
	total, err := strconv.ParseInt(header.Get("X-Total-Count"), 10, 64)
	if err != nil {
		return 0
	}
	return total
}

// FetchedAt is the time of the service when it sent the response.
func FetchedAt(header http.Header) (time.Time, error) {
	date, err := http.ParseTime(header.Get("Date"))
	if err != nil {
		return time.Time{}, unavailable(fmt.Errorf("the response has no valid date: %w", err))
	}
	return date, nil
}

func unavailable(err error) error {
	return &models.IntegrationFetchError{
		Code: models.IntegrationErrorUnavailable,
		Err:  err,
	}
}

func responseError(resp *http.Response) error {
	message := struct {
		Message string `json:"message"`
	}{}
	// Only for the log. Proxies in front of the service don't answer with JSON.
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxErrorSize)).Decode(&message); err != nil {
		message.Message = "no message"
	}
	fetchErr := &models.IntegrationFetchError{
		Code: models.IntegrationErrorUnavailable,
		Err:  errors.New("the service answered with status " + strconv.Itoa(resp.StatusCode) + ": " + message.Message),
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
	case resp.StatusCode == http.StatusBadRequest || resp.StatusCode == http.StatusUnprocessableEntity:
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
