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
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"code.vikunja.io/api/pkg/user"
	"code.vikunja.io/api/pkg/utils"
	"code.vikunja.io/api/pkg/web"

	"xorm.io/builder"
	"xorm.io/xorm"
)

const (
	integrationDefaultPollMinutes = 10
	integrationMinPollMinutes     = 5
	integrationMaxPollMinutes     = 7 * 24 * 60

	integrationCredentialPurpose = "project integration credential"
)

// ProjectIntegration keeps tasks of a project up to date with an external service.
type ProjectIntegration struct {
	// The unique, numeric id of this integration.
	ID int64 `xorm:"bigint autoincr not null unique pk" json:"id" param:"integration" readOnly:"true" doc:"The unique, numeric id of this integration."`
	// The project the external items are imported to.
	ProjectID int64 `xorm:"bigint not null INDEX" json:"project_id" param:"project" readOnly:"true" doc:"The project the external items are imported to. Taken from the URL path."`
	// The kind of service.
	Provider string `xorm:"varchar(50) not null" json:"provider" valid:"required" required:"true" doc:"The kind of service. Can only be set on create; ignored on update."`
	// The settings of the provider.
	Config map[string]any `xorm:"JSON not null" json:"config" doc:"The settings of the provider, like the repository to import from. If someone other than the owner changes them, they become the owner and the saved credential is dropped."`
	// The token or password for the external service.
	Credential string `xorm:"-" json:"credential,omitempty" writeOnly:"true" doc:"The token or password for the external service. Write-only: never returned in responses. Leave it empty on update to keep the saved one, which only works while the server stays the same, and always for providers which need a sign-in. Whoever sets it becomes the owner."`
	// Whether a credential is saved.
	HasCredential       bool   `xorm:"-" json:"has_credential" readOnly:"true" doc:"Whether this integration has an account or a saved credential."`
	EncryptedCredential string `xorm:"text null" json:"-"`
	// The account to use instead of a credential.
	AccountID int64 `xorm:"bigint not null default 0 INDEX" json:"account_id" doc:"The account of the user to use instead of a credential, 0 if the integration has its own. It has to be on the server the settings point to, and for caldav also have the same username. Leave it out on update to keep the saved access. Whoever sets it becomes the owner."`
	// Whether only the items a user chose are kept up to date.
	OnlySelected bool `xorm:"not null default false" json:"only_selected" readOnly:"true" doc:"Whether this integration only keeps the issues up to date which a user selected. Its config can't be changed."`

	// Whether syncing is turned off.
	Disabled bool `xorm:"not null default false" json:"disabled" doc:"Whether syncing is turned off. Only the owner can turn it on again."`
	// The minutes between two syncs.
	PollIntervalMinutes int64 `xorm:"bigint not null" json:"poll_interval_minutes" doc:"The minutes between two syncs, from 5 to 10080. Defaults to 10."`

	// The user the sync runs as.
	Owner   *user.User `xorm:"-" json:"owner" valid:"-" readOnly:"true" doc:"The user who saved the credential. The sync acts as this user and stops when they can no longer write to the project."`
	OwnerID int64      `xorm:"bigint not null INDEX" json:"-"`

	SyncCursor string `xorm:"text null" json:"-"`
	// When the next sync is due.
	NextSyncAt time.Time `xorm:"DATETIME null INDEX" json:"next_sync_at,omitzero" readOnly:"true" doc:"When the next sync is due. Empty while the integration is disabled or paused by a rejected credential."`
	// Identifies the worker which currently syncs this integration, so its writes stop once someone else changed it.
	ClaimID      string    `xorm:"varchar(36) null" json:"-"`
	ClaimedUntil time.Time `xorm:"DATETIME null" json:"-"`
	// When the last sync finished, successful or not.
	LastSyncedAt time.Time `xorm:"DATETIME null" json:"last_synced_at,omitzero" readOnly:"true" doc:"When the last sync finished, successful or not."`
	// When the last successful sync finished.
	LastSuccessAt time.Time `xorm:"DATETIME null" json:"last_success_at,omitzero" readOnly:"true" doc:"When the last successful sync finished."`
	// Why the last sync failed.
	LastError           IntegrationSyncError `xorm:"varchar(50) null" json:"last_error" readOnly:"true" doc:"Why the last sync failed, empty if it succeeded. One of auth_failed, not_found, rate_limited, invalid_config, host_not_allowed, unavailable, credential_unreadable, owner_lost_access or internal."`
	ConsecutiveFailures int64                `xorm:"bigint not null default 0" json:"-"`

	// A timestamp when this integration was created. You cannot change this value.
	Created time.Time `xorm:"created not null" json:"created" readOnly:"true" doc:"A timestamp when this integration was created. You cannot change this value."`
	// A timestamp when this integration was last changed by a user. You cannot change this value.
	Updated time.Time `xorm:"updated not null" json:"updated" readOnly:"true" doc:"A timestamp when this integration was last changed by a user. You cannot change this value."`

	// Set when the request was made with an api token instead of a session.
	ByAPIToken bool `xorm:"-" json:"-"`

	web.CRUDable    `xorm:"-" json:"-"`
	web.Permissions `xorm:"-" json:"-"`
}

// TableName returns the table name for project integrations
func (*ProjectIntegration) TableName() string {
	return "project_integrations"
}

// ProjectIntegrationItem links an external item to the task it was imported as.
// It outlives the task, so an item whose task was deleted is not imported again.
type ProjectIntegrationItem struct {
	ID            int64                 `xorm:"bigint autoincr not null unique pk"`
	IntegrationID int64                 `xorm:"bigint not null unique(integration_external_id)"`
	ExternalID    string                `xorm:"varchar(250) not null collate utf8mb4_bin unique(integration_external_id)"`
	ExternalURL   string                `xorm:"text null"`
	TaskID        int64                 `xorm:"bigint not null INDEX"`
	Synced        integrationItemValues `xorm:"JSON not null"`
	Created       time.Time             `xorm:"created not null"`
	Updated       time.Time             `xorm:"updated not null"`
}

// TableName returns the table name for project integration items
func (*ProjectIntegrationItem) TableName() string {
	return "project_integration_items"
}

// Create saves a new integration. The first sync starts within a minute.
func (p *ProjectIntegration) Create(s *xorm.Session, a web.Auth) (err error) {
	p.OnlySelected = false
	p.SyncCursor = ""
	return p.create(s, a)
}

func (p *ProjectIntegration) create(s *xorm.Session, a web.Auth) (err error) {
	p.EncryptedCredential = ""
	p.OwnerID = a.GetID()
	if err := p.validate(s); err != nil {
		return err
	}
	if err := p.checkAPITokenAccess(); err != nil {
		return err
	}
	if err := p.encryptCredential(); err != nil {
		return err
	}

	p.ID = 0
	p.resetSync()
	p.LastSyncedAt = time.Time{}
	p.LastSuccessAt = time.Time{}

	_, err = s.Insert(p)
	if err != nil {
		return err
	}

	p.Owner, err = user.GetUserByID(s, p.OwnerID)
	return err
}

// ReadAll returns the integrations of a project
func (p *ProjectIntegration) ReadAll(s *xorm.Session, a web.Auth, _ string, page int, perPage int) (result any, resultCount int, numberOfTotalItems int64, err error) {
	can, _, err := p.CanRead(s, a)
	if err != nil {
		return nil, 0, 0, err
	}
	if !can {
		return nil, 0, 0, ErrGenericForbidden{}
	}

	integrations := []*ProjectIntegration{}
	total, err := s.Where("project_id = ?", p.ProjectID).
		OrderBy("id ASC").
		Limit(getLimitFromPageIndex(page, perPage)).
		FindAndCount(&integrations)
	if err != nil {
		return nil, 0, 0, err
	}

	ownerIDs := make([]int64, 0, len(integrations))
	for _, integration := range integrations {
		ownerIDs = append(ownerIDs, integration.OwnerID)
	}
	owners, err := user.GetUsersByIDs(s, ownerIDs)
	if err != nil {
		return nil, 0, 0, err
	}
	for _, integration := range integrations {
		integration.HasCredential = integration.hasAccess()
		integration.Owner = owners[integration.OwnerID]
	}

	return integrations, len(integrations), total, nil
}

// Update changes the settings and syncs again within a minute
func (p *ProjectIntegration) Update(s *xorm.Session, a web.Auth) (err error) {
	// Locked and loaded again because the sync writes to the same row.
	existing := &ProjectIntegration{}
	has, err := lockingSession(s).ID(p.ID).Get(existing)
	if err != nil {
		return err
	}
	if !has {
		return ErrGenericForbidden{}
	}

	p.Provider = existing.Provider
	p.OnlySelected = existing.OnlySelected
	p.OwnerID = existing.OwnerID
	p.LastSyncedAt = existing.LastSyncedAt
	p.LastSuccessAt = existing.LastSuccessAt
	p.Created = existing.Created

	accessChanged := p.Credential != "" || p.AccountID != 0 && p.AccountID != existing.AccountID
	switch {
	case !accessChanged:
		p.AccountID = existing.AccountID
		p.EncryptedCredential = existing.EncryptedCredential
	case p.AccountID == existing.AccountID:
		// Only sent back as it was, so the new credential replaces it.
		p.AccountID = 0
	}
	// Also normalizes the config, so it can be compared.
	if err := p.validateSettings(); err != nil {
		return err
	}
	configChanged, err := jsonDiffers(p.Config, existing.Config)
	if err != nil {
		return err
	}
	if configChanged && p.OnlySelected {
		return InvalidFieldErrorWithMessage([]string{"config"}, "The settings of an integration for selected issues can't be changed.")
	}
	if err := p.checkUpdateBy(s, a, existing, configChanged, accessChanged); err != nil {
		return err
	}
	if configChanged && !accessChanged {
		isSameServer, err := p.hasServerOf(existing)
		if err != nil {
			return err
		}
		if !isSameServer {
			// Nobody can read a saved credential, and sending it to a server of their choice would be a way around that.
			p.EncryptedCredential = ""
		}
	}
	if err := p.validate(s); err != nil {
		return err
	}
	if configChanged || accessChanged {
		if err := p.checkAPITokenAccess(); err != nil {
			return err
		}
	}

	if err := p.encryptCredential(); err != nil {
		return err
	}
	p.resetSync()

	_, err = s.ID(p.ID).
		Cols(
			"config",
			"encrypted_credential",
			"account_id",
			"disabled",
			"poll_interval_minutes",
			"owner_id",
			"next_sync_at",
			"claim_id",
			"claimed_until",
			"last_error",
			"consecutive_failures",
		).
		Update(p)
	if err != nil {
		return err
	}

	p.Owner, err = user.GetUserByID(s, p.OwnerID)
	return err
}

// checkUpdateBy checks what the user changes, and makes them the owner if the integration can't use the access of its
// current one anymore.
func (p *ProjectIntegration) checkUpdateBy(s *xorm.Session, a web.Auth, existing *ProjectIntegration, configChanged, accessChanged bool) error {
	if configChanged || accessChanged || !p.Disabled {
		// Without the permission to add integrations, users can still stop their own.
		can, err := p.CanCreate(s, a)
		if err != nil {
			return err
		}
		if !can {
			return ErrGenericForbidden{}
		}
	}
	if p.OwnerID != a.GetID() && (configChanged || accessChanged) {
		p.OwnerID = a.GetID()
		if !accessChanged {
			// Otherwise users could point someone else's credential at another target and read it from there.
			p.AccountID = 0
			p.EncryptedCredential = ""
		}
	}
	if existing.Disabled && !p.Disabled && p.OwnerID != a.GetID() {
		return InvalidFieldErrorWithMessage([]string{"disabled"}, "Only the user whose access this integration uses can turn it on again.")
	}
	return nil
}

// SyncNow makes the next sync due right away. A rate limit still has to run out first.
func (p *ProjectIntegration) SyncNow(s *xorm.Session) (err error) {
	has, err := lockingSession(s).ID(p.ID).Get(p)
	if err != nil {
		return err
	}
	if !has {
		return ErrGenericForbidden{}
	}
	if p.Disabled {
		return InvalidFieldErrorWithMessage([]string{"disabled"}, "This integration is turned off.")
	}

	if p.LastError != IntegrationErrorRateLimited {
		p.NextSyncAt = time.Now()
		_, err = s.ID(p.ID).Cols("next_sync_at").NoAutoTime().Update(p)
		if err != nil {
			return err
		}
	}

	p.HasCredential = p.hasAccess()
	p.Owner, err = user.GetUserByID(s, p.OwnerID)
	return err
}

// Delete removes an integration. The imported tasks stay.
func (p *ProjectIntegration) Delete(s *xorm.Session, _ web.Auth) (err error) {
	return deleteProjectIntegrations(s, builder.Eq{"id": p.ID})
}

func deleteProjectIntegrations(s *xorm.Session, cond builder.Cond) error {
	ids := []int64{}
	// The lock waits for a running sync, which could add items after they were deleted here.
	err := lockingSession(s).Table("project_integrations").Where(cond).Cols("id").Find(&ids)
	if err != nil || len(ids) == 0 {
		return err
	}

	_, err = s.In("integration_id", ids).Delete(&ProjectIntegrationItem{})
	if err != nil {
		return err
	}
	_, err = s.In("id", ids).Delete(&ProjectIntegration{})
	return err
}

// hasAccess tells whether there is a credential to contact the external service with.
func (p *ProjectIntegration) hasAccess() bool {
	return p.Credential != "" || p.EncryptedCredential != "" || p.AccountID != 0
}

func (p *ProjectIntegration) validate(s *xorm.Session) error {
	if err := p.validateSettings(); err != nil {
		return err
	}
	return p.validateAccount(s)
}

func (p *ProjectIntegration) validateSettings() error {
	provider, exists := integrationProviders[p.Provider]
	if !exists {
		return InvalidFieldErrorWithMessage([]string{"provider"}, "This integration provider does not exist.")
	}
	if _, is := provider.(IntegrationOAuthProvider); is && p.Credential != "" {
		return InvalidFieldErrorWithMessage([]string{"credential"}, "This provider needs to be connected by signing in.")
	}

	if p.PollIntervalMinutes == 0 {
		p.PollIntervalMinutes = integrationDefaultPollMinutes
	}
	if p.PollIntervalMinutes < integrationMinPollMinutes || p.PollIntervalMinutes > integrationMaxPollMinutes {
		return InvalidFieldErrorWithMessage([]string{"poll_interval_minutes"}, fmt.Sprintf("The poll interval must be between %d and %d minutes.", integrationMinPollMinutes, integrationMaxPollMinutes))
	}

	if p.Config == nil {
		p.Config = map[string]any{}
	}
	return provider.ValidateConfig(p.Config, p.hasAccess())
}

// validateAccount makes sure the credential of an account is only used by its user, and only sent to its server.
func (p *ProjectIntegration) validateAccount(s *xorm.Session) error {
	if p.AccountID == 0 {
		return nil
	}
	if p.Credential != "" {
		return InvalidFieldErrorWithMessage([]string{"account_id"}, "Use either an account or a credential.")
	}

	account, err := getIntegrationAccount(s, p.AccountID, p.OwnerID)
	if IsErrIntegrationAccountDoesNotExist(err) {
		return InvalidFieldErrorWithMessage([]string{"account_id"}, "This account does not exist.")
	}
	if err != nil {
		return err
	}
	if account.Provider != p.Provider {
		return InvalidFieldErrorWithMessage([]string{"account_id"}, "This account belongs to another kind of service.")
	}
	belongs, err := p.belongsToAccount(account)
	if err != nil {
		return err
	}
	if !belongs {
		return InvalidFieldErrorWithMessage([]string{"account_id"}, "This account is for another server or user than these settings.")
	}
	return nil
}

// hasServerOf tells whether both integrations send their credential to the same server.
func (p *ProjectIntegration) hasServerOf(other *ProjectIntegration) (bool, error) {
	provider, is := integrationProviders[p.Provider].(IntegrationAccountProvider)
	if !is {
		// It only knows a single one.
		return true, nil
	}
	server, err := provider.ServerOf(p.Config)
	if err != nil {
		return false, err
	}
	// The old settings can be invalid by now, for example when an admin doesn't allow their server anymore.
	otherServer, err := provider.ServerOf(other.Config)
	return err == nil && server == otherServer, nil
}

// checkAPITokenAccess keeps api tokens from choosing what is read with a calendar account. It opens all calendars of the
// user, which is more than the permission for integrations says.
func (p *ProjectIntegration) checkAPITokenAccess() error {
	_, isCalendar := integrationProviders[p.Provider].(IntegrationCalendarProvider)
	if p.ByAPIToken && isCalendar && p.AccountID != 0 {
		return InvalidFieldErrorWithMessage([]string{"account_id"}, "API tokens can't use calendar accounts.")
	}
	return nil
}

func (p *ProjectIntegration) belongsToAccount(account *IntegrationAccount) (bool, error) {
	if provider, is := integrationProviders[p.Provider].(IntegrationCalendarProvider); is {
		return provider.BelongsToAccount(p.Config, &IntegrationAccess{
			Server:          account.Server,
			Username:        account.Username,
			CalendarServers: account.CalendarServers,
		})
	}
	provider, err := getIntegrationAccountProvider[IntegrationIssueProvider](p.Provider)
	if err != nil {
		return false, err
	}
	server, err := provider.ServerOf(p.Config)
	return server == account.Server, err
}

// encryptCredential moves a submitted credential to the encrypted column and drops the plain text.
func (p *ProjectIntegration) encryptCredential() (err error) {
	if p.Credential != "" {
		p.EncryptedCredential, err = utils.EncryptForStorage(integrationCredentialPurpose, p.Credential)
		if errors.Is(err, utils.ErrNoPersistentSecret) {
			return ErrIntegrationCredentialNotStorable{}
		}
		if err != nil {
			return err
		}
	}
	p.Credential = ""
	p.HasCredential = p.hasAccess()
	return nil
}

// resetSync schedules a sync right away. A sync which is already running loses its claim, as it uses the old settings.
func (p *ProjectIntegration) resetSync() {
	p.NextSyncAt = time.Time{}
	if !p.Disabled {
		p.NextSyncAt = time.Now()
	}
	p.ClaimID = ""
	p.ClaimedUntil = time.Time{}
	p.LastError = ""
	p.ConsecutiveFailures = 0
}

func jsonDiffers(a, b any) (bool, error) {
	// Compared as JSON because numbers come back from the database as float64.
	aJSON, err := json.Marshal(a)
	if err != nil {
		return false, err
	}
	bJSON, err := json.Marshal(b)
	if err != nil {
		return false, err
	}
	return !bytes.Equal(aJSON, bJSON), nil
}
