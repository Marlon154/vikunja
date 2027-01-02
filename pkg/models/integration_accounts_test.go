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
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"code.vikunja.io/api/pkg/config"
	"code.vikunja.io/api/pkg/db"
	"code.vikunja.io/api/pkg/user"
	"code.vikunja.io/api/pkg/utils"
	"code.vikunja.io/api/pkg/web"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"xorm.io/xorm"
)

// testIssueProvider has its repositories on servers, as server/name.
type testIssueProvider struct {
	testIntegrationProvider
	issues  []*IntegrationIssue
	fetched map[string]*ExternalTask
	access  []*IntegrationAccess
	filter  *IntegrationIssueFilter
	err     error
}

func (*testIssueProvider) Name() string {
	return "tracker"
}

func (*testIssueProvider) ValidateConfig(config map[string]any, hasCredential bool) error {
	name, _ := config["repository"].(string)
	config["repository"] = strings.TrimSpace(name)
	if !strings.Contains(name, "/") {
		return InvalidFieldError([]string{"config.repository"})
	}
	if !hasCredential {
		return InvalidFieldError([]string{"credential"})
	}
	return nil
}

func (*testIssueProvider) NormalizeServer(server string) (string, error) {
	if strings.Contains(server, "/") {
		return "", InvalidFieldError([]string{"server"})
	}
	return strings.ToLower(server), nil
}

func (*testIssueProvider) ServerOf(config map[string]any) (string, error) {
	server, _, _ := strings.Cut(config["repository"].(string), "/")
	return server, nil
}

func (p *testIssueProvider) ListRepositories(_ context.Context, access *IntegrationAccess) ([]string, error) {
	p.access = append(p.access, access)
	return []string{"one/garden"}, p.err
}

func (p *testIssueProvider) ListIssues(_ context.Context, access *IntegrationAccess, filter *IntegrationIssueFilter) (*IntegrationIssuePage, error) {
	p.access = append(p.access, access)
	p.filter = filter
	if p.err != nil {
		return nil, p.err
	}
	return &IntegrationIssuePage{
		Issues:  p.issues,
		Total:   int64(len(p.issues)),
		PerPage: 50,
	}, nil
}

func (p *testIssueProvider) FetchIssue(_ context.Context, _ *IntegrationAccess, repository string, number int64) (*ExternalTask, time.Time, error) {
	task := p.fetched[repository+"#"+strconv.FormatInt(number, 10)]
	if task == nil {
		return nil, time.Time{}, &IntegrationFetchError{Code: IntegrationErrorNotFound}
	}
	return task, time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC), nil
}

func (*testIssueProvider) CursorSince(config map[string]any, fetchedAt time.Time) (string, error) {
	return config["repository"].(string) + " since " + fetchedAt.Format(time.DateOnly), nil
}

// testCalendarProvider has its calendars on servers, as server/name.
type testCalendarProvider struct {
	testIntegrationProvider
	access    *IntegrationAccess
	calendars []string
	err       error
}

func (*testCalendarProvider) Name() string {
	return "calendar"
}

func (*testCalendarProvider) ValidateConfig(_ map[string]any, hasCredential bool) error {
	if !hasCredential {
		return InvalidFieldError([]string{"credential"})
	}
	return nil
}

func (*testCalendarProvider) NormalizeServer(server string) (string, error) {
	return strings.ToLower(server), nil
}

func (*testCalendarProvider) ServerOf(config map[string]any) (string, error) {
	server, _, _ := strings.Cut(config["url"].(string), "/")
	return server, nil
}

func (*testCalendarProvider) ValidateUsername(username string) error {
	if username == "" {
		return InvalidFieldError([]string{"username"})
	}
	return nil
}

func (*testCalendarProvider) BelongsToAccount(config map[string]any, access *IntegrationAccess) (bool, error) {
	server, _, _ := strings.Cut(config["url"].(string), "/")
	isKnown := server == access.Server || slices.Contains(access.CalendarServers, config["url"].(string))
	return isKnown && config["username"] == access.Username, nil
}

func (p *testCalendarProvider) ListCalendars(_ context.Context, access *IntegrationAccess) ([]*IntegrationCalendar, error) {
	p.access = access
	calendars := []*IntegrationCalendar{}
	for _, address := range p.calendars {
		calendars = append(calendars, &IntegrationCalendar{URL: address})
	}
	return calendars, p.err
}

func setupCalendarProviderTest(t *testing.T) *testCalendarProvider {
	t.Helper()
	setupIntegrationTest(t)
	provider := &testCalendarProvider{}
	require.NoError(t, RegisterIntegrationProvider(provider))
	t.Cleanup(func() {
		delete(integrationProviders, provider.Name())
	})
	return provider
}

func createTestCalendarAccount(t *testing.T, userID int64) *IntegrationAccount {
	t.Helper()
	account := &IntegrationAccount{
		Provider:   "calendar",
		Server:     "one",
		Username:   " alice ",
		Credential: " pass word ",
	}
	inTestSession(t, func(s *xorm.Session) {
		require.NoError(t, account.Create(s, &user.User{ID: userID}))
	})
	return account
}

func setupIssueProviderTest(t *testing.T) *testIssueProvider {
	t.Helper()
	setupIntegrationTest(t)
	provider := &testIssueProvider{}
	require.NoError(t, RegisterIntegrationProvider(provider))
	t.Cleanup(func() {
		delete(integrationProviders, provider.Name())
	})
	return provider
}

func createTestAccount(t *testing.T, userID int64, server string) *IntegrationAccount {
	t.Helper()
	account := &IntegrationAccount{
		Provider:   "tracker",
		Server:     server,
		Credential: "token for " + server,
	}
	inTestSession(t, func(s *xorm.Session) {
		require.NoError(t, account.Create(s, &user.User{ID: userID}))
	})
	return account
}

func getTestAccount(t *testing.T, id int64) *IntegrationAccount {
	t.Helper()
	account := &IntegrationAccount{}
	inTestSession(t, func(s *xorm.Session) {
		has, err := s.ID(id).Get(account)
		require.NoError(t, err)
		require.True(t, has)
	})
	return account
}

func TestIntegrationAccount_Create(t *testing.T) {
	u := &user.User{ID: 1}

	t.Run("normal", func(t *testing.T) {
		setupIssueProviderTest(t)
		account := &IntegrationAccount{
			ID:         1,
			Provider:   "tracker",
			Server:     "One",
			Title:      " Private ",
			Username:   "alice",
			Credential: " secret-token ",
			UserID:     2,
		}
		inTestSession(t, func(s *xorm.Session) {
			require.NoError(t, account.Create(s, u))
		})

		encoded, err := json.Marshal(account)
		require.NoError(t, err)
		assert.NotContains(t, string(encoded), "secret-token")
		assert.NotContains(t, string(encoded), account.EncryptedCredential)

		stored := getTestAccount(t, account.ID)
		assert.NotEqual(t, int64(1), stored.ID)
		assert.Equal(t, int64(1), stored.UserID)
		assert.Equal(t, "one", stored.Server)
		assert.Empty(t, stored.Username, "only calendars need it")
		assert.Equal(t, "Private", stored.Title)
		assert.NotContains(t, stored.EncryptedCredential, "secret-token")
		credential, err := stored.decryptCredential()
		require.NoError(t, err)
		assert.Equal(t, "secret-token", credential)
	})
	t.Run("calendar", func(t *testing.T) {
		setupCalendarProviderTest(t)
		stored := getTestAccount(t, createTestCalendarAccount(t, 1).ID)
		assert.Equal(t, "alice", stored.Username)
		credential, err := stored.decryptCredential()
		require.NoError(t, err)
		assert.Equal(t, " pass word ", credential, "spaces can be part of a password")
	})
	t.Run("calendar without a username", func(t *testing.T) {
		setupCalendarProviderTest(t)
		s := db.NewSession()
		defer s.Close()

		var validationErr ValidationHTTPError
		require.ErrorAs(t, (&IntegrationAccount{
			Provider:   "calendar",
			Server:     "one",
			Credential: "password",
		}).Create(s, u), &validationErr)
		assert.Equal(t, []string{"username"}, validationErr.InvalidFields)
	})
	t.Run("without a configured secret", func(t *testing.T) {
		setupIssueProviderTest(t)
		config.ServiceSecret.Set("")
		s := db.NewSession()
		defer s.Close()

		err := (&IntegrationAccount{
			Provider:   "tracker",
			Server:     "one",
			Credential: "secret-token",
		}).Create(s, u)
		assert.True(t, IsErrIntegrationCredentialNotStorable(err))
	})
	for name, tt := range map[string]struct {
		account *IntegrationAccount
		field   string
	}{
		"unknown provider": {
			account: &IntegrationAccount{
				Provider:   "unknown",
				Credential: "token",
			},
			field: "provider",
		},
		"provider without issues": {
			account: &IntegrationAccount{
				Provider:   "test",
				Credential: "token",
			},
			field: "provider",
		},
		"invalid server": {
			account: &IntegrationAccount{
				Provider:   "tracker",
				Server:     "one/two",
				Credential: "token",
			},
			field: "server",
		},
		"no credential": {
			account: &IntegrationAccount{
				Provider:   "tracker",
				Server:     "one",
				Credential: " ",
			},
			field: "credential",
		},
	} {
		t.Run(name, func(t *testing.T) {
			setupIssueProviderTest(t)
			s := db.NewSession()
			defer s.Close()

			var validationErr ValidationHTTPError
			require.ErrorAs(t, tt.account.Create(s, u), &validationErr)
			assert.Equal(t, []string{tt.field}, validationErr.InvalidFields)
		})
	}
}

func TestIntegrationAccount_ReadAll(t *testing.T) {
	db.LoadAndAssertFixtures(t)
	s := db.NewSession()
	defer s.Close()

	result, count, total, err := (&IntegrationAccount{}).ReadAll(s, &user.User{ID: 1}, "", 1, 50)
	require.NoError(t, err)

	accounts, is := result.([]*IntegrationAccount)
	require.True(t, is)
	require.Len(t, accounts, 1)
	assert.Equal(t, int64(1), accounts[0].ID)
	assert.Equal(t, 1, count)
	assert.Equal(t, int64(1), total)

	_, _, _, err = (&IntegrationAccount{}).ReadAll(s, &LinkSharing{ID: 1}, "", 1, 50)
	require.Error(t, err)
}

// createAccountIntegration returns an integration of user 1 in project 1, which is paused because of a wrong token.
func createAccountIntegration(t *testing.T, account *IntegrationAccount) *ProjectIntegration {
	t.Helper()
	integration := &ProjectIntegration{
		ProjectID: 1,
		Provider:  "tracker",
		Config:    map[string]any{"repository": account.Server + "/garden"},
		AccountID: account.ID,
	}
	inTestSession(t, func(s *xorm.Session) {
		require.NoError(t, integration.Create(s, &user.User{ID: 1}))
		_, err := s.ID(integration.ID).
			Cols("next_sync_at", "last_error").
			Update(&ProjectIntegration{LastError: IntegrationErrorAuth})
		require.NoError(t, err)
	})
	return integration
}

func TestIntegrationAccount_Update(t *testing.T) {
	update := func(t *testing.T, credential string) (before *IntegrationAccount, after *IntegrationAccount, integration *ProjectIntegration) {
		t.Helper()
		setupIssueProviderTest(t)
		before = getTestAccount(t, createTestAccount(t, 1, "one").ID)
		id := createAccountIntegration(t, before).ID
		inTestSession(t, func(s *xorm.Session) {
			require.NoError(t, (&IntegrationAccount{
				ID:         before.ID,
				Provider:   "other",
				Server:     "evil",
				Title:      "Changed",
				Credential: credential,
			}).Update(s, &user.User{ID: 1}))
		})
		return before, getTestAccount(t, before.ID), getTestIntegration(t, id)
	}

	t.Run("title", func(t *testing.T) {
		before, after, integration := update(t, "")

		assert.Equal(t, "Changed", after.Title)
		assert.Equal(t, "tracker", after.Provider)
		assert.Equal(t, "one", after.Server, "otherwise the credential could be read by sending it elsewhere")
		assert.Equal(t, before.EncryptedCredential, after.EncryptedCredential)
		assert.Equal(t, IntegrationErrorAuth, integration.LastError)
		assert.True(t, integration.NextSyncAt.IsZero())
	})
	t.Run("credential", func(t *testing.T) {
		_, after, integration := update(t, "new token")

		credential, err := after.decryptCredential()
		require.NoError(t, err)
		assert.Equal(t, "new token", credential)
		assert.Empty(t, integration.LastError)
		assert.WithinDuration(t, time.Now(), integration.NextSyncAt, time.Minute)
	})
	t.Run("calendar", func(t *testing.T) {
		setupCalendarProviderTest(t)
		id := createTestCalendarAccount(t, 1).ID
		inTestSession(t, func(s *xorm.Session) {
			require.NoError(t, (&IntegrationAccount{
				ID:         id,
				Username:   "bob",
				Credential: "new password ",
			}).Update(s, &user.User{ID: 1}))
		})

		after := getTestAccount(t, id)
		assert.Equal(t, "alice", after.Username, "integrations have the same one in their config")
		credential, err := after.decryptCredential()
		require.NoError(t, err)
		assert.Equal(t, "new password ", credential)
	})
}

func TestListIntegrationCalendars(t *testing.T) {
	u := &user.User{ID: 1}

	t.Run("normal", func(t *testing.T) {
		provider := setupCalendarProviderTest(t)
		provider.calendars = []string{"one/work"}
		calendars, err := ListIntegrationCalendars(context.Background(), u, createTestCalendarAccount(t, 1).ID)
		require.NoError(t, err)
		require.Len(t, calendars, 1)
		assert.Equal(t, "one/work", calendars[0].URL)
		assert.Equal(t, &IntegrationAccess{
			Server:     "one",
			Username:   "alice",
			Credential: " pass word ",
		}, provider.access)
	})
	t.Run("remembers where the calendars are", func(t *testing.T) {
		provider := setupCalendarProviderTest(t)
		id := createTestCalendarAccount(t, 1).ID
		other := createTestCalendarAccount(t, 1).ID
		before := getTestAccount(t, id)
		for _, tt := range []struct {
			calendars []string
			servers   []string
		}{
			{
				calendars: []string{"https://b.test/1/", "https://a.test:8443/2/", "https://b.test/3/"},
				servers:   []string{"https://a.test:8443", "https://b.test"},
			},
			{
				calendars: []string{"https://b.test/1/"},
				servers:   []string{"https://b.test"},
			},
			{
				servers: []string{},
			},
		} {
			provider.calendars = tt.calendars
			_, err := ListIntegrationCalendars(context.Background(), u, id)
			require.NoError(t, err)
			after := getTestAccount(t, id)
			assert.Equal(t, tt.servers, after.CalendarServers)
			assert.Equal(t, before.Updated, after.Updated)
			assert.Equal(t, before.EncryptedCredential, after.EncryptedCredential)
		}
		assert.Empty(t, getTestAccount(t, other).CalendarServers)
	})
	t.Run("account of someone else", func(t *testing.T) {
		provider := setupCalendarProviderTest(t)
		id := createTestCalendarAccount(t, 6).ID
		_, err := ListIntegrationCalendars(context.Background(), u, id)
		assert.True(t, IsErrIntegrationAccountDoesNotExist(err))
		_, err = ListIntegrationCalendars(context.Background(), &LinkSharing{ID: 6}, id)
		require.Error(t, err)
		assert.Nil(t, provider.access)
	})
	t.Run("account without calendars", func(t *testing.T) {
		setupIssueProviderTest(t)
		_, err := ListIntegrationCalendars(context.Background(), u, createTestAccount(t, 1, "one").ID)
		var validationErr ValidationHTTPError
		require.ErrorAs(t, err, &validationErr)
	})
	t.Run("account without issues", func(t *testing.T) {
		setupCalendarProviderTest(t)
		_, err := ListIntegrationRepositories(context.Background(), u, createTestCalendarAccount(t, 1).ID)
		var validationErr ValidationHTTPError
		require.ErrorAs(t, err, &validationErr)
	})
	t.Run("rejected password", func(t *testing.T) {
		provider := setupCalendarProviderTest(t)
		provider.err = &IntegrationFetchError{Code: IntegrationErrorAuth}
		_, err := ListIntegrationCalendars(context.Background(), u, createTestCalendarAccount(t, 1).ID)
		var failed ErrIntegrationRequestFailed
		require.ErrorAs(t, err, &failed)
		assert.Equal(t, IntegrationErrorAuth, failed.Reason)
	})
}

func TestProjectIntegration_CreateWithCalendarAccount(t *testing.T) {
	create := func(t *testing.T, accountID int64, calendar string, username string) (*ProjectIntegration, error) {
		t.Helper()
		s := db.NewSession()
		defer s.Close()
		integration := &ProjectIntegration{
			ProjectID: 1,
			Provider:  "calendar",
			Config: map[string]any{
				"url":      calendar,
				"username": username,
			},
			AccountID: accountID,
		}
		if err := integration.Create(s, &user.User{ID: 1}); err != nil {
			return nil, err
		}
		return integration, s.Commit()
	}

	t.Run("normal", func(t *testing.T) {
		provider := setupCalendarProviderTest(t)
		provider.fetch = serveExternalTasks()
		integration, err := create(t, createTestCalendarAccount(t, 1).ID, "one/work", "alice")
		require.NoError(t, err)

		stored := syncTestIntegration(t, integration.ID)
		assert.Empty(t, stored.LastError)
		require.Len(t, provider.requests, 1)
		assert.Equal(t, " pass word ", provider.requests[0].Credential)
	})
	t.Run("server which was found with the account", func(t *testing.T) {
		provider := setupCalendarProviderTest(t)
		provider.calendars = []string{"https://two.test"}
		id := createTestCalendarAccount(t, 1).ID
		_, err := create(t, id, "https://two.test", "alice")
		var validationErr ValidationHTTPError
		require.ErrorAs(t, err, &validationErr, "the server did not name it yet")

		_, err = ListIntegrationCalendars(context.Background(), &user.User{ID: 1}, id)
		require.NoError(t, err)
		_, err = create(t, id, "https://two.test", "alice")
		require.NoError(t, err)
	})
	t.Run("invalid", func(t *testing.T) {
		setupCalendarProviderTest(t)
		own := createTestCalendarAccount(t, 1).ID
		foreign := createTestCalendarAccount(t, 6).ID
		for name, tt := range map[string]struct {
			accountID int64
			calendar  string
			username  string
		}{
			"account of someone else": {
				accountID: foreign,
				calendar:  "one/work",
				username:  "alice",
			},
			"another server": {
				accountID: own,
				calendar:  "evil/work",
				username:  "alice",
			},
			"another username": {
				accountID: own,
				calendar:  "one/work",
				username:  "bob",
			},
		} {
			t.Run(name, func(t *testing.T) {
				_, err := create(t, tt.accountID, tt.calendar, tt.username)
				var validationErr ValidationHTTPError
				require.ErrorAs(t, err, &validationErr)
				assert.Equal(t, []string{"account_id"}, validationErr.InvalidFields)
			})
		}
	})
}

func TestIntegrationAccount_Delete(t *testing.T) {
	setupIssueProviderTest(t)
	account := createTestAccount(t, 1, "one")
	other := createTestAccount(t, 1, "two")
	integrationID := createAccountIntegration(t, account).ID
	otherID := createAccountIntegration(t, other).ID
	inTestSession(t, func(s *xorm.Session) {
		_, err := s.In("id", []int64{integrationID, otherID}).
			Cols("next_sync_at", "last_error").
			Update(&ProjectIntegration{NextSyncAt: time.Now()})
		require.NoError(t, err)
		require.NoError(t, account.Delete(s, &user.User{ID: 1}))
	})

	db.AssertMissing(t, "integration_accounts", map[string]any{"id": account.ID})
	db.AssertExists(t, "integration_accounts", map[string]any{"id": other.ID}, false)
	integration := getTestIntegration(t, integrationID)
	assert.Zero(t, integration.AccountID)
	assert.Equal(t, IntegrationErrorAuth, integration.LastError)
	assert.True(t, integration.NextSyncAt.IsZero())
	integration = getTestIntegration(t, otherID)
	assert.Equal(t, other.ID, integration.AccountID)
	assert.Empty(t, integration.LastError)
	assert.False(t, integration.NextSyncAt.IsZero())
}

func TestIntegrationAccount_Permissions(t *testing.T) {
	db.LoadAndAssertFixtures(t)
	s := db.NewSession()
	defer s.Close()

	for name, tt := range map[string]struct {
		auth      web.Auth
		accountID int64
		canCreate bool
		canChange bool
		missing   bool
	}{
		"owner": {
			auth:      &user.User{ID: 1},
			accountID: 1,
			canCreate: true,
			canChange: true,
		},
		"account of someone else": {
			auth:      &user.User{ID: 1},
			accountID: 2,
			canCreate: true,
			missing:   true,
		},
		"unknown account": {
			auth:      &user.User{ID: 1},
			accountID: 9999,
			canCreate: true,
			missing:   true,
		},
		"link share with the id of the owner": {
			auth: &LinkSharing{
				ID:         1,
				Permission: PermissionAdmin,
			},
			accountID: 1,
		},
	} {
		t.Run(name, func(t *testing.T) {
			can, err := (&IntegrationAccount{}).CanCreate(s, tt.auth)
			require.NoError(t, err)
			assert.Equal(t, tt.canCreate, can)

			for _, check := range []func(*xorm.Session, web.Auth) (bool, error){
				(&IntegrationAccount{ID: tt.accountID}).CanUpdate,
				(&IntegrationAccount{ID: tt.accountID}).CanDelete,
			} {
				can, err = check(s, tt.auth)
				assert.Equal(t, tt.missing, IsErrIntegrationAccountDoesNotExist(err))
				if !tt.missing {
					require.NoError(t, err)
				}
				assert.Equal(t, tt.canChange, can)
			}
		})
	}
}

func TestIntegrationAccount_UserDeleted(t *testing.T) {
	db.LoadAndAssertFixtures(t)
	inTestSession(t, func(s *xorm.Session) {
		require.NoError(t, DeleteUser(s, &user.User{ID: 1}))
	})

	db.AssertMissing(t, "integration_accounts", map[string]any{"user_id": 1})
	db.AssertExists(t, "integration_accounts", map[string]any{"user_id": 6}, false)
}

func TestProjectIntegration_CreateWithAccount(t *testing.T) {
	create := func(t *testing.T, integration *ProjectIntegration) error {
		t.Helper()
		s := db.NewSession()
		defer s.Close()
		integration.ProjectID = 1
		if err := integration.Create(s, &user.User{ID: 1}); err != nil {
			return err
		}
		return s.Commit()
	}

	t.Run("normal", func(t *testing.T) {
		provider := setupIssueProviderTest(t)
		provider.fetch = serveExternalTasks()
		account := createTestAccount(t, 1, "one")
		integration := &ProjectIntegration{
			Provider:     "tracker",
			Config:       map[string]any{"repository": "one/garden"},
			AccountID:    account.ID,
			OnlySelected: true,
		}
		require.NoError(t, create(t, integration))
		assert.True(t, integration.HasCredential)

		stored := syncTestIntegration(t, integration.ID)
		assert.Equal(t, account.ID, stored.AccountID)
		assert.False(t, stored.OnlySelected, "clients can't set it")
		assert.Empty(t, stored.LastError)
		require.Len(t, provider.requests, 1)
		assert.Equal(t, "token for one", provider.requests[0].Credential)
	})
	t.Run("invalid", func(t *testing.T) {
		setupIssueProviderTest(t)
		account := createTestAccount(t, 1, "one")
		foreign := createTestAccount(t, 6, "one")
		for name, integration := range map[string]*ProjectIntegration{
			"account of someone else": {
				Provider:  "tracker",
				Config:    map[string]any{"repository": "one/garden"},
				AccountID: foreign.ID,
			},
			"repository on another server": {
				Provider:  "tracker",
				Config:    map[string]any{"repository": "evil/garden"},
				AccountID: account.ID,
			},
			"another provider": {
				Provider:  "test",
				Config:    map[string]any{"source": "one"},
				AccountID: account.ID,
			},
			"account and credential": {
				Provider:   "tracker",
				Config:     map[string]any{"repository": "one/garden"},
				AccountID:  account.ID,
				Credential: "token",
			},
		} {
			t.Run(name, func(t *testing.T) {
				var validationErr ValidationHTTPError
				require.ErrorAs(t, create(t, integration), &validationErr)
				assert.Equal(t, []string{"account_id"}, validationErr.InvalidFields)
			})
		}
	})
}

func TestProjectIntegration_UpdateServer(t *testing.T) {
	u := &user.User{ID: 1}
	setup := func(t *testing.T) *ProjectIntegration {
		t.Helper()
		setupIssueProviderTest(t)
		integration := &ProjectIntegration{
			ProjectID:  1,
			Provider:   "tracker",
			Config:     map[string]any{"repository": "one/garden"},
			Credential: "token",
		}
		inTestSession(t, func(s *xorm.Session) {
			require.NoError(t, integration.Create(s, u))
		})
		return getTestIntegration(t, integration.ID)
	}
	update := func(t *testing.T, id int64, repository string, credential string) error {
		t.Helper()
		s := db.NewSession()
		defer s.Close()
		if err := (&ProjectIntegration{
			ID:         id,
			ProjectID:  1,
			Config:     map[string]any{"repository": repository},
			Credential: credential,
		}).Update(s, u); err != nil {
			return err
		}
		return s.Commit()
	}

	t.Run("same server", func(t *testing.T) {
		before := setup(t)
		require.NoError(t, update(t, before.ID, "one/house", ""))
		after := getTestIntegration(t, before.ID)
		assert.Equal(t, "one/house", after.Config["repository"])
		assert.Equal(t, before.EncryptedCredential, after.EncryptedCredential)
	})
	t.Run("owner can't send the saved credential to another server", func(t *testing.T) {
		before := setup(t)
		err := update(t, before.ID, "evil/garden", "")
		var validationErr ValidationHTTPError
		require.ErrorAs(t, err, &validationErr)
		assert.Equal(t, []string{"credential"}, validationErr.InvalidFields)
		after := getTestIntegration(t, before.ID)
		assert.Equal(t, before.Config, after.Config)
		assert.Equal(t, before.EncryptedCredential, after.EncryptedCredential)
	})
	t.Run("another server with a new credential", func(t *testing.T) {
		before := setup(t)
		require.NoError(t, update(t, before.ID, "two/garden", "other token"))
		after := getTestIntegration(t, before.ID)
		assert.Equal(t, "two/garden", after.Config["repository"])
		credential, err := utils.DecryptFromStorage(integrationCredentialPurpose, after.EncryptedCredential)
		require.NoError(t, err)
		assert.Equal(t, "other token", credential)
	})
}

func TestProjectIntegration_UpdateWithAccount(t *testing.T) {
	// The integration belongs to user 1, who may add some to the project of user 6.
	const ownerID, projectOwnerID = 1, 6

	setup := func(t *testing.T, onlySelected bool) *ProjectIntegration {
		t.Helper()
		setupIssueProviderTest(t)
		allowMemberIntegrations(t, 10, true)
		integration := &ProjectIntegration{
			ProjectID:    10,
			Provider:     "tracker",
			Config:       map[string]any{"repository": "one/garden"},
			AccountID:    createTestAccount(t, ownerID, "one").ID,
			OnlySelected: onlySelected,
		}
		inTestSession(t, func(s *xorm.Session) {
			require.NoError(t, integration.create(s, &user.User{ID: ownerID}))
		})
		return integration
	}
	update := func(t *testing.T, userID int64, id int64, changed *ProjectIntegration) (*ProjectIntegration, error) {
		t.Helper()
		s := db.NewSession()
		defer s.Close()
		changed.ID = id
		changed.ProjectID = 10
		if err := changed.Update(s, &user.User{ID: userID}); err != nil {
			return nil, err
		}
		require.NoError(t, s.Commit())
		return getTestIntegration(t, id), nil
	}

	t.Run("keeps the account", func(t *testing.T) {
		for name, accountID := range map[string]func(*ProjectIntegration) int64{
			"left out":  func(*ProjectIntegration) int64 { return 0 },
			"sent back": func(p *ProjectIntegration) int64 { return p.AccountID },
		} {
			t.Run(name, func(t *testing.T) {
				before := setup(t, false)
				after, err := update(t, projectOwnerID, before.ID, &ProjectIntegration{
					Config:              map[string]any{"repository": "one/garden"},
					AccountID:           accountID(before),
					PollIntervalMinutes: 30,
				})
				require.NoError(t, err)
				assert.Equal(t, before.AccountID, after.AccountID)
				assert.Equal(t, int64(ownerID), after.OwnerID)
				assert.Equal(t, int64(30), after.PollIntervalMinutes)
			})
		}
	})
	t.Run("project owner can't redirect the owner's account", func(t *testing.T) {
		before := setup(t, false)
		_, err := update(t, projectOwnerID, before.ID, &ProjectIntegration{
			Config:    map[string]any{"repository": "one/other"},
			AccountID: before.AccountID,
		})
		var validationErr ValidationHTTPError
		require.ErrorAs(t, err, &validationErr)
		assert.Equal(t, []string{"credential"}, validationErr.InvalidFields)
	})
	t.Run("project owner uses their own account", func(t *testing.T) {
		before := setup(t, false)
		account := createTestAccount(t, projectOwnerID, "one")
		after, err := update(t, projectOwnerID, before.ID, &ProjectIntegration{
			Config:    map[string]any{"repository": "one/garden"},
			AccountID: account.ID,
		})
		require.NoError(t, err)
		assert.Equal(t, account.ID, after.AccountID)
		assert.Equal(t, int64(projectOwnerID), after.OwnerID)
	})
	t.Run("credential replaces the account", func(t *testing.T) {
		before := setup(t, false)
		after, err := update(t, ownerID, before.ID, &ProjectIntegration{
			Config:     map[string]any{"repository": "one/garden"},
			AccountID:  before.AccountID,
			Credential: "token",
		})
		require.NoError(t, err)
		assert.Zero(t, after.AccountID)
		assert.NotEmpty(t, after.EncryptedCredential)
	})
	t.Run("account replaces the credential", func(t *testing.T) {
		before := setup(t, false)
		accountID := before.AccountID
		_, err := update(t, ownerID, before.ID, &ProjectIntegration{
			Config:     map[string]any{"repository": "one/garden"},
			Credential: "token",
		})
		require.NoError(t, err)
		after, err := update(t, ownerID, before.ID, &ProjectIntegration{
			Config:    map[string]any{"repository": "one/garden"},
			AccountID: accountID,
		})
		require.NoError(t, err)
		assert.Equal(t, accountID, after.AccountID)
		assert.Empty(t, after.EncryptedCredential)
	})
	t.Run("selected issues", func(t *testing.T) {
		before := setup(t, true)
		after, err := update(t, ownerID, before.ID, &ProjectIntegration{
			Config:              map[string]any{"repository": "one/garden"},
			PollIntervalMinutes: 30,
		})
		require.NoError(t, err)
		assert.True(t, after.OnlySelected)
		assert.Equal(t, int64(30), after.PollIntervalMinutes)

		_, err = update(t, ownerID, before.ID, &ProjectIntegration{
			Config: map[string]any{"repository": "one/other"},
		})
		var validationErr ValidationHTTPError
		require.ErrorAs(t, err, &validationErr)
		assert.Equal(t, []string{"config"}, validationErr.InvalidFields)
	})
}
