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
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"code.vikunja.io/api/pkg/models"
	"code.vikunja.io/api/pkg/modules/integrations/remote"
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

// Page is one page of a list of issues. T is Issue, or embeds it to read more fields.
type Page[T any] struct {
	Issues []*T
	// The service's own time, so a wrong clock on this server can't make us miss changes.
	FetchedAt time.Time
	HasMore   bool
	// Total is how many issues match on all pages, or 0 if the service doesn't say so.
	Total int64
}

// FetchPage reads one page through remote.GetJSON.
func FetchPage[T any](client *http.Client, req *http.Request) (*Page[T], error) {
	page := &Page[T]{}
	header, err := remote.GetJSON(client, req, &page.Issues)
	if err != nil {
		return nil, err
	}

	page.HasMore = strings.Contains(header.Get("Link"), `rel="next"`)
	if total, err := strconv.ParseInt(header.Get("X-Total-Count"), 10, 64); err == nil {
		page.Total = total
	}
	page.FetchedAt, err = http.ParseTime(header.Get("Date"))
	if err != nil {
		return nil, remote.Unavailable(fmt.Errorf("the response has no valid date: %w", err))
	}
	return page, nil
}
