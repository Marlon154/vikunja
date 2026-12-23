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

// Package solidtime talks to the REST API of a solidtime server.
package solidtime

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"code.vikunja.io/api/pkg/utils"
	"code.vikunja.io/api/pkg/version"
)

const (
	// The most solidtime allows for time entries.
	entriesPageSize = 500
	maxPages        = 200
	maxResponseSize = 50 << 20
	timeFormat      = "2006-01-02T15:04:05Z"

	// MaxDescriptionLength is how many characters the description of a time entry may have.
	MaxDescriptionLength = 5000
)

// ErrorKind tells what to do about a failed request.
type ErrorKind int

const (
	// ErrorUnavailable is every problem which could go away by itself. The request may have been processed.
	ErrorUnavailable ErrorKind = iota
	// ErrorAuth means the token is wrong, expired or was revoked.
	ErrorAuth
	// ErrorNotFound means the requested object does not exist.
	ErrorNotFound
	// ErrorRateLimited means there were too many requests.
	ErrorRateLimited
	// ErrorRejected means solidtime refused the request and will refuse it again.
	ErrorRejected
	// ErrorTimerRunning means another timer of the user is still running.
	ErrorTimerRunning
)

// Error is a failed request to solidtime.
type Error struct {
	Kind ErrorKind
	// RetryAt is when a rate limit ends, if solidtime says so.
	RetryAt time.Time
	// Err is for the log. It does not contain the token.
	Err error
}

func (e *Error) Error() string {
	return "solidtime: " + e.Err.Error()
}

func (e *Error) Unwrap() error {
	return e.Err
}

// IsErrorKind checks if an error is a solidtime error of this kind.
func IsErrorKind(err error, kind ErrorKind) bool {
	var solidtimeErr *Error
	return errors.As(err, &solidtimeErr) && solidtimeErr.Kind == kind
}

// Membership is the user's place in an organization. Its id is what time entries call member_id.
type Membership struct {
	ID           string       `json:"id"`
	Organization Organization `json:"organization"`
}

// Organization is a solidtime organization.
type Organization struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// Project is a solidtime project.
type Project struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	Color      string `json:"color"`
	IsBillable bool   `json:"is_billable"`
}

// Task is a task of a solidtime project.
type Task struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	ProjectID string `json:"project_id"`
}

// TimeEntry is a solidtime time entry. A missing end means the timer is running.
type TimeEntry struct {
	ID          string     `json:"id"`
	Start       time.Time  `json:"start"`
	End         *time.Time `json:"end"`
	Description string     `json:"description"`
	ProjectID   string     `json:"project_id"`
	TaskID      string     `json:"task_id"`
	Type        string     `json:"type"`
}

// IsBreak checks if the entry is a break instead of work.
func (e *TimeEntry) IsBreak() bool {
	return e.Type == "break"
}

// Changes are the fields of a time entry to write. Fields which are not in it stay as they are.
type Changes map[string]any

// SetStart changes the start
func (c Changes) SetStart(start time.Time) {
	c["start"] = start.UTC().Format(timeFormat)
}

// SetEnd changes the end, nil is a running timer
func (c Changes) SetEnd(end *time.Time) {
	c["end"] = nil
	if end != nil {
		c["end"] = end.UTC().Format(timeFormat)
	}
}

// SetDescription changes the description
func (c Changes) SetDescription(description string) {
	c["description"] = description
}

// SetProject changes the project and its task together, because solidtime only accepts tasks of the project.
func (c Changes) SetProject(projectID string, taskID string) {
	c["project_id"] = nullable(projectID)
	c["task_id"] = nullable(taskID)
}

// SetBillable changes if the time can be billed
func (c Changes) SetBillable(billable bool) {
	c["billable"] = billable
}

func nullable(id string) any {
	if id == "" {
		return nil
	}
	return id
}

// Client sends requests as the user the token belongs to.
type Client struct {
	baseURL string
	token   string
	client  *http.Client
}

// NewClient creates a client. The base url has to come from the config, it is not protected against SSRF.
func NewClient(baseURL string, token string) *Client {
	client := utils.NewUnguardedHTTPClient()
	// Following a redirect would turn writes into reads and could send the token somewhere else.
	client.CheckRedirect = func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}
	return &Client{
		baseURL: strings.TrimRight(baseURL, "/") + "/api/v1",
		token:   strings.TrimSpace(token),
		client:  client,
	}
}

// Memberships returns the organizations the user belongs to
func (c *Client) Memberships(ctx context.Context) ([]*Membership, error) {
	memberships := []*Membership{}
	_, err := c.do(ctx, http.MethodGet, "/users/me/memberships", nil, &memberships)
	return memberships, err
}

// Projects returns all projects the user can see, except archived ones
func (c *Client) Projects(ctx context.Context, organizationID string) ([]*Project, error) {
	return getAllPages[Project](ctx, c, organizationPath(organizationID, "projects"))
}

// Tasks returns the open tasks of all projects
func (c *Client) Tasks(ctx context.Context, organizationID string) ([]*Task, error) {
	return getAllPages[Task](ctx, c, organizationPath(organizationID, "tasks"))
}

func getAllPages[T any](ctx context.Context, c *Client, path string) ([]*T, error) {
	all := []*T{}
	for page := 1; page <= maxPages; page++ {
		items := []*T{}
		meta, err := c.do(ctx, http.MethodGet, path+"?page="+strconv.Itoa(page), nil, &items)
		if err != nil {
			return nil, err
		}
		all = append(all, items...)
		if page >= meta.LastPage {
			return all, nil
		}
	}
	return nil, unavailable(fmt.Errorf("%s has more than %d pages", path, maxPages))
}

// TimeEntries returns the member's entries which started after a time, breaks included
func (c *Client) TimeEntries(ctx context.Context, organizationID string, memberID string, after time.Time) ([]*TimeEntry, error) {
	query := url.Values{
		"member_id": {memberID},
		"start":     {after.UTC().Format(timeFormat)},
		"limit":     {strconv.Itoa(entriesPageSize)},
	}

	all := []*TimeEntry{}
	seen := map[string]bool{}
	for offset := 0; offset < entriesPageSize*maxPages; offset += entriesPageSize {
		query.Set("offset", strconv.Itoa(offset))
		entries := []*TimeEntry{}
		meta, err := c.do(ctx, http.MethodGet, organizationPath(organizationID, "time-entries")+"?"+query.Encode(), nil, &entries)
		if err != nil {
			return nil, err
		}
		for _, entry := range entries {
			// An entry added in the meantime moves the others to the next page.
			if !seen[entry.ID] {
				seen[entry.ID] = true
				all = append(all, entry)
			}
		}
		if len(entries) == 0 || offset+len(entries) >= meta.Total {
			return all, nil
		}
	}
	return nil, unavailable(errors.New("too many time entries"))
}

// TimeEntry returns a single entry
func (c *Client) TimeEntry(ctx context.Context, organizationID string, id string) (*TimeEntry, error) {
	// solidtime has no route to get one. An update without any fields changes nothing and returns it.
	return c.UpdateTimeEntry(ctx, organizationID, id, Changes{})
}

// CreateTimeEntry creates an entry
func (c *Client) CreateTimeEntry(ctx context.Context, organizationID string, memberID string, values Changes) (*TimeEntry, error) {
	values["member_id"] = memberID
	entry := &TimeEntry{}
	_, err := c.do(ctx, http.MethodPost, organizationPath(organizationID, "time-entries"), values, entry)
	return checkEntry(entry, err)
}

// UpdateTimeEntry changes the given fields of an entry
func (c *Client) UpdateTimeEntry(ctx context.Context, organizationID string, id string, changes Changes) (*TimeEntry, error) {
	entry := &TimeEntry{}
	_, err := c.do(ctx, http.MethodPut, organizationPath(organizationID, "time-entries", id), changes, entry)
	return checkEntry(entry, err)
}

// DeleteTimeEntry deletes an entry
func (c *Client) DeleteTimeEntry(ctx context.Context, organizationID string, id string) error {
	_, err := c.do(ctx, http.MethodDelete, organizationPath(organizationID, "time-entries", id), nil, nil)
	return err
}

func checkEntry(entry *TimeEntry, err error) (*TimeEntry, error) {
	if err != nil {
		return nil, err
	}
	if entry.ID == "" || entry.Start.IsZero() {
		return nil, unavailable(errors.New("the returned time entry is incomplete"))
	}
	return entry, nil
}

func organizationPath(organizationID string, parts ...string) string {
	path := "/organizations/" + url.PathEscape(organizationID)
	for _, part := range parts {
		path += "/" + url.PathEscape(part)
	}
	return path
}

type meta struct {
	Total    int `json:"total"`
	LastPage int `json:"last_page"`
}

func (c *Client) do(ctx context.Context, method string, path string, payload any, result any) (*meta, error) {
	var body io.Reader
	if payload != nil {
		encoded, err := json.Marshal(payload)
		if err != nil {
			return nil, err
		}
		body = bytes.NewReader(encoded)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.baseURL+path, body)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Authorization", "Bearer "+c.token)
	req.Header.Set("User-Agent", "Vikunja/"+version.Version)
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}

	resp, err := c.client.Do(req)
	if err != nil {
		return nil, unavailable(err)
	}
	defer resp.Body.Close()
	decoder := json.NewDecoder(io.LimitReader(resp.Body, maxResponseSize))
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		return nil, responseError(resp, decoder)
	}
	if result == nil {
		return nil, nil
	}

	envelope := struct {
		Data any  `json:"data"`
		Meta meta `json:"meta"`
	}{Data: result}
	if err := decoder.Decode(&envelope); err != nil {
		return nil, unavailable(fmt.Errorf("could not read the response: %w", err))
	}
	return &envelope.Meta, nil
}

func unavailable(err error) error {
	return &Error{
		Kind: ErrorUnavailable,
		Err:  err,
	}
}

func responseError(resp *http.Response, body *json.Decoder) error {
	message := struct {
		Key     string `json:"key"`
		Message string `json:"message"`
	}{}
	isJSON := body.Decode(&message) == nil
	solidtimeErr := &Error{
		Kind: ErrorUnavailable,
		Err:  fmt.Errorf("status %d: %s", resp.StatusCode, message.Message),
	}

	switch resp.StatusCode {
	case http.StatusUnauthorized:
		solidtimeErr.Kind = ErrorAuth
	case http.StatusTooManyRequests:
		solidtimeErr.Kind = ErrorRateLimited
		if seconds, err := strconv.ParseInt(resp.Header.Get("Retry-After"), 10, 64); err == nil {
			solidtimeErr.RetryAt = time.Now().Add(time.Duration(seconds) * time.Second)
		}
	case http.StatusNotFound:
		// A proxy in front of solidtime also answers with 404 while solidtime is down. Time entries are deleted
		// because of this, so it has to come from solidtime itself.
		if isJSON && message.Message != "" {
			solidtimeErr.Kind = ErrorNotFound
		}
	case http.StatusBadRequest, http.StatusForbidden, http.StatusConflict, http.StatusUnprocessableEntity:
		if isJSON {
			solidtimeErr.Kind = ErrorRejected
		}
		if message.Key == "time_entry_still_running" {
			solidtimeErr.Kind = ErrorTimerRunning
		}
	}
	return solidtimeErr
}
