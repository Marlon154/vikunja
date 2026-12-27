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
	"strings"
	"testing"
	"time"

	"code.vikunja.io/api/pkg/config"
	"code.vikunja.io/api/pkg/db"
	"code.vikunja.io/api/pkg/user"
	"code.vikunja.io/api/pkg/web"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"xorm.io/builder"
	"xorm.io/xorm"
)

type testIntegrationProvider struct {
	fetch    func(req *IntegrationFetchRequest) (*IntegrationFetchResult, error)
	requests []*IntegrationFetchRequest
}

func (*testIntegrationProvider) Name() string {
	return "test"
}

func (*testIntegrationProvider) ValidateConfig(config map[string]any, hasCredential bool) error {
	if config["source"] == nil {
		return InvalidFieldError([]string{"config"})
	}
	if config["private"] == true && !hasCredential {
		return InvalidFieldError([]string{"credential"})
	}
	config["source"] = strings.TrimSpace(config["source"].(string))
	return nil
}

func (p *testIntegrationProvider) Fetch(_ context.Context, req *IntegrationFetchRequest) (*IntegrationFetchResult, error) {
	p.requests = append(p.requests, req)
	return p.fetch(req)
}

func setupIntegrationTest(t *testing.T) *testIntegrationProvider {
	t.Helper()
	db.LoadAndAssertFixtures(t)

	provider := &testIntegrationProvider{}
	require.NoError(t, RegisterIntegrationProvider(provider))
	generatedSecret := config.ServiceSecret.GetString()
	config.ServiceSecret.Set("configured-secret")
	t.Cleanup(func() {
		delete(integrationProviders, provider.Name())
		config.ServiceSecret.Set(generatedSecret)
	})
	return provider
}

func inTestSession(t *testing.T, run func(s *xorm.Session)) {
	t.Helper()
	s := db.NewSession()
	defer s.Close()
	run(s)
	require.NoError(t, s.Commit())
}

func getTestIntegration(t *testing.T, id int64) *ProjectIntegration {
	t.Helper()
	integration := &ProjectIntegration{}
	inTestSession(t, func(s *xorm.Session) {
		has, err := s.ID(id).Get(integration)
		require.NoError(t, err)
		require.True(t, has)
	})
	return integration
}

func TestRegisterIntegrationProvider(t *testing.T) {
	provider := setupIntegrationTest(t)

	require.Error(t, RegisterIntegrationProvider(provider))
}

func TestProjectIntegration_Create(t *testing.T) {
	u := &user.User{ID: 1}

	t.Run("normal", func(t *testing.T) {
		setupIntegrationTest(t)
		integration := &ProjectIntegration{
			ID:            1,
			ProjectID:     1,
			Provider:      "test",
			Config:        map[string]any{"source": "new"},
			Credential:    "secret-token",
			LastError:     IntegrationErrorAuth,
			OwnerID:       2,
			SyncCursor:    "client-cursor",
			HasCredential: false,
		}
		inTestSession(t, func(s *xorm.Session) {
			require.NoError(t, integration.Create(s, u))
		})

		assert.Empty(t, integration.Credential)
		assert.True(t, integration.HasCredential)
		assert.Equal(t, int64(1), integration.Owner.ID)

		stored := getTestIntegration(t, integration.ID)
		assert.NotEqual(t, int64(1), stored.ID)
		assert.Equal(t, map[string]any{"source": "new"}, stored.Config)
		assert.Equal(t, int64(1), stored.OwnerID)
		assert.Equal(t, int64(integrationDefaultPollMinutes), stored.PollIntervalMinutes)
		assert.Empty(t, stored.LastError)
		assert.Empty(t, stored.SyncCursor)
		assert.False(t, stored.NextSyncAt.IsZero())
		assert.NotEmpty(t, stored.EncryptedCredential)
		assert.NotContains(t, stored.EncryptedCredential, "secret-token")
	})
	t.Run("disabled is not scheduled", func(t *testing.T) {
		setupIntegrationTest(t)
		integration := &ProjectIntegration{
			ProjectID: 1,
			Provider:  "test",
			Config:    map[string]any{"source": "new"},
			Disabled:  true,
		}
		inTestSession(t, func(s *xorm.Session) {
			require.NoError(t, integration.Create(s, u))
		})

		assert.True(t, getTestIntegration(t, integration.ID).NextSyncAt.IsZero())
	})
	t.Run("credential without a configured secret", func(t *testing.T) {
		setupIntegrationTest(t)
		config.ServiceSecret.Set("")
		s := db.NewSession()
		defer s.Close()

		err := (&ProjectIntegration{
			ProjectID:  1,
			Provider:   "test",
			Config:     map[string]any{"source": "new"},
			Credential: "secret-token",
		}).Create(s, u)
		assert.True(t, IsErrIntegrationCredentialNotStorable(err))
	})
	t.Run("invalid", func(t *testing.T) {
		for name, integration := range map[string]*ProjectIntegration{
			"unknown provider": {
				Provider: "unknown",
				Config:   map[string]any{"source": "new"},
			},
			"invalid config": {
				Provider: "test",
			},
			"missing credential": {
				Provider: "test",
				Config: map[string]any{
					"source":  "new",
					"private": true,
				},
			},
			"interval too short": {
				Provider:            "test",
				Config:              map[string]any{"source": "new"},
				PollIntervalMinutes: 4,
			},
			"interval too long": {
				Provider:            "test",
				Config:              map[string]any{"source": "new"},
				PollIntervalMinutes: integrationMaxPollMinutes + 1,
			},
		} {
			t.Run(name, func(t *testing.T) {
				setupIntegrationTest(t)
				s := db.NewSession()
				defer s.Close()

				integration.ProjectID = 1
				var validationErr ValidationHTTPError
				require.ErrorAs(t, integration.Create(s, u), &validationErr)
			})
		}
	})
}

func TestProjectIntegration_ReadAll(t *testing.T) {
	setupIntegrationTest(t)
	s := db.NewSession()
	defer s.Close()

	t.Run("normal", func(t *testing.T) {
		result, count, total, err := (&ProjectIntegration{ProjectID: 10}).ReadAll(s, &user.User{ID: 1}, "", 1, 50)
		require.NoError(t, err)

		integrations, is := result.([]*ProjectIntegration)
		require.True(t, is)
		require.Len(t, integrations, 1)
		assert.Equal(t, 1, count)
		assert.Equal(t, int64(1), total)
		assert.Equal(t, int64(3), integrations[0].ID)
		assert.Equal(t, int64(6), integrations[0].Owner.ID)
		assert.False(t, integrations[0].HasCredential)
	})
	t.Run("only read access", func(t *testing.T) {
		_, _, _, err := (&ProjectIntegration{ProjectID: 9}).ReadAll(s, &user.User{ID: 1}, "", 1, 50)
		assert.True(t, IsErrGenericForbidden(err))
	})
}

func TestProjectIntegration_Update(t *testing.T) {
	owner := &user.User{ID: 6}
	member := &user.User{ID: 1}

	// Integration 3 with a credential of its owner, in the middle of a sync.
	setup := func(t *testing.T) *ProjectIntegration {
		t.Helper()
		setupIntegrationTest(t)
		integration := getTestIntegration(t, 3)
		integration.Credential = "token of the owner"
		require.NoError(t, integration.encryptCredential())
		integration.ClaimID = "running"
		integration.LastError = IntegrationErrorAuth
		inTestSession(t, func(s *xorm.Session) {
			_, err := s.ID(3).Cols("encrypted_credential", "claim_id", "last_error").Update(integration)
			require.NoError(t, err)
		})
		return integration
	}
	update := func(t *testing.T, a web.Auth, integration *ProjectIntegration) *ProjectIntegration {
		t.Helper()
		integration.ID = 3
		integration.ProjectID = 10
		inTestSession(t, func(s *xorm.Session) {
			require.NoError(t, integration.Update(s, a))
		})
		return getTestIntegration(t, 3)
	}

	t.Run("owner changes the config", func(t *testing.T) {
		before := setup(t)
		after := update(t, owner, &ProjectIntegration{
			Provider:            "other",
			Config:              map[string]any{"source": "changed"},
			PollIntervalMinutes: 30,
		})

		assert.Equal(t, "test", after.Provider)
		assert.Equal(t, map[string]any{"source": "changed"}, after.Config)
		assert.Equal(t, int64(30), after.PollIntervalMinutes)
		assert.Equal(t, before.EncryptedCredential, after.EncryptedCredential)
		assert.Equal(t, "fixture-cursor", after.SyncCursor)
		assert.Empty(t, after.ClaimID)
		assert.Empty(t, after.LastError)
		assert.True(t, after.NextSyncAt.Before(before.NextSyncAt))
	})
	t.Run("member changes the interval", func(t *testing.T) {
		before := setup(t)
		after := update(t, member, &ProjectIntegration{
			// The provider removes the space, so this is not a change.
			Config:              map[string]any{"source": "write "},
			PollIntervalMinutes: 30,
		})

		assert.Equal(t, owner.ID, after.OwnerID)
		assert.Equal(t, before.EncryptedCredential, after.EncryptedCredential)
		assert.Equal(t, "fixture-cursor", after.SyncCursor)
	})
	t.Run("member can't redirect the owner's credential", func(t *testing.T) {
		setup(t)
		after := update(t, member, &ProjectIntegration{
			Config: map[string]any{"source": "changed"},
		})

		assert.Equal(t, member.ID, after.OwnerID)
		assert.Empty(t, after.EncryptedCredential)
	})
	t.Run("member has to send their own credential if one is needed", func(t *testing.T) {
		setup(t)
		s := db.NewSession()
		defer s.Close()

		err := (&ProjectIntegration{
			ID:        3,
			ProjectID: 10,
			Config: map[string]any{
				"source":  "changed",
				"private": true,
			},
		}).Update(s, member)

		var validationErr ValidationHTTPError
		require.ErrorAs(t, err, &validationErr)
		assert.Equal(t, []string{"credential"}, validationErr.InvalidFields)
	})
	t.Run("member replaces the credential", func(t *testing.T) {
		before := setup(t)
		after := update(t, member, &ProjectIntegration{
			Config:     map[string]any{"source": "write"},
			Credential: "token of the member",
		})

		assert.Equal(t, member.ID, after.OwnerID)
		assert.NotEmpty(t, after.EncryptedCredential)
		assert.NotEqual(t, before.EncryptedCredential, after.EncryptedCredential)
		assert.Equal(t, "fixture-cursor", after.SyncCursor)
	})
	t.Run("disable", func(t *testing.T) {
		setup(t)
		after := update(t, owner, &ProjectIntegration{
			Config:   map[string]any{"source": "write"},
			Disabled: true,
		})

		assert.True(t, after.Disabled)
		assert.True(t, after.NextSyncAt.IsZero())
	})
}

func TestProjectIntegration_SyncNow(t *testing.T) {
	syncNow := func(t *testing.T, cols string, before *ProjectIntegration) (after *ProjectIntegration, err error) {
		t.Helper()
		setupIntegrationTest(t)
		inTestSession(t, func(s *xorm.Session) {
			_, updateErr := s.ID(1).Cols(cols).Update(before)
			require.NoError(t, updateErr)
			err = (&ProjectIntegration{ID: 1}).SyncNow(s)
		})
		return getTestIntegration(t, 1), err
	}

	t.Run("paused by an error", func(t *testing.T) {
		after, err := syncNow(t, "last_error", &ProjectIntegration{LastError: IntegrationErrorAuth})
		require.NoError(t, err)
		assert.WithinDuration(t, time.Now(), after.NextSyncAt, time.Minute)
		assert.Equal(t, "fixture-cursor", after.SyncCursor)
	})
	t.Run("rate limited", func(t *testing.T) {
		after, err := syncNow(t, "last_error", &ProjectIntegration{LastError: IntegrationErrorRateLimited})
		require.NoError(t, err)
		assert.Equal(t, 2099, after.NextSyncAt.Year())
	})
	t.Run("disabled", func(t *testing.T) {
		after, err := syncNow(t, "disabled", &ProjectIntegration{Disabled: true})
		var validationErr ValidationHTTPError
		require.ErrorAs(t, err, &validationErr)
		assert.Equal(t, 2099, after.NextSyncAt.Year())
	})
}

func TestProjectIntegration_Delete(t *testing.T) {
	setupIntegrationTest(t)
	inTestSession(t, func(s *xorm.Session) {
		require.NoError(t, (&ProjectIntegration{ID: 1}).Delete(s, &user.User{ID: 1}))
	})

	db.AssertMissing(t, "project_integrations", map[string]any{"id": 1})
	db.AssertMissing(t, "project_integration_items", map[string]any{"integration_id": 1})
	db.AssertExists(t, "project_integrations", map[string]any{"id": 3}, false)
	db.AssertExists(t, "project_integration_items", map[string]any{"integration_id": 3}, false)
	db.AssertExists(t, "tasks", map[string]any{"id": 1}, false)
}

func TestProjectIntegration_Permissions(t *testing.T) {
	// Fixture integrations 2, 3 and 4 are in projects shared to user 1 with read, write and admin permission.
	tests := []struct {
		name        string
		auth        web.Auth
		integration ProjectIntegration
		canCreate   bool
		canChange   bool
	}{
		{
			name: "project owner",
			auth: &user.User{ID: 1},
			integration: ProjectIntegration{
				ID:        1,
				ProjectID: 1,
			},
			canCreate: true,
			canChange: true,
		},
		{
			name: "read share",
			auth: &user.User{ID: 1},
			integration: ProjectIntegration{
				ID:        2,
				ProjectID: 9,
			},
		},
		{
			name: "write share",
			auth: &user.User{ID: 1},
			integration: ProjectIntegration{
				ID:        3,
				ProjectID: 10,
			},
			canCreate: true,
			canChange: true,
		},
		{
			name: "admin share",
			auth: &user.User{ID: 1},
			integration: ProjectIntegration{
				ID:        4,
				ProjectID: 11,
			},
			canCreate: true,
			canChange: true,
		},
		{
			name: "no access",
			auth: &user.User{ID: 13},
			integration: ProjectIntegration{
				ID:        1,
				ProjectID: 1,
			},
		},
		{
			name: "integration of another project",
			auth: &user.User{ID: 1},
			integration: ProjectIntegration{
				ID:        2,
				ProjectID: 1,
			},
			canCreate: true,
		},
		{
			name: "link share with write permission",
			auth: &LinkSharing{
				ID:         1,
				ProjectID:  1,
				Permission: PermissionWrite,
			},
			integration: ProjectIntegration{
				ID:        1,
				ProjectID: 1,
			},
		},
	}

	setupIntegrationTest(t)
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			s := db.NewSession()
			defer s.Close()

			canRead, _, err := tt.integration.CanRead(s, tt.auth)
			require.NoError(t, err)
			assert.Equal(t, tt.canCreate, canRead)
			canCreate, err := tt.integration.CanCreate(s, tt.auth)
			require.NoError(t, err)
			assert.Equal(t, tt.canCreate, canCreate)
			canUpdate, err := tt.integration.CanUpdate(s, tt.auth)
			require.NoError(t, err)
			assert.Equal(t, tt.canChange, canUpdate)
			canDelete, err := tt.integration.CanDelete(s, tt.auth)
			require.NoError(t, err)
			assert.Equal(t, tt.canChange, canDelete)
		})
	}

	t.Run("access through a team", func(t *testing.T) {
		s := db.NewSession()
		defer s.Close()

		// Team 6 of user 1 has write permission on project 13.
		canCreate, err := (&ProjectIntegration{ProjectID: 13}).CanCreate(s, &user.User{ID: 1})
		require.NoError(t, err)
		assert.True(t, canCreate)
	})
	t.Run("archived project", func(t *testing.T) {
		s := db.NewSession()
		defer s.Close()
		integration := &ProjectIntegration{ProjectID: 22}

		canRead, _, err := integration.CanRead(s, &user.User{ID: 1})
		require.NoError(t, err)
		assert.True(t, canRead)
		_, err = integration.CanCreate(s, &user.User{ID: 1})
		assert.True(t, IsErrProjectIsArchived(err))
	})
}

func TestProjectIntegration_Cleanup(t *testing.T) {
	assertDeleted := func(t *testing.T, integrationID int64) {
		t.Helper()
		db.AssertMissing(t, "project_integrations", map[string]any{"id": integrationID})
		db.AssertMissing(t, "project_integration_items", map[string]any{"integration_id": integrationID})
	}

	t.Run("owner lost access to the project", func(t *testing.T) {
		setupIntegrationTest(t)
		inTestSession(t, func(s *xorm.Session) {
			_, err := s.Where(builder.In("id", []int64{3, 4})).Cols("owner_id").Update(&ProjectIntegration{OwnerID: 1})
			require.NoError(t, err)
			_, err = s.Where("user_id = 1 AND project_id = 10").Delete(&ProjectUser{})
			require.NoError(t, err)
			require.NoError(t, cleanupAfterProjectAccessLoss(s, &user.User{ID: 6}, 1, []int64{10}, AccessLossCleanup{KeepWebhooks: true}))
		})

		assertDeleted(t, 3)
		db.AssertExists(t, "project_integrations", map[string]any{"id": 4}, false)
	})
	t.Run("owner deleted", func(t *testing.T) {
		setupIntegrationTest(t)
		inTestSession(t, func(s *xorm.Session) {
			_, err := s.ID(3).Cols("owner_id").Update(&ProjectIntegration{OwnerID: 1})
			require.NoError(t, err)
			require.NoError(t, DeleteUser(s, &user.User{ID: 1}))
		})

		assertDeleted(t, 3)
		db.AssertExists(t, "project_integrations", map[string]any{"id": 4}, false)
	})
	t.Run("project deleted permanently", func(t *testing.T) {
		setupIntegrationTest(t)
		inTestSession(t, func(s *xorm.Session) {
			require.NoError(t, hardDeleteProject(s, &Project{ID: 10}, &user.User{ID: 6}))
		})

		assertDeleted(t, 3)
		db.AssertExists(t, "project_integrations", map[string]any{"id": 1}, false)
	})
}

func TestIntegrationErrorCode(t *testing.T) {
	code, _ := integrationErrorCode(errors.New("database is gone"))
	assert.Equal(t, IntegrationErrorInternal, code)

	// Providers can't claim a cause which only the sync knows.
	code, _ = integrationErrorCode(&IntegrationFetchError{Code: IntegrationErrorOwnerAccess})
	assert.Equal(t, IntegrationErrorUnavailable, code)

	code, _ = integrationErrorCode(&IntegrationFetchError{Code: IntegrationErrorConfig})
	assert.Equal(t, IntegrationErrorConfig, code)
	code, _ = integrationErrorCode(&IntegrationFetchError{Code: IntegrationErrorHostNotAllowed})
	assert.Equal(t, IntegrationErrorHostNotAllowed, code)
}
