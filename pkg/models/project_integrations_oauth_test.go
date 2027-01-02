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
	"errors"
	"testing"

	"code.vikunja.io/api/pkg/config"
	"code.vikunja.io/api/pkg/db"
	"code.vikunja.io/api/pkg/user"
	"code.vikunja.io/api/pkg/utils"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"xorm.io/xorm"
)

type testOAuthProvider struct {
	*testIntegrationProvider
	state    string
	verifier string
	exchange func(code string, verifier string) (string, error)
}

func (p *testOAuthProvider) AuthURL(state string, verifier string) string {
	p.state = state
	p.verifier = verifier
	return "https://example.com/login"
}

func (p *testOAuthProvider) ExchangeCode(_ context.Context, code string, verifier string) (string, error) {
	return p.exchange(code, verifier)
}

func setupOAuthIntegrationTest(t *testing.T) *testOAuthProvider {
	t.Helper()
	provider := &testOAuthProvider{
		testIntegrationProvider: setupIntegrationTest(t),
		exchange: func(code string, verifier string) (string, error) {
			return code + " " + verifier, nil
		},
	}
	// Integration 3 belongs to user 1, who can write to its project. The project belongs to user 6.
	allowMemberIntegrations(t, 10, true)
	inTestSession(t, func(s *xorm.Session) {
		_, err := s.ID(3).Cols("owner_id").Update(&ProjectIntegration{OwnerID: 1})
		require.NoError(t, err)
	})
	integrationProviders["test"] = provider
	return provider
}

func startTestConnect(t *testing.T, id int64, u *user.User) {
	t.Helper()
	inTestSession(t, func(s *xorm.Session) {
		url, err := (&ProjectIntegration{ID: id}).StartConnect(s, u)
		require.NoError(t, err)
		assert.Equal(t, "https://example.com/login", url)
	})
}

func TestIntegrationConnect(t *testing.T) {
	user1 := &user.User{ID: 1}
	projectOwner := &user.User{ID: 6}

	t.Run("normal", func(t *testing.T) {
		provider := setupOAuthIntegrationTest(t)
		inTestSession(t, func(s *xorm.Session) {
			_, err := s.ID(3).Cols("last_error").Update(&ProjectIntegration{LastError: IntegrationErrorAuth})
			require.NoError(t, err)
		})
		startTestConnect(t, 3, projectOwner)

		connected, err := FinishIntegrationConnect(context.Background(), projectOwner, "code", provider.state)

		require.NoError(t, err)
		assert.Equal(t, int64(10), connected.ProjectID)
		assert.True(t, connected.HasCredential)
		assert.Empty(t, connected.Credential)
		assert.Equal(t, projectOwner.ID, connected.Owner.ID)

		stored := getTestIntegration(t, 3)
		assert.Equal(t, projectOwner.ID, stored.OwnerID)
		assert.Empty(t, stored.LastError)
		assert.Empty(t, stored.SyncCursor)
		assert.Equal(t, map[string]any{"source": "write"}, stored.Config)
		credential, err := utils.DecryptFromStorage(integrationCredentialPurpose, stored.EncryptedCredential)
		require.NoError(t, err)
		assert.Equal(t, "code "+provider.verifier, credential)
	})
	t.Run("state works once", func(t *testing.T) {
		provider := setupOAuthIntegrationTest(t)
		startTestConnect(t, 1, user1)

		_, err := FinishIntegrationConnect(context.Background(), user1, "code", provider.state)
		require.NoError(t, err)
		_, err = FinishIntegrationConnect(context.Background(), user1, "code", provider.state)

		assert.True(t, IsErrInvalidIntegrationState(err))
	})
	t.Run("state of another user", func(t *testing.T) {
		provider := setupOAuthIntegrationTest(t)
		startTestConnect(t, 3, user1)

		// User 6 owns the project, but didn't start this.
		_, err := FinishIntegrationConnect(context.Background(), projectOwner, "code", provider.state)

		assert.True(t, IsErrInvalidIntegrationState(err))
		assert.Empty(t, getTestIntegration(t, 3).EncryptedCredential)
	})
	t.Run("link share with the id of the user", func(t *testing.T) {
		provider := setupOAuthIntegrationTest(t)
		startTestConnect(t, 1, user1)

		_, err := FinishIntegrationConnect(context.Background(), &LinkSharing{ID: 1}, "code", provider.state)

		assert.True(t, IsErrInvalidIntegrationState(err))
	})
	t.Run("access lost during the sign-in", func(t *testing.T) {
		provider := setupOAuthIntegrationTest(t)
		startTestConnect(t, 3, user1)
		provider.exchange = func(string, string) (string, error) {
			inTestSession(t, func(s *xorm.Session) {
				_, err := s.Where("project_id = 10 AND user_id = 1").Delete(&ProjectUser{})
				require.NoError(t, err)
			})
			return "credential", nil
		}

		_, err := FinishIntegrationConnect(context.Background(), user1, "code", provider.state)

		assert.True(t, IsErrGenericForbidden(err))
		assert.Empty(t, getTestIntegration(t, 3).EncryptedCredential)
	})
	t.Run("permission to add integrations taken back during the sign-in", func(t *testing.T) {
		provider := setupOAuthIntegrationTest(t)
		startTestConnect(t, 3, user1)
		allowMemberIntegrations(t, 10, false)

		_, err := FinishIntegrationConnect(context.Background(), user1, "code", provider.state)

		assert.True(t, IsErrGenericForbidden(err))
		assert.Empty(t, getTestIntegration(t, 3).EncryptedCredential)
	})
	t.Run("settings changed during the sign-in", func(t *testing.T) {
		provider := setupOAuthIntegrationTest(t)
		startTestConnect(t, 3, projectOwner)
		provider.exchange = func(string, string) (string, error) {
			inTestSession(t, func(s *xorm.Session) {
				require.NoError(t, (&ProjectIntegration{
					ID:        3,
					ProjectID: 10,
					Config: map[string]any{
						"source":          "write",
						"include_private": true,
					},
				}).Update(s, user1))
			})
			return "credential", nil
		}

		_, err := FinishIntegrationConnect(context.Background(), projectOwner, "code", provider.state)

		assert.True(t, IsErrIntegrationChangedDuringSignIn(err))
		stored := getTestIntegration(t, 3)
		assert.Empty(t, stored.EncryptedCredential)
		assert.Equal(t, user1.ID, stored.OwnerID)
	})
	t.Run("taken over by the project owner during the sign-in", func(t *testing.T) {
		provider := setupOAuthIntegrationTest(t)
		startTestConnect(t, 3, user1)
		inTestSession(t, func(s *xorm.Session) {
			require.NoError(t, (&ProjectIntegration{
				ID:        3,
				ProjectID: 10,
				Config:    map[string]any{"source": "changed"},
			}).Update(s, projectOwner))
		})

		_, err := FinishIntegrationConnect(context.Background(), user1, "code", provider.state)

		assert.True(t, IsErrGenericForbidden(err))
		stored := getTestIntegration(t, 3)
		assert.Empty(t, stored.EncryptedCredential)
		assert.Equal(t, projectOwner.ID, stored.OwnerID)
	})
	t.Run("interval changed during the sign-in", func(t *testing.T) {
		provider := setupOAuthIntegrationTest(t)
		startTestConnect(t, 3, user1)
		inTestSession(t, func(s *xorm.Session) {
			require.NoError(t, (&ProjectIntegration{
				ID:                  3,
				ProjectID:           10,
				Config:              map[string]any{"source": "write"},
				PollIntervalMinutes: 45,
			}).Update(s, projectOwner))
		})

		_, err := FinishIntegrationConnect(context.Background(), user1, "code", provider.state)
		require.NoError(t, err)
	})
	t.Run("rejected code", func(t *testing.T) {
		provider := setupOAuthIntegrationTest(t)
		startTestConnect(t, 1, user1)
		provider.exchange = func(string, string) (string, error) {
			return "", errors.New("rejected")
		}

		_, err := FinishIntegrationConnect(context.Background(), user1, "code", provider.state)

		assert.True(t, IsErrIntegrationConnectFailed(err))
		assert.Empty(t, getTestIntegration(t, 1).EncryptedCredential)
	})
	t.Run("provider without a sign-in", func(t *testing.T) {
		setupIntegrationTest(t)
		s := db.NewSession()
		defer s.Close()

		_, err := (&ProjectIntegration{ID: 1}).StartConnect(s, user1)

		assert.True(t, IsErrIntegrationNeedsNoSignIn(err))
	})
	t.Run("without a configured secret", func(t *testing.T) {
		setupOAuthIntegrationTest(t)
		config.ServiceSecret.Set("")
		s := db.NewSession()
		defer s.Close()

		_, err := (&ProjectIntegration{ID: 1}).StartConnect(s, user1)

		assert.True(t, IsErrIntegrationCredentialNotStorable(err))
	})
	t.Run("credentials can't be entered", func(t *testing.T) {
		setupOAuthIntegrationTest(t)
		s := db.NewSession()
		defer s.Close()

		err := (&ProjectIntegration{
			ProjectID:  1,
			Provider:   "test",
			Config:     map[string]any{"source": "new"},
			Credential: "token",
		}).Create(s, user1)

		var invalid ValidationHTTPError
		require.ErrorAs(t, err, &invalid)
		assert.Equal(t, []string{"credential"}, invalid.InvalidFields)
	})
}
