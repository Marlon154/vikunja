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

// Package caldav imports events and tasks from calendars on CalDAV servers into projects.
package caldav

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"time"

	"code.vikunja.io/api/pkg/log"
	"code.vikunja.io/api/pkg/models"
	"code.vikunja.io/api/pkg/utils"
)

// All items are imported in one transaction.
const maxItems = 1000

// Provider reads calendars through CalDAV (RFC 4791).
type Provider struct {
	client *http.Client
	now    func() time.Time
}

// NewProvider creates the provider. Users enter any address, so the client blocks private ones by default.
func NewProvider() *Provider {
	return newProvider(utils.NewSSRFSafeHTTPClient())
}

func newProvider(client *http.Client) *Provider {
	// Go repeats a redirected request as GET, and another host must not get the password.
	client.CheckRedirect = func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}
	return &Provider{
		client: client,
		now:    time.Now,
	}
}

// Name returns the name of the provider
func (*Provider) Name() string {
	return "caldav"
}

// ValidateConfig checks and normalizes the settings
func (*Provider) ValidateConfig(raw map[string]any, hasCredential bool) error {
	parsed, err := parseSettings(raw)
	if err != nil {
		return err
	}
	if !hasCredential {
		return models.InvalidFieldErrorWithMessage([]string{"credential"}, "A password is required.")
	}
	return models.ReplaceIntegrationConfig(raw, parsed)
}

// Fetch returns all events in the configured period and all open tasks. The cursor only holds the settings.
func (p *Provider) Fetch(ctx context.Context, req *models.IntegrationFetchRequest) (*models.IntegrationFetchResult, error) {
	parsed, err := parseSettings(req.Config)
	if err != nil {
		// Happens when an admin forbids private addresses or changes the public url.
		return nil, configError(err)
	}
	cursor, err := json.Marshal(parsed)
	if err != nil {
		return nil, err
	}

	client := &calendarClient{
		http:     p.client,
		url:      parsed.URL,
		username: parsed.Username,
		password: req.Credential,
	}
	components, err := p.componentsToImport(ctx, client, parsed)
	if err != nil {
		return nil, err
	}

	result := &models.IntegrationFetchResult{
		Tasks:           []*models.ExternalTask{},
		Cursor:          string(cursor),
		Complete:        true,
		SettingsChanged: req.Cursor != "" && req.Cursor != string(cursor),
	}
	reader := &itemReader{
		location:       req.Location,
		includePrivate: parsed.IncludePrivate,
	}
	now := p.now()
	until := now.AddDate(0, 0, parsed.DaysAhead)
	if slices.Contains(components, componentEvent) {
		// Servers guess the timezone of all-day events, so ask for a day more on both sides. The reader knows it.
		data, err := client.events(ctx, now.AddDate(0, 0, -1), until.AddDate(0, 0, 1))
		if err != nil {
			return nil, err
		}
		if err := reader.readEvents(data, now, until, nil, result); err != nil {
			return nil, err
		}
	}
	if slices.Contains(components, componentTask) {
		data, err := client.tasks(ctx)
		if err != nil {
			return nil, err
		}
		reader.readTasks(data, result)
	}

	if len(result.Tasks) > maxItems {
		return nil, configError(fmt.Errorf("the calendar has more than %d events and tasks to import", maxItems))
	}
	if slices.Contains(components, componentEvent) {
		openEvents, err := req.OpenEvents()
		if err != nil {
			return nil, err
		}
		if missing := result.Missing(openEvents); len(missing) > 0 {
			addPostponed(ctx, client, reader, until, missing, result)
		}
	}
	return result, nil
}

// addPostponed looks for missing events after the period. Otherwise they would count as deleted.
func addPostponed(ctx context.Context, client *calendarClient, reader *itemReader, until time.Time, missing map[string]bool, result *models.IntegrationFetchResult) {
	data, err := client.events(ctx, until.AddDate(0, 0, -1), until.AddDate(1, 0, 0))
	if err == nil {
		// Nothing starts before the zero time, so this only adds the missing ones.
		err = reader.readEvents(data, until, time.Time{}, missing, result)
	}
	if err != nil {
		// Can be too much for the server or the size limit, which must not stop the import.
		log.Warningf("[CalDAV Integration] Could not look for postponed events: %s", err)
		result.Unverified = true
	}
}

func (*Provider) componentsToImport(ctx context.Context, client *calendarClient, parsed *settings) ([]string, error) {
	supported, err := client.supportedComponents(ctx)
	if err != nil {
		return nil, err
	}

	components := []string{}
	if parsed.ImportEvents && slices.Contains(supported, componentEvent) {
		components = append(components, componentEvent)
	}
	if parsed.ImportTasks && slices.Contains(supported, componentTask) {
		components = append(components, componentTask)
	}
	if len(components) == 0 {
		return nil, configError(errors.New("the calendar can't contain what should be imported"))
	}
	return components, nil
}

func configError(err error) error {
	return &models.IntegrationFetchError{
		Code: models.IntegrationErrorConfig,
		Err:  err,
	}
}
