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
	"errors"
	"strings"
	"time"

	"code.vikunja.io/api/pkg/user"
	"code.vikunja.io/api/pkg/utils"
	"code.vikunja.io/api/pkg/web"

	"xorm.io/builder"
	"xorm.io/xorm"
)

const integrationAccountCredentialPurpose = "integration account credential"

// IntegrationAccount is the access of a user to an external service, so they don't have to enter it for every project.
type IntegrationAccount struct {
	// The unique, numeric id of this account.
	ID int64 `xorm:"bigint autoincr not null unique pk" json:"id" param:"account" readOnly:"true" doc:"The unique, numeric id of this account."`
	// The kind of service.
	Provider string `xorm:"varchar(50) not null" json:"provider" valid:"required" required:"true" doc:"The kind of service: github, gitea or caldav. Can only be set on create; ignored on update."`
	// Where the service runs.
	Server string `xorm:"varchar(250) not null" json:"server" doc:"Where the service runs, a url for gitea and caldav and a host for github. Defaults to github.com for github and is required for the others. Can only be set on create; ignored on update, because the credential is only sent to this server."`
	// Who signs in there.
	Username string `xorm:"varchar(250) not null default ''" json:"username" maxLength:"250" doc:"The user who signs in with the credential. Required for caldav and always empty for the others. Can only be set on create; ignored on update."`
	// Tells several accounts on the same server apart.
	Title string `xorm:"varchar(250) not null default ''" json:"title" maxLength:"250" doc:"Tells several accounts on the same server apart. Can be empty."`
	// The token or password for the external service.
	Credential          string `xorm:"-" json:"credential,omitempty" writeOnly:"true" doc:"The access token for the external service, or the password for caldav. Write-only: never returned in responses. Required on create. Leave it empty on update to keep the saved one."`
	EncryptedCredential string `xorm:"text not null" json:"-"`
	// Where the server had its calendars when they were listed. Only these may get the password too.
	CalendarServers []string `xorm:"json null" json:"-"`

	UserID int64 `xorm:"bigint not null INDEX" json:"-"`

	// A timestamp when this account was created. You cannot change this value.
	Created time.Time `xorm:"created not null" json:"created" readOnly:"true" doc:"A timestamp when this account was created. You cannot change this value."`
	// A timestamp when this account was last updated. You cannot change this value.
	Updated time.Time `xorm:"updated not null" json:"updated" readOnly:"true" doc:"A timestamp when this account was last updated. You cannot change this value."`

	web.CRUDable    `xorm:"-" json:"-"`
	web.Permissions `xorm:"-" json:"-"`
}

// TableName returns the table name for integration accounts
func (*IntegrationAccount) TableName() string {
	return "integration_accounts"
}

func getIntegrationAccount(s *xorm.Session, id int64, userID int64) (*IntegrationAccount, error) {
	account := &IntegrationAccount{}
	has, err := s.Where("id = ? AND user_id = ?", id, userID).Get(account)
	if err != nil {
		return nil, err
	}
	if !has {
		return nil, ErrIntegrationAccountDoesNotExist{ID: id}
	}
	return account, nil
}

// Create saves a new account. The service is not contacted, so a wrong credential shows up when it is used.
func (i *IntegrationAccount) Create(s *xorm.Session, a web.Auth) (err error) {
	provider, err := getIntegrationAccountProvider[IntegrationAccountProvider](i.Provider)
	if err != nil {
		return err
	}
	i.Server, err = provider.NormalizeServer(i.Server)
	if err != nil {
		return err
	}
	i.Username = strings.TrimSpace(i.Username)
	if calendarProvider, is := provider.(IntegrationCalendarProvider); is {
		if err := calendarProvider.ValidateUsername(i.Username); err != nil {
			return err
		}
	} else {
		i.Username = ""
	}
	i.trimCredential()
	if i.Credential == "" {
		return InvalidFieldErrorWithMessage([]string{"credential"}, "An access token or a password is required.")
	}
	if err := i.encryptCredential(); err != nil {
		return err
	}

	i.ID = 0
	i.UserID = a.GetID()
	i.Title = strings.TrimSpace(i.Title)
	_, err = s.Insert(i)
	return err
}

// ReadAll returns the accounts of the user
func (i *IntegrationAccount) ReadAll(s *xorm.Session, a web.Auth, _ string, page int, perPage int) (result any, resultCount int, numberOfTotalItems int64, err error) {
	u, err := user.GetFromAuth(a)
	if err != nil {
		return nil, 0, 0, err
	}

	accounts := []*IntegrationAccount{}
	total, err := s.Where("user_id = ?", u.ID).
		OrderBy("id ASC").
		Limit(getLimitFromPageIndex(page, perPage)).
		FindAndCount(&accounts)
	if err != nil {
		return nil, 0, 0, err
	}
	return accounts, len(accounts), total, nil
}

// Update changes the title and the credential
func (i *IntegrationAccount) Update(s *xorm.Session, a web.Auth) (err error) {
	existing, err := getIntegrationAccount(lockingSession(s), i.ID, a.GetID())
	if err != nil {
		return err
	}
	i.Provider = existing.Provider
	i.Server = existing.Server
	i.Username = existing.Username
	i.UserID = existing.UserID
	i.Created = existing.Created
	i.EncryptedCredential = existing.EncryptedCredential
	i.Title = strings.TrimSpace(i.Title)
	i.trimCredential()
	newCredential := i.Credential != ""
	if newCredential {
		if err := i.encryptCredential(); err != nil {
			return err
		}
	}

	_, err = s.ID(i.ID).Cols("title", "encrypted_credential").Update(i)
	if err != nil || !newCredential {
		return err
	}

	// Continues what was paused because the old credential was rejected.
	return resetProjectIntegrations(s, builder.Eq{
		"account_id": i.ID,
		"disabled":   false,
	}, &ProjectIntegration{NextSyncAt: time.Now()})
}

// Delete removes the account. Integrations which use it stay, so what they imported is not imported again once
// they get a new credential.
func (i *IntegrationAccount) Delete(s *xorm.Session, a web.Auth) (err error) {
	// The lock waits for a running import, which could add another integration.
	if _, err := getIntegrationAccount(lockingSession(s), i.ID, a.GetID()); err != nil {
		return err
	}

	err = resetProjectIntegrations(s, builder.Eq{"account_id": i.ID}, &ProjectIntegration{LastError: IntegrationErrorAuth}, "account_id")
	if err != nil {
		return err
	}
	_, err = s.ID(i.ID).Delete(&IntegrationAccount{})
	return err
}

// resetProjectIntegrations also stops running syncs, as they use the old credential.
func resetProjectIntegrations(s *xorm.Session, cond builder.Cond, reset *ProjectIntegration, alsoReset ...string) error {
	_, err := s.Where(cond).
		Cols(
			"next_sync_at",
			"claim_id",
			"claimed_until",
			"last_error",
			"consecutive_failures",
		).
		Cols(alsoReset...).
		NoAutoTime().
		Update(reset)
	return err
}

// trimCredential removes what was copied along with a token. Passwords can start or end with a space.
func (i *IntegrationAccount) trimCredential() {
	if _, isPassword := integrationProviders[i.Provider].(IntegrationCalendarProvider); !isPassword {
		i.Credential = strings.TrimSpace(i.Credential)
	}
}

func (i *IntegrationAccount) encryptCredential() (err error) {
	i.EncryptedCredential, err = utils.EncryptForStorage(integrationAccountCredentialPurpose, i.Credential)
	if errors.Is(err, utils.ErrNoPersistentSecret) {
		return ErrIntegrationCredentialNotStorable{}
	}
	i.Credential = ""
	return err
}

func (i *IntegrationAccount) decryptCredential() (string, error) {
	credential, err := utils.DecryptFromStorage(integrationAccountCredentialPurpose, i.EncryptedCredential)
	if err != nil {
		return "", &integrationSyncFailure{
			code: IntegrationErrorCredential,
			err:  err,
		}
	}
	return credential, nil
}
