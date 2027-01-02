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
	"context"
	"encoding/json"
	"time"

	"code.vikunja.io/api/pkg/config"
	"code.vikunja.io/api/pkg/db"
	"code.vikunja.io/api/pkg/log"
	"code.vikunja.io/api/pkg/modules/keyvalue"
	"code.vikunja.io/api/pkg/user"
	"code.vikunja.io/api/pkg/utils"
	"code.vikunja.io/api/pkg/web"

	"golang.org/x/oauth2"
	"xorm.io/xorm"
)

// Long enough to sign in with a second factor.
const integrationConnectTTL = 10 * time.Minute

// integrationConnectState remembers who started a sign-in. Otherwise someone could be lured into connecting
// their own account to a project of someone else.
type integrationConnectState struct {
	UserID        int64
	ProjectID     int64
	IntegrationID int64
	Provider      string
	Verifier      string
	// Config is what the user agreed to import, as JSON.
	Config string
}

func integrationConnectKey(state string) string {
	return "integration_connect_" + utils.Sha256Hex(state)
}

func getIntegrationOAuthProvider(name string) (IntegrationOAuthProvider, error) {
	provider, is := integrationProviders[name].(IntegrationOAuthProvider)
	if !is {
		return nil, ErrIntegrationNeedsNoSignIn{Provider: name}
	}
	return provider, nil
}

// StartConnect returns the url where the user signs in to the external service. Check CanConnect before.
func (p *ProjectIntegration) StartConnect(s *xorm.Session, a web.Auth) (authURL string, err error) {
	has, err := s.ID(p.ID).Get(p)
	if err != nil {
		return "", err
	}
	if !has {
		return "", ErrGenericForbidden{}
	}
	provider, err := getIntegrationOAuthProvider(p.Provider)
	if err != nil {
		return "", err
	}
	if !config.ServiceSecretIsPersistent() {
		// Better now than after signing in.
		return "", ErrIntegrationCredentialNotStorable{}
	}

	configJSON, err := json.Marshal(p.Config)
	if err != nil {
		return "", err
	}
	state, err := utils.CryptoRandomString(32)
	if err != nil {
		return "", err
	}
	verifier := oauth2.GenerateVerifier()
	err = keyvalue.PutWithTTL(integrationConnectKey(state), integrationConnectState{
		UserID:        a.GetID(),
		ProjectID:     p.ProjectID,
		IntegrationID: p.ID,
		Provider:      p.Provider,
		Verifier:      verifier,
		Config:        string(configJSON),
	}, integrationConnectTTL)
	if err != nil {
		return "", err
	}
	return provider.AuthURL(state, verifier), nil
}

// FinishIntegrationConnect saves the credential from a sign-in, and starts a sync. The user becomes the owner.
// It has its own transaction because the external service is contacted in between.
func FinishIntegrationConnect(ctx context.Context, a web.Auth, code string, state string) (*ProjectIntegration, error) {
	started := integrationConnectState{}
	exists, err := keyvalue.GetWithValue(integrationConnectKey(state), &started)
	if err != nil {
		return nil, err
	}
	if _, is := a.(*LinkSharing); is || !exists || started.UserID != a.GetID() {
		return nil, ErrInvalidIntegrationState{}
	}
	if err := keyvalue.Del(integrationConnectKey(state)); err != nil {
		return nil, err
	}

	provider, err := getIntegrationOAuthProvider(started.Provider)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(ctx, integrationFetchTimeout)
	defer cancel()
	credential, err := provider.ExchangeCode(ctx, code, started.Verifier)
	if err != nil {
		log.Errorf("[Project Integrations] Could not connect integration %d to %s: %s", started.IntegrationID, started.Provider, err)
		return nil, ErrIntegrationConnectFailed{Err: err}
	}

	s := db.NewSession()
	defer s.Close()

	integration := &ProjectIntegration{
		ID:        started.IntegrationID,
		ProjectID: started.ProjectID,
	}
	// Locks the row and stops a running sync. It has to be the first statement: SQLite refuses to write after
	// reading when someone else wrote in between, and the code only works once.
	_, err = s.ID(integration.ID).Cols("claim_id").NoAutoTime().Update(&ProjectIntegration{})
	if err != nil {
		return nil, err
	}
	// Access could have been revoked during the sign-in.
	can, err := integration.CanConnect(s, a)
	if err != nil {
		return nil, err
	}
	if !can {
		return nil, ErrGenericForbidden{}
	}
	if err := integration.connect(s, a, credential, started.Config); err != nil {
		return nil, err
	}
	return integration, s.Commit()
}

func (p *ProjectIntegration) connect(s *xorm.Session, a web.Auth, credential string, agreedConfig string) error {
	has, err := s.ID(p.ID).Get(p)
	if err != nil {
		return err
	}
	if !has {
		return ErrGenericForbidden{}
	}
	configJSON, err := json.Marshal(p.Config)
	if err != nil {
		return err
	}
	if string(configJSON) != agreedConfig {
		// Another member could have added the private events in the meantime.
		return ErrIntegrationChangedDuringSignIn{}
	}

	p.OwnerID = a.GetID()
	p.Credential = credential
	if err := p.encryptCredential(); err != nil {
		return err
	}
	// It could be another account than before.
	p.SyncCursor = ""
	p.resetSync()

	_, err = s.ID(p.ID).
		Cols(
			"encrypted_credential",
			"owner_id",
			"sync_cursor",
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
