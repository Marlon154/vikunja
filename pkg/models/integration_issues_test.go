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
	"testing"
	"time"

	"code.vikunja.io/api/pkg/db"
	"code.vikunja.io/api/pkg/user"
	"code.vikunja.io/api/pkg/web"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"xorm.io/builder"
	"xorm.io/xorm"
)

func testIssue(repository string, number int64) *IntegrationIssue {
	return &IntegrationIssue{
		Repository: repository,
		Number:     number,
	}
}

func setupIssueImportTest(t *testing.T) (*testIssueProvider, *IntegrationAccount) {
	t.Helper()
	provider := setupIssueProviderTest(t)
	provider.fetched = map[string]*ExternalTask{
		"one/garden#1": {
			ID:    "g1",
			Title: "Water the plants",
		},
		"one/garden#2": {
			ID:    "g2",
			Title: "Cut the tree",
		},
		"one/garden#3": {
			ID:    "g3",
			Title: "Closed",
			Done:  true,
		},
		"one/house#1": {
			ID:    "h1",
			Title: "Fix the roof",
		},
	}
	return provider, createTestAccount(t, 1, "one")
}

func importTestIssues(t *testing.T, accountID int64, issues ...*IntegrationIssue) *IntegrationIssueImport {
	t.Helper()
	result, err := ImportIntegrationIssues(context.Background(), &user.User{ID: 1}, accountID, 1, issues)
	require.NoError(t, err)
	return result
}

func getSelectedIntegrations(t *testing.T) (integrations []*ProjectIntegration) {
	t.Helper()
	inTestSession(t, func(s *xorm.Session) {
		require.NoError(t, s.Where("only_selected = ?", true).OrderBy("id ASC").Find(&integrations))
	})
	return integrations
}

func getTaskByTitle(t *testing.T, title string) *Task {
	t.Helper()
	task := &Task{}
	inTestSession(t, func(s *xorm.Session) {
		has, err := s.Where("title = ?", title).Get(task)
		require.NoError(t, err)
		require.True(t, has)
	})
	return task
}

func TestImportIntegrationIssues(t *testing.T) {
	t.Run("one integration per repository", func(t *testing.T) {
		_, account := setupIssueImportTest(t)

		result := importTestIssues(t, account.ID,
			testIssue("one/garden", 1),
			testIssue("one/house", 1),
			testIssue(" one/garden", 1),
		)

		assert.Equal(t, &IntegrationIssueImport{Imported: 2}, result)
		task := getTaskByTitle(t, "Water the plants")
		assert.Equal(t, int64(1), task.ProjectID)
		assert.Equal(t, int64(1), task.CreatedByID)
		integrations := getSelectedIntegrations(t)
		require.Len(t, integrations, 2)
		assert.Equal(t, map[string]any{"repository": "one/garden"}, integrations[0].Config)
		assert.Equal(t, "one/garden since 2026-01-01", integrations[0].SyncCursor)
		assert.Equal(t, account.ID, integrations[0].AccountID)
		assert.Equal(t, int64(1), integrations[0].OwnerID)
		assert.False(t, integrations[0].NextSyncAt.IsZero())
		assert.Equal(t, map[string]any{"repository": "one/house"}, integrations[1].Config)
		db.AssertExists(t, "project_integration_items", map[string]any{
			"integration_id": integrations[0].ID,
			"external_id":    "g1",
			"task_id":        task.ID,
		}, false)

		result = importTestIssues(t, account.ID, testIssue("one/garden", 2))
		assert.Equal(t, 1, result.Imported)
		assert.Len(t, getSelectedIntegrations(t), 2)
	})
	t.Run("skips closed and imported issues", func(t *testing.T) {
		_, account := setupIssueImportTest(t)
		importTestIssues(t, account.ID, testIssue("one/garden", 1))

		result := importTestIssues(t, account.ID,
			testIssue("one/garden", 1),
			testIssue("one/garden", 2),
			testIssue("one/garden", 3),
		)

		assert.Equal(t, &IntegrationIssueImport{
			Imported: 1,
			Skipped:  2,
		}, result)
		db.AssertCount(t, "tasks", builder.Eq{"title": "Water the plants"}, 1)
		db.AssertMissing(t, "tasks", map[string]any{"title": "Closed"})
	})
	t.Run("only closed issues", func(t *testing.T) {
		_, account := setupIssueImportTest(t)

		result := importTestIssues(t, account.ID, testIssue("one/garden", 3))

		assert.Equal(t, &IntegrationIssueImport{Skipped: 1}, result)
		assert.Empty(t, getSelectedIntegrations(t))
	})
	t.Run("imported by another integration of the project", func(t *testing.T) {
		provider, account := setupIssueImportTest(t)
		provider.fetch = serveExternalTasks(&ExternalTask{
			ID:    "g1",
			Title: "Water the plants",
		})
		syncTestIntegration(t, createAccountIntegration(t, account).ID)

		result := importTestIssues(t, account.ID, testIssue("one/garden", 1))

		assert.Equal(t, 1, result.Skipped)
		db.AssertCount(t, "tasks", builder.Eq{"title": "Water the plants"}, 1)
	})
	t.Run("again after its task was deleted", func(t *testing.T) {
		_, account := setupIssueImportTest(t)
		importTestIssues(t, account.ID, testIssue("one/garden", 1))
		deleted := getTaskByTitle(t, "Water the plants")
		inTestSession(t, func(s *xorm.Session) {
			require.NoError(t, deleted.Delete(s, &user.User{ID: 1}))
		})

		result := importTestIssues(t, account.ID, testIssue("one/garden", 1))

		assert.Equal(t, 1, result.Imported)
		assert.NotEqual(t, deleted.ID, getTaskByTitle(t, "Water the plants").ID)
		assert.Len(t, getSelectedIntegrations(t), 1)
	})
	t.Run("with another account after the first was deleted", func(t *testing.T) {
		_, account := setupIssueImportTest(t)
		importTestIssues(t, account.ID, testIssue("one/garden", 1))
		inTestSession(t, func(s *xorm.Session) {
			require.NoError(t, account.Delete(s, &user.User{ID: 1}))
		})
		newAccount := createTestAccount(t, 1, "one")

		importTestIssues(t, newAccount.ID, testIssue("one/garden", 2))

		integrations := getSelectedIntegrations(t)
		require.Len(t, integrations, 1)
		assert.Equal(t, newAccount.ID, integrations[0].AccountID)
		assert.Empty(t, integrations[0].LastError)
		assert.False(t, integrations[0].NextSyncAt.IsZero())
	})
	for name, broken := range map[string]*ProjectIntegration{
		"rejected account": {LastError: IntegrationErrorAuth},
		"turned off":       {Disabled: true},
		"broken own token": {
			LastError:           IntegrationErrorNotFound,
			EncryptedCredential: "old",
		},
	} {
		t.Run("continues an integration with a "+name, func(t *testing.T) {
			provider, account := setupIssueImportTest(t)
			importTestIssues(t, account.ID, testIssue("one/garden", 1))
			integration := getSelectedIntegrations(t)[0]
			inTestSession(t, func(s *xorm.Session) {
				_, err := s.ID(integration.ID).
					Cols("last_error", "disabled", "encrypted_credential", "next_sync_at").
					Update(broken)
				require.NoError(t, err)
			})
			newAccount := createTestAccount(t, 1, "one")

			importTestIssues(t, newAccount.ID, testIssue("one/garden", 2))

			integrations := getSelectedIntegrations(t)
			require.Len(t, integrations, 1)
			assert.Equal(t, newAccount.ID, integrations[0].AccountID)
			assert.Empty(t, integrations[0].EncryptedCredential)
			provider.fetch = serveExternalTasks(&ExternalTask{
				ID:    "g2",
				Title: "Cut the tree",
				Done:  true,
			})
			syncDueIntegrations(context.Background())
			assert.Empty(t, getTestIntegration(t, integration.ID).LastError)
			assert.True(t, getTaskByTitle(t, "Cut the tree").Done)
		})
	}
	t.Run("with two spellings of its repository", func(t *testing.T) {
		provider, account := setupIssueImportTest(t)
		provider.fetched["one/Garden#1"] = provider.fetched["one/garden#1"]

		result := importTestIssues(t, account.ID, testIssue("one/garden", 1), testIssue("one/Garden", 1))

		assert.Equal(t, &IntegrationIssueImport{
			Imported: 1,
			Skipped:  1,
		}, result)
		db.AssertCount(t, "tasks", builder.Eq{"title": "Water the plants"}, 1)
	})
	t.Run("one issue can't be read", func(t *testing.T) {
		_, account := setupIssueImportTest(t)

		_, err := ImportIntegrationIssues(context.Background(), &user.User{ID: 1}, account.ID, 1, []*IntegrationIssue{
			testIssue("one/garden", 1),
			testIssue("one/garden", 404),
		})

		assert.Equal(t, ErrIntegrationRequestFailed{Reason: IntegrationErrorNotFound}, err)
		db.AssertMissing(t, "tasks", map[string]any{"title": "Water the plants"})
		assert.Empty(t, getSelectedIntegrations(t))
	})
}

func TestImportIntegrationIssues_Refused(t *testing.T) {
	_, account := setupIssueImportTest(t)
	foreign := createTestAccount(t, 6, "one")
	garden := []*IntegrationIssue{testIssue("one/garden", 1)}

	for name, tt := range map[string]struct {
		auth      web.Auth
		accountID int64
		projectID int64
		issues    []*IntegrationIssue
		check     func(error) bool
	}{
		"read share": {
			auth:      &user.User{ID: 1},
			accountID: account.ID,
			projectID: 9,
			issues:    garden,
			check:     IsErrGenericForbidden,
		},
		"no access to the project": {
			auth:      &user.User{ID: 1},
			accountID: account.ID,
			projectID: 2,
			issues:    garden,
			check:     IsErrGenericForbidden,
		},
		"account of someone else": {
			auth:      &user.User{ID: 1},
			accountID: foreign.ID,
			projectID: 1,
			issues:    garden,
			check:     IsErrIntegrationAccountDoesNotExist,
		},
		"link share": {
			auth: &LinkSharing{
				ID:         1,
				ProjectID:  1,
				Permission: PermissionAdmin,
			},
			accountID: account.ID,
			projectID: 1,
			issues:    garden,
			check:     func(err error) bool { return err != nil },
		},
		"repository on another server": {
			auth:      &user.User{ID: 1},
			accountID: account.ID,
			projectID: 1,
			issues:    []*IntegrationIssue{testIssue("evil/garden", 1)},
			check:     isErrInvalidRepository,
		},
		"no issues": {
			auth:      &user.User{ID: 1},
			accountID: account.ID,
			projectID: 1,
			check:     func(err error) bool { return err != nil },
		},
		"too many issues": {
			auth:      &user.User{ID: 1},
			accountID: account.ID,
			projectID: 1,
			issues:    make([]*IntegrationIssue, MaxIntegrationIssuesPerImport+1),
			check:     func(err error) bool { return err != nil },
		},
	} {
		t.Run(name, func(t *testing.T) {
			_, err := ImportIntegrationIssues(context.Background(), tt.auth, tt.accountID, tt.projectID, tt.issues)

			assert.True(t, tt.check(err), "%v", err)
			assert.Empty(t, getSelectedIntegrations(t))
		})
	}

	t.Run("write share", func(t *testing.T) {
		_, err := ImportIntegrationIssues(context.Background(), &user.User{ID: 1}, account.ID, 10, garden)
		assert.True(t, IsErrGenericForbidden(err), "%v", err)
		assert.Empty(t, getSelectedIntegrations(t))
	})
	t.Run("write share when members are allowed to", func(t *testing.T) {
		allowMemberIntegrations(t, 10, true)
		result, err := ImportIntegrationIssues(context.Background(), &user.User{ID: 1}, account.ID, 10, garden)
		require.NoError(t, err)
		assert.Equal(t, 1, result.Imported)
	})
}

func isErrInvalidRepository(err error) bool {
	validationErr, is := err.(ValidationHTTPError)
	return is && validationErr.InvalidFields[0] == "repository"
}

func TestSyncDueIntegrations_OnlySelected(t *testing.T) {
	provider, account := setupIssueImportTest(t)
	importTestIssues(t, account.ID, testIssue("one/garden", 1))
	provider.fetch = serveExternalTasks(
		&ExternalTask{
			ID:    "g1",
			Title: "Water all plants",
		},
		&ExternalTask{
			ID:    "g2",
			Title: "Cut the tree",
		},
	)

	integration := syncTestIntegration(t, getSelectedIntegrations(t)[0].ID)

	assert.Empty(t, integration.LastError)
	require.Len(t, provider.requests, 1)
	assert.Equal(t, "one/garden since 2026-01-01", provider.requests[0].Cursor)
	assert.Equal(t, "token for one", provider.requests[0].Credential)
	getTaskByTitle(t, "Water all plants")
	db.AssertMissing(t, "tasks", map[string]any{"title": "Cut the tree"})

	provider.fetch = serveExternalTasks(&ExternalTask{
		ID:    "g1",
		Title: "Water all plants",
		Done:  true,
	})
	syncTestIntegration(t, integration.ID)
	assert.True(t, getTaskByTitle(t, "Water all plants").Done)
}

func TestSyncDueIntegrations_AlreadySelected(t *testing.T) {
	setup := func(t *testing.T) (*testIssueProvider, *ProjectIntegration) {
		t.Helper()
		provider, account := setupIssueImportTest(t)
		importTestIssues(t, account.ID, testIssue("one/garden", 1))
		provider.fetch = serveExternalTasks(
			&ExternalTask{
				ID:    "g1",
				Title: "Water the plants",
			},
			&ExternalTask{
				ID:    "g2",
				Title: "Cut the tree",
			},
		)
		integration := createAccountIntegration(t, account)
		syncTestIntegration(t, integration.ID)
		return provider, integration
	}

	t.Run("creates no second task", func(t *testing.T) {
		setup(t)

		db.AssertCount(t, "tasks", builder.Eq{"title": "Water the plants"}, 1)
		db.AssertCount(t, "tasks", builder.Eq{"title": "Cut the tree"}, 1)
	})
	t.Run("updates the task after the other integration was deleted", func(t *testing.T) {
		provider, integration := setup(t)
		task := getTaskByTitle(t, "Water the plants")
		inTestSession(t, func(s *xorm.Session) {
			require.NoError(t, getSelectedIntegrations(t)[0].Delete(s, &user.User{ID: 1}))
		})
		provider.fetch = serveExternalTasks(&ExternalTask{
			ID:    "g1",
			Title: "Water all plants",
			Done:  true,
		})

		syncTestIntegration(t, integration.ID)

		updated := getTaskByTitle(t, "Water all plants")
		assert.Equal(t, task.ID, updated.ID)
		assert.True(t, updated.Done)
	})
	t.Run("completes the task if the issue was closed before", func(t *testing.T) {
		provider, account := setupIssueImportTest(t)
		importTestIssues(t, account.ID, testIssue("one/garden", 1))
		provider.fetch = serveExternalTasks(&ExternalTask{
			ID:    "g1",
			Title: "Water the plants",
			Done:  true,
		})

		syncTestIntegration(t, createAccountIntegration(t, account).ID)

		assert.True(t, getTaskByTitle(t, "Water the plants").Done)
	})
	t.Run("does not bring back a deleted task", func(t *testing.T) {
		provider, integration := setup(t)
		task := getTaskByTitle(t, "Water the plants")
		inTestSession(t, func(s *xorm.Session) {
			require.NoError(t, task.Delete(s, &user.User{ID: 1}))
		})
		provider.fetch = serveExternalTasks(&ExternalTask{
			ID:    "g1",
			Title: "Water all plants",
		})

		syncTestIntegration(t, integration.ID)

		db.AssertMissing(t, "tasks", map[string]any{"title": "Water all plants"})
	})
}

func TestSyncDueIntegrations_AccountRejected(t *testing.T) {
	provider, account := setupIssueImportTest(t)
	other := createTestAccount(t, 1, "two")
	first := createAccountIntegration(t, account)
	second := createAccountIntegration(t, account)
	turnedOff := createAccountIntegration(t, account)
	unrelated := createAccountIntegration(t, other)
	inTestSession(t, func(s *xorm.Session) {
		_, err := s.In("id", first.ID, second.ID, turnedOff.ID, unrelated.ID).
			Cols("next_sync_at", "last_error").
			NoAutoTime().
			Update(&ProjectIntegration{NextSyncAt: time.Now().Add(-time.Minute)})
		require.NoError(t, err)
		_, err = s.ID(turnedOff.ID).Cols("disabled").Update(&ProjectIntegration{Disabled: true})
		require.NoError(t, err)
	})
	requests := map[string]int{}
	provider.fetch = func(req *IntegrationFetchRequest) (*IntegrationFetchResult, error) {
		repository := req.Config["repository"].(string)
		requests[repository]++
		if repository == "two/garden" {
			return &IntegrationFetchResult{Cursor: "next"}, nil
		}
		return nil, &IntegrationFetchError{Code: IntegrationErrorAuth}
	}

	syncDueIntegrations(context.Background())

	assert.Equal(t, map[string]int{
		"one/garden": 1,
		"two/garden": 1,
	}, requests)
	for _, id := range []int64{first.ID, second.ID} {
		integration := getTestIntegration(t, id)
		assert.Equal(t, IntegrationErrorAuth, integration.LastError)
		assert.True(t, integration.NextSyncAt.IsZero())
	}
	assert.Empty(t, getTestIntegration(t, turnedOff.ID).LastError)
	assert.Empty(t, getTestIntegration(t, unrelated.ID).LastError)
}

func TestListIntegrationIssues(t *testing.T) {
	u := &user.User{ID: 1}
	list := func(accountID int64, projectID int64, filter *IntegrationIssueFilter) (*IntegrationIssuePage, error) {
		return ListIntegrationIssues(context.Background(), u, accountID, projectID, filter)
	}

	t.Run("marks imported issues", func(t *testing.T) {
		provider, account := setupIssueImportTest(t)
		allowMemberIntegrations(t, 10, true)
		importTestIssues(t, account.ID, testIssue("one/garden", 1), testIssue("one/garden", 2))
		deleted := getTaskByTitle(t, "Cut the tree")
		inTestSession(t, func(s *xorm.Session) {
			require.NoError(t, deleted.Delete(s, &user.User{ID: 1}))
		})
		provider.issues = []*IntegrationIssue{
			{ID: "g1"},
			{ID: "g2"},
			{ID: "h1"},
		}
		imported := func(projectID int64) (flags []bool) {
			page, err := list(account.ID, projectID, &IntegrationIssueFilter{Page: 1})
			require.NoError(t, err)
			for _, issue := range page.Issues {
				flags = append(flags, issue.Imported)
				issue.Imported = false
			}
			return flags
		}

		assert.Equal(t, []bool{true, false, false}, imported(1), "the task of the second one was deleted")
		assert.Equal(t, []bool{false, false, false}, imported(10))
		assert.Equal(t, []bool{false, false, false}, imported(0))

		moved := getTaskByTitle(t, "Water the plants")
		inTestSession(t, func(s *xorm.Session) {
			_, err := s.ID(moved.ID).Cols("project_id").Update(&Task{ProjectID: 10})
			require.NoError(t, err)
		})
		assert.Equal(t, []bool{true, false, false}, imported(1), "its task is still kept up to date")
		assert.Equal(t, []bool{true, false, false}, imported(10))
	})
	t.Run("passes on the filter", func(t *testing.T) {
		provider, account := setupIssueImportTest(t)

		_, err := list(account.ID, 0, &IntegrationIssueFilter{
			Repository: " one/garden ",
			Search:     "water",
			Page:       2,
		})

		require.NoError(t, err)
		assert.Equal(t, &IntegrationIssueFilter{
			Repository: "one/garden",
			Search:     "water",
			Page:       2,
		}, provider.filter)
		assert.Equal(t, &IntegrationAccess{
			Server:     "one",
			Credential: "token for one",
		}, provider.access[0])
	})
	t.Run("repository on another server", func(t *testing.T) {
		provider, account := setupIssueImportTest(t)

		_, err := list(account.ID, 0, &IntegrationIssueFilter{Repository: "evil/garden"})

		assert.True(t, isErrInvalidRepository(err))
		assert.Empty(t, provider.access, "the credential must not leave its server")
	})
	t.Run("only read access to the project", func(t *testing.T) {
		provider, account := setupIssueImportTest(t)

		_, err := list(account.ID, 9, &IntegrationIssueFilter{})

		assert.True(t, IsErrGenericForbidden(err))
		assert.Empty(t, provider.access)
	})
	t.Run("account of someone else", func(t *testing.T) {
		setupIssueImportTest(t)

		_, err := list(2, 0, &IntegrationIssueFilter{})

		assert.True(t, IsErrIntegrationAccountDoesNotExist(err))
	})
	t.Run("request fails", func(t *testing.T) {
		provider, account := setupIssueImportTest(t)
		provider.err = &IntegrationFetchError{Code: IntegrationErrorAuth}

		_, err := list(account.ID, 0, &IntegrationIssueFilter{})

		assert.Equal(t, ErrIntegrationRequestFailed{Reason: IntegrationErrorAuth}, err)
	})
}

func TestListIntegrationRepositories(t *testing.T) {
	provider, account := setupIssueImportTest(t)

	repositories, err := ListIntegrationRepositories(context.Background(), &user.User{ID: 1}, account.ID)
	require.NoError(t, err)
	assert.Equal(t, []string{"one/garden"}, repositories)

	_, err = ListIntegrationRepositories(context.Background(), &user.User{ID: 6}, account.ID)
	assert.True(t, IsErrIntegrationAccountDoesNotExist(err))
	assert.Len(t, provider.access, 1)

	provider.err = &IntegrationFetchError{Code: IntegrationErrorRateLimited}
	_, err = ListIntegrationRepositories(context.Background(), &user.User{ID: 1}, account.ID)
	assert.Equal(t, ErrIntegrationRequestFailed{Reason: IntegrationErrorRateLimited}, err)
}
