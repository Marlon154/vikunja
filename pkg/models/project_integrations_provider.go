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
	// missing get completed. It can't be combined with HasMore.
	Complete bool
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
