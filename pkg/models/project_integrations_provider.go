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

package models

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"slices"
	"time"
)

// IntegrationProvider connects one kind of external service, like GitHub issues or a calendar feed.
// It only talks to the service: matching items to tasks, conflicts, scheduling and storage are handled by the sync.
type IntegrationProvider interface {
	// Name identifies the provider in the database and the API. It must never change.
	Name() string
	// ValidateConfig checks the settings when an integration is saved and brings them into the form they
	// are stored in, so the same settings are not mistaken for a change. It runs inside a database
	// transaction, so it must not make network requests. Reject secrets in the config: everyone who can
	// write to the project sees it, they belong in the credential.
	ValidateConfig(config map[string]any, hasCredential bool) error
	// Fetch returns the next page of items which changed since the cursor, oldest change first.
	// Return an *IntegrationFetchError to tell the sync why it failed.
	Fetch(ctx context.Context, req *IntegrationFetchRequest) (*IntegrationFetchResult, error)
}

// IntegrationOAuthProvider is a provider whose credential comes from signing in to the service, instead of being
// entered by the user. Its integrations are saved without a credential and connected afterwards.
type IntegrationOAuthProvider interface {
	IntegrationProvider
	// AuthURL is where the user signs in. The verifier is for PKCE, only its challenge may be part of the url.
	AuthURL(state string, verifier string) string
	// ExchangeCode turns the code from the callback into the credential which Fetch gets.
	ExchangeCode(ctx context.Context, code string, verifier string) (credential string, err error)
}

// IntegrationAccountProvider is a provider whose credential can be saved in an account, to use it for several
// integrations.
type IntegrationAccountProvider interface {
	IntegrationProvider
	// NormalizeServer checks where an account belongs to and brings it into the form it is stored in.
	NormalizeServer(server string) (string, error)
}

// IntegrationIssueProvider is a provider with accounts to choose from the issues of all repositories they have access to.
type IntegrationIssueProvider interface {
	IntegrationAccountProvider
	// ServerOf returns the server which gets the credential of an integration with this config, in the same form.
	ServerOf(config map[string]any) (string, error)
	// ListRepositories returns the repositories to choose from, in the form the config takes. It returns nothing if
	// the credential is only good for issues.
	ListRepositories(ctx context.Context, access *IntegrationAccess) ([]string, error)
	// ListIssues returns a page of open issues, the newest ones first.
	ListIssues(ctx context.Context, access *IntegrationAccess, filter *IntegrationIssueFilter) (*IntegrationIssuePage, error)
	// FetchIssue returns a single issue, and the time of the service when it did.
	FetchIssue(ctx context.Context, access *IntegrationAccess, repository string, number int64) (*ExternalTask, time.Time, error)
	// CursorSince returns the cursor for a sync which only looks for changes after an issue was fetched.
	CursorSince(config map[string]any, fetchedAt time.Time) (string, error)
}

// IntegrationCalendarProvider is a provider with accounts to choose from all calendars of a user.
type IntegrationCalendarProvider interface {
	IntegrationAccountProvider
	// ValidateUsername checks who an account belongs to. Calendars need it next to the password.
	ValidateUsername(username string) error
	// BelongsToAccount tells whether an integration with this config signs in as the user of an account on its server,
	// so the credential of the account may be used for it.
	BelongsToAccount(config map[string]any, access *IntegrationAccess) (bool, error)
	// ListCalendars returns all calendars which can be imported.
	ListCalendars(ctx context.Context, access *IntegrationAccess) ([]*IntegrationCalendar, error)
}

// IntegrationAccess is where to find an external service and how to sign in there.
type IntegrationAccess struct {
	Server string
	// Username is empty if the credential is enough to sign in.
	Username   string
	Credential string
	// CalendarServers are where the server of the account had its calendars, without the path.
	CalendarServers []string
}

// IntegrationCalendar is a calendar which can be imported.
type IntegrationCalendar struct {
	URL            string `json:"url" doc:"The address of this calendar, in the form an integration has it in its config."`
	Title          string `json:"title" doc:"The name of this calendar, or the last part of its address if it has none."`
	SupportsEvents bool   `json:"supports_events" doc:"Whether this calendar can contain events."`
	SupportsTasks  bool   `json:"supports_tasks" doc:"Whether this calendar can contain tasks."`
}

// IntegrationIssueFilter narrows down a list of issues.
type IntegrationIssueFilter struct {
	// Repository in the form the config takes, empty for all of them.
	Repository string
	// Owner is the name of a user or an organization, empty for all of them. Not together with a repository.
	Owner  string
	Search string
	// Page starts at 1.
	Page int
}

// IntegrationIssuePage is one page of a list of issues.
type IntegrationIssuePage struct {
	Issues  []*IntegrationIssue
	Total   int64
	PerPage int
}

// IntegrationIssue is an issue which can be imported.
type IntegrationIssue struct {
	// The same id a sync uses for this issue.
	ID         string    `json:"id" readOnly:"true" doc:"Identifies this issue on its server."`
	Repository string    `json:"repository" required:"true" doc:"The repository in the form an integration has it in its config: owner/name on github.com, a url everywhere else."`
	Number     int64     `json:"number" required:"true" doc:"The number of the issue in its repository."`
	Title      string    `json:"title" readOnly:"true"`
	URL        string    `json:"url" readOnly:"true" doc:"The page of this issue."`
	Updated    time.Time `json:"updated" readOnly:"true" doc:"When this issue was last changed."`
	Imported   bool      `json:"imported" readOnly:"true" doc:"Whether the project already has a task for this issue, or had one which was moved to another project. Always false without a project."`
}

// IntegrationFetchRequest is what a provider gets to fetch one page.
type IntegrationFetchRequest struct {
	Config     map[string]any
	Credential string
	// Cursor is what the previous page returned, empty on the first sync. It stays when the config changes, so
	// providers have to remember in it which settings it belongs to. After a change, they have to return all
	// items which match the new settings, but also what was completed since the old cursor.
	Cursor string
	// Location is the timezone of the owner, for dates without a time.
	Location *time.Location
	// SaveCredential replaces the stored credential, for services which renew it. Call it before using the
	// new credential, so it is not lost when the sync fails afterwards.
	SaveCredential func(credential string) error
	// OpenEvents returns the ids of all imported items with an end date which are not done, except for those which
	// were already found to be over but have a task the owner can't change. Providers which only read a period have to
	// look for the missing ones later in the calendar, because their event can be postponed.
	OpenEvents func() ([]string, error)
}

// IntegrationFetchResult is one page of external items. It is saved in one transaction together with the
// cursor, so providers should keep pages to about 100 items.
type IntegrationFetchResult struct {
	Tasks []*ExternalTask
	// Cursor is opaque to the sync. Derive it from the service's data, not from the local clock.
	Cursor string
	// HasMore makes the sync ask for the next page right away.
	HasMore bool
	// Complete means Tasks are all items which currently match, not only changed ones. Tasks of items which are
	// missing get completed, except for those in Kept. It can't be combined with HasMore.
	Complete bool
	// Kept are the ids of items which still exist, but can't or must not be imported, for example because they are
	// broken or private. With a Complete result, tasks which were imported from them before are left as they are.
	Kept []string
	// Finished are the ids of events which the service returned as cancelled or over and which are not in Tasks. With a
	// Complete result, their tasks get completed even if it is Unverified or the settings changed.
	Finished []string
	// Unverified means the provider could not find out whether missing events were postponed. Tasks of those which
	// did not end yet are left as they are until the next sync.
	Unverified bool
	// SettingsChanged means the previous sync used other settings. Items missing from a Complete result may
	// just not match the new ones, so their tasks are left alone until the items are back. Tasks of events which are
	// over are completed anyway.
	SettingsChanged bool
}

// Missing returns for which of the ids the result says nothing.
func (r *IntegrationFetchResult) Missing(ids []string) map[string]bool {
	missing := make(map[string]bool, len(ids))
	for _, id := range ids {
		missing[id] = true
	}
	for _, task := range r.Tasks {
		delete(missing, task.ID)
	}
	for _, id := range r.Kept {
		delete(missing, id)
	}
	for _, id := range r.Finished {
		delete(missing, id)
	}
	return missing
}

// ExternalTask is an item of an external service which becomes a task.
type ExternalTask struct {
	// ID must be stable and unique within the integration, at most 250 characters.
	ID    string
	URL   string
	Title string
	// Description is Markdown. Raw HTML in it is dropped.
	Description string
	// Dates are optional. They are saved with a precision of one second.
	StartDate time.Time
	EndDate   time.Time
	DueDate   time.Time
	// Done items are not imported, they only complete a task which was imported before.
	Done bool
}

// IntegrationSyncError is why the last sync failed. It is a code because the service's own message could
// contain internal details and can't be translated.
type IntegrationSyncError string

const (
	// IntegrationErrorAuth pauses the integration until it is saved again.
	IntegrationErrorAuth        IntegrationSyncError = "auth_failed"
	IntegrationErrorNotFound    IntegrationSyncError = "not_found"
	IntegrationErrorRateLimited IntegrationSyncError = "rate_limited"
	// IntegrationErrorConfig means the service rejected the settings, for example a filter for an unknown user.
	IntegrationErrorConfig IntegrationSyncError = "invalid_config"
	// IntegrationErrorHostNotAllowed means the address is private and an admin has to allow requests to it.
	IntegrationErrorHostNotAllowed IntegrationSyncError = "host_not_allowed"
	// IntegrationErrorUnavailable is every other problem with the external service.
	IntegrationErrorUnavailable IntegrationSyncError = "unavailable"
	// IntegrationErrorCredential means service.secret changed since the credential was saved.
	IntegrationErrorCredential  IntegrationSyncError = "credential_unreadable" // #nosec G101 -- An error code, not a credential
	IntegrationErrorOwnerAccess IntegrationSyncError = "owner_lost_access"
	IntegrationErrorInternal    IntegrationSyncError = "internal"
)

// IntegrationFetchError is returned by providers when the external service can't be read.
type IntegrationFetchError struct {
	Code IntegrationSyncError
	// RetryAt is when a rate limit ends, if the service says so.
	RetryAt time.Time
	// Err is logged, so it must not contain the credential.
	Err error
}

func (e *IntegrationFetchError) Error() string {
	return fmt.Sprintf("could not fetch from the external service (%s): %v", e.Code, e.Err)
}

func (e *IntegrationFetchError) Unwrap() error {
	return e.Err
}

var integrationProviders = map[string]IntegrationProvider{}

// RegisterIntegrationProvider makes a provider available. Call it before the crons are registered.
func RegisterIntegrationProvider(provider IntegrationProvider) error {
	name := provider.Name()
	if name == "" || len(name) > 50 {
		return fmt.Errorf("invalid integration provider name %q", name)
	}
	if _, exists := integrationProviders[name]; exists {
		return fmt.Errorf("integration provider %q is already registered", name)
	}
	integrationProviders[name] = provider
	return nil
}

func getIntegrationAccountProvider[P IntegrationAccountProvider](name string) (provider P, err error) {
	provider, is := integrationProviders[name].(P)
	if !is {
		return provider, InvalidFieldErrorWithMessage([]string{"provider"}, "This provider does not exist or can't be used with an account like this.")
	}
	return provider, nil
}

// IntegrationProviderNames returns the available providers in alphabetical order
func IntegrationProviderNames() []string {
	return slices.Sorted(maps.Keys(integrationProviders))
}

// DecodeIntegrationConfig reads the settings of an integration into a struct. Unknown keys are an error.
func DecodeIntegrationConfig(raw map[string]any, settings any) error {
	encoded, err := json.Marshal(raw)
	if err != nil {
		return err
	}
	decoder := json.NewDecoder(bytes.NewReader(encoded))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(settings); err != nil {
		return InvalidFieldErrorWithMessage([]string{"config"}, "The settings are invalid: "+err.Error())
	}
	return nil
}

// ReplaceIntegrationConfig writes normalized settings back for ValidateConfig.
func ReplaceIntegrationConfig(raw map[string]any, settings any) error {
	encoded, err := json.Marshal(settings)
	if err != nil {
		return err
	}
	clear(raw)
	return json.Unmarshal(encoded, &raw)
}
