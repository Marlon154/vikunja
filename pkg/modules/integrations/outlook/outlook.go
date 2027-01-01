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

// Package outlook imports the events of Outlook calendars into projects.
package outlook

import (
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

	"code.vikunja.io/api/pkg/config"
	"code.vikunja.io/api/pkg/log"
	"code.vikunja.io/api/pkg/models"
	"code.vikunja.io/api/pkg/notifications"
	"code.vikunja.io/api/pkg/utils"

	"golang.org/x/oauth2"
)

const (
	pageSize = 100
	// All events are imported in one transaction.
	maxEvents = 1000
	// Only read to find postponed events.
	maxLaterEvents  = 5000
	maxResponseSize = 10 << 20
	untitledEvent   = "Outlook"
)

// vars, not consts, so tests can point them at a local server
var (
	loginURL = "https://login.microsoftonline.com"
	graphURL = "https://graph.microsoft.com/v1.0"
)

var errUnauthorized = errors.New("microsoft graph rejected the access token")

// Provider reads events through the Microsoft Graph API.
type Provider struct {
	client *http.Client
}

// NewProvider creates the provider. The client needs no SSRF guard, because requests only go to Microsoft.
func NewProvider() *Provider {
	return &Provider{
		client: utils.NewUnguardedHTTPClient(),
	}
}

type event struct {
	ID          string    `json:"id"`
	Subject     string    `json:"subject"`
	Start       eventTime `json:"start"`
	End         eventTime `json:"end"`
	IsAllDay    bool      `json:"isAllDay"`
	IsCancelled bool      `json:"isCancelled"`
	Sensitivity string    `json:"sensitivity"`
	WebLink     string    `json:"webLink"`
	Location    struct {
		DisplayName string `json:"displayName"`
	} `json:"location"`
	ResponseStatus struct {
		Response string `json:"response"`
	} `json:"responseStatus"`
	// Only set for events of a series.
	SeriesMasterID string `json:"seriesMasterId"`
	OriginalStart  string `json:"originalStart"`
}

const eventFields = "id,subject,start,end,isAllDay,isCancelled,sensitivity,webLink,location,responseStatus,seriesMasterId,originalStart"

type eventTime struct {
	DateTime string `json:"dateTime"`
	TimeZone string `json:"timeZone"`
}

// Name returns the name of the provider
func (*Provider) Name() string {
	return "outlook"
}

// ValidateConfig checks and normalizes the settings. Integrations are saved before they are connected, so a
// missing credential is fine.
func (*Provider) ValidateConfig(raw map[string]any, _ bool) error {
	parsed, err := parseSettings(raw)
	if err != nil {
		return err
	}
	return models.ReplaceIntegrationConfig(raw, parsed)
}

func oauthConfig() *oauth2.Config {
	base := loginURL + "/" + url.PathEscape(config.IntegrationsOutlookTenantID.GetString()) + "/oauth2/v2.0"
	return &oauth2.Config{
		ClientID:     config.IntegrationsOutlookClientID.GetString(),
		ClientSecret: config.IntegrationsOutlookClientSecret.GetString(),
		Endpoint: oauth2.Endpoint{
			AuthURL:   base + "/authorize",
			TokenURL:  base + "/token",
			AuthStyle: oauth2.AuthStyleInParams,
		},
		RedirectURL: strings.TrimRight(config.ServicePublicURL.GetString(), "/") + "/integrations/outlook/callback",
		Scopes: []string{
			"offline_access",
			"Calendars.ReadBasic",
		},
	}
}

// AuthURL returns the sign-in page of Microsoft
func (*Provider) AuthURL(state string, verifier string) string {
	return oauthConfig().AuthCodeURL(
		state,
		oauth2.S256ChallengeOption(verifier),
		// Otherwise people with a private and a work account silently get the one they used last.
		oauth2.SetAuthURLParam("prompt", "select_account"),
	)
}

// ExchangeCode returns the tokens as the credential
func (p *Provider) ExchangeCode(ctx context.Context, code string, verifier string) (string, error) {
	token, err := oauthConfig().Exchange(p.withClient(ctx), code, oauth2.VerifierOption(verifier))
	if err != nil {
		return "", err
	}
	if token.RefreshToken == "" {
		return "", errors.New("microsoft sent no refresh token")
	}
	return encodeToken(token)
}

func (p *Provider) withClient(ctx context.Context) context.Context {
	return context.WithValue(ctx, oauth2.HTTPClient, p.client)
}

func encodeToken(token *oauth2.Token) (string, error) {
	encoded, err := json.Marshal(token)
	return string(encoded), err
}

// Fetch returns all events from now until the configured number of days. Microsoft could also send only changes,
// but for a fixed time range, and people report that it misses deleted series. So the cursor only holds the settings.
func (p *Provider) Fetch(ctx context.Context, req *models.IntegrationFetchRequest) (*models.IntegrationFetchResult, error) {
	parsed, err := parseSettings(req.Config)
	if err != nil {
		return nil, &models.IntegrationFetchError{
			Code: models.IntegrationErrorConfig,
			Err:  err,
		}
	}

	cursor, err := json.Marshal(parsed)
	if err != nil {
		return nil, err
	}

	token := &oauth2.Token{}
	if err := json.Unmarshal([]byte(req.Credential), token); err != nil || token.RefreshToken == "" {
		return nil, &models.IntegrationFetchError{
			Code: models.IntegrationErrorAuth,
			Err:  errors.New("the integration is not connected to an account"),
		}
	}
	current, err := p.renewToken(ctx, req, token)
	if err != nil {
		return nil, err
	}

	now := time.Now().UTC()
	until := now.AddDate(0, 0, parsed.DaysAhead)
	events, err := p.fetchEvents(ctx, current.AccessToken, now, until, maxEvents)
	if errors.Is(err, errUnauthorized) && current.AccessToken == token.AccessToken {
		// Microsoft can revoke an access token before it expires, which a new one resolves.
		current, err = p.renewToken(ctx, req, &oauth2.Token{RefreshToken: token.RefreshToken})
		if err != nil {
			return nil, err
		}
		events, err = p.fetchEvents(ctx, current.AccessToken, now, until, maxEvents)
	}
	if err != nil {
		return nil, err
	}

	result := &models.IntegrationFetchResult{
		Tasks:           []*models.ExternalTask{},
		Cursor:          string(cursor),
		Complete:        true,
		SettingsChanged: req.Cursor != "" && req.Cursor != string(cursor),
	}
	if err := addEvents(events, parsed, req.Location, nil, result); err != nil {
		return nil, err
	}

	openEvents, err := req.OpenEvents()
	if err != nil {
		return nil, err
	}
	if missing := result.Missing(openEvents); len(missing) > 0 {
		// They are postponed or deleted.
		later, err := p.fetchEvents(ctx, current.AccessToken, until, until.AddDate(1, 0, 0), maxLaterEvents)
		if err == nil {
			err = addEvents(later, parsed, req.Location, missing, result)
		}
		if err != nil {
			log.Warningf("[Outlook Integration] Could not look for postponed events: %s", err)
			result.Unverified = true
		}
	}
	return result, nil
}

// addEvents adds all events to the result, or only the ones with the given ids.
func addEvents(events []*event, parsed *settings, location *time.Location, only map[string]bool, result *models.IntegrationFetchResult) error {
	for _, e := range events {
		task, err := e.toTask(location)
		if err != nil {
			return unavailable(err)
		}
		switch {
		case only != nil && !only[task.ID]:
		// Anything Microsoft doesn't explicitly call normal stays private.
		case e.Sensitivity != "normal" && !parsed.IncludePrivate:
			if task.Done {
				result.Finished = append(result.Finished, task.ID)
			} else {
				result.Kept = append(result.Kept, task.ID)
			}
		default:
			result.Tasks = append(result.Tasks, task)
		}
	}
	return nil
}

// renewToken returns the token itself while it is still valid.
func (p *Provider) renewToken(ctx context.Context, req *models.IntegrationFetchRequest, token *oauth2.Token) (*oauth2.Token, error) {
	current, err := oauthConfig().TokenSource(p.withClient(ctx), token).Token()
	if err != nil {
		return nil, tokenError(err)
	}
	if current.AccessToken == token.AccessToken {
		return current, nil
	}

	encoded, err := encodeToken(current)
	if err != nil {
		return nil, err
	}
	return current, req.SaveCredential(encoded)
}

func (p *Provider) fetchEvents(ctx context.Context, accessToken string, from time.Time, to time.Time, limit int) ([]*event, error) {
	query := url.Values{
		"startDateTime": {from.Format(time.RFC3339)},
		"endDateTime":   {to.Format(time.RFC3339)},
		"$select":       {eventFields},
		"$orderby":      {"start/dateTime"},
		"$top":          {strconv.Itoa(pageSize)},
	}

	events := []*event{}
	next := graphURL + "/me/calendarView?" + query.Encode()
	for next != "" {
		if !strings.HasPrefix(next, graphURL+"/") {
			return nil, unavailable(errors.New("the link to the next page points to another host"))
		}
		page, err := p.fetchPage(ctx, next, accessToken)
		if err != nil {
			return nil, err
		}
		events = append(events, page.events...)
		if len(events) > limit {
			return nil, &models.IntegrationFetchError{
				Code: models.IntegrationErrorConfig,
				Err:  fmt.Errorf("the calendar has more than %d events until %s", limit, to.Format(time.DateOnly)),
			}
		}
		next = page.next
	}
	return events, nil
}

type eventPage struct {
	events []*event
	next   string
}

func (p *Provider) fetchPage(ctx context.Context, address string, accessToken string) (*eventPage, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+accessToken)
	req.Header.Add("Prefer", `outlook.timezone="UTC"`)
	// Other ids can change when an event is moved to another calendar.
	req.Header.Add("Prefer", `IdType="ImmutableId"`)

	resp, err := p.client.Do(req)
	if err != nil {
		return nil, unavailable(err)
	}
	defer resp.Body.Close()
	body := json.NewDecoder(io.LimitReader(resp.Body, maxResponseSize))
	if resp.StatusCode != http.StatusOK {
		return nil, responseError(resp, body)
	}

	response := struct {
		Value    []*event `json:"value"`
		NextLink string   `json:"@odata.nextLink"`
	}{}
	if err := body.Decode(&response); err != nil {
		return nil, unavailable(fmt.Errorf("could not read the response: %w", err))
	}
	if response.Value == nil {
		// Would look like an empty calendar, which completes all tasks.
		return nil, unavailable(errors.New("the response has no list of events"))
	}
	return &eventPage{
		events: response.Value,
		next:   response.NextLink,
	}, nil
}

func (e *event) toTask(location *time.Location) (*models.ExternalTask, error) {
	start, err := e.Start.parse()
	if err != nil {
		return nil, err
	}
	end, err := e.End.parse()
	if err != nil {
		return nil, err
	}
	if e.IsAllDay {
		// These are dates without a timezone, and the end is the midnight after the last day.
		start = time.Date(start.Year(), start.Month(), start.Day(), 0, 0, 0, 0, location)
		end = time.Date(end.Year(), end.Month(), end.Day(), 0, 0, 0, 0, location).Add(-time.Minute)
	}

	id := e.ID
	if e.SeriesMasterID != "" && e.OriginalStart != "" {
		// Changing a single event of a series can give it a new id.
		id = e.SeriesMasterID + " " + e.OriginalStart
	}
	title := e.Subject
	if strings.TrimSpace(title) == "" {
		title = untitledEvent
	}
	// The due date is the end, because a running event is not overdue yet.
	return &models.ExternalTask{
		// The ids have no documented maximum length.
		ID:          utils.Sha256Hex(id),
		URL:         e.WebLink,
		Title:       title,
		Description: e.description(),
		StartDate:   start,
		EndDate:     end,
		DueDate:     end,
		Done:        e.IsCancelled || e.ResponseStatus.Response == "declined",
	}, nil
}

func (e *event) description() string {
	parts := []string{}
	if e.WebLink != "" {
		parts = append(parts, "[Outlook](<"+e.WebLink+">)")
	}
	// Anyone who sends an invitation can set it.
	if place := strings.Join(strings.Fields(e.Location.DisplayName), " "); place != "" {
		parts = append(parts, notifications.EscapeMarkdown(place))
	}
	return strings.Join(parts, "\n\n")
}

func (t eventTime) parse() (time.Time, error) {
	if t.TimeZone != "UTC" {
		return time.Time{}, fmt.Errorf("an event has the timezone %q instead of UTC", t.TimeZone)
	}
	parsed, err := time.Parse("2006-01-02T15:04:05", t.DateTime)
	if err != nil {
		return time.Time{}, fmt.Errorf("could not read the date of an event: %w", err)
	}
	return parsed, nil
}

func unavailable(err error) error {
	return &models.IntegrationFetchError{
		Code: models.IntegrationErrorUnavailable,
		Err:  err,
	}
}

func tokenError(err error) error {
	fetchErr := &models.IntegrationFetchError{
		Code: models.IntegrationErrorUnavailable,
		Err:  err,
	}
	var retrieveErr *oauth2.RetrieveError
	if !errors.As(err, &retrieveErr) {
		return fetchErr
	}

	switch {
	case retrieveErr.Response.StatusCode == http.StatusTooManyRequests:
		fetchErr.Code = models.IntegrationErrorRateLimited
		fetchErr.RetryAt = retryAt(retrieveErr.Response.Header)
	case retrieveErr.Response.StatusCode >= http.StatusInternalServerError:
	case retrieveErr.ErrorCode == "invalid_client" || retrieveErr.ErrorCode == "unauthorized_client":
		// Only the admin can fix this, for example with a new client secret. Users don't have to connect again.
		fetchErr.Code = models.IntegrationErrorConfig
	default:
		fetchErr.Code = models.IntegrationErrorAuth
	}
	return fetchErr
}

func responseError(resp *http.Response, body *json.Decoder) error {
	message := struct {
		Error struct {
			Code    string `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
	}{}
	// Only for the log. Proxies don't answer with JSON.
	if err := body.Decode(&message); err != nil {
		message.Error.Message = "no message"
	}
	err := fmt.Errorf("microsoft graph answered with status %d: %s %s", resp.StatusCode, message.Error.Code, message.Error.Message)

	fetchErr := &models.IntegrationFetchError{
		Code: models.IntegrationErrorUnavailable,
		Err:  err,
	}
	switch resp.StatusCode {
	case http.StatusUnauthorized:
		fetchErr.Code = models.IntegrationErrorAuth
		fetchErr.Err = fmt.Errorf("%w: %w", errUnauthorized, err)
	case http.StatusForbidden, http.StatusNotFound:
		// Also accounts without a mailbox, or with one on an own Exchange server.
		fetchErr.Code = models.IntegrationErrorNotFound
	case http.StatusTooManyRequests:
		fetchErr.Code = models.IntegrationErrorRateLimited
		fetchErr.RetryAt = retryAt(resp.Header)
	}
	return fetchErr
}

func retryAt(header http.Header) time.Time {
	seconds, err := strconv.ParseInt(header.Get("Retry-After"), 10, 64)
	if err != nil {
		return time.Time{}
	}
	return time.Now().Add(time.Duration(seconds) * time.Second)
}
