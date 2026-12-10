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

	"code.vikunja.io/api/pkg/db"
	"code.vikunja.io/api/pkg/events"
	"code.vikunja.io/api/pkg/user"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestChangeUserPassword(t *testing.T) {
	t.Run("verifies the password of the authenticated account", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()

		require.NoError(t, user.UpdateUserPassword(s, &user.User{ID: 2}, "user2password"))

		// The username points at another account, e.g. a stale token claim.
		err := ChangeUserPassword(context.Background(), s, &user.User{ID: 1, Username: "user2"}, "user2password", "newpassword")
		require.Error(t, err)
		assert.True(t, user.IsErrWrongUsernameOrPassword(err))
	})
	t.Run("changes the password", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()

		require.NoError(t, ChangeUserPassword(context.Background(), s, &user.User{ID: 1}, "12345678", "newpassword"))
		require.NoError(t, s.Commit())

		u, err := user.GetUserByID(s, 1)
		require.NoError(t, err)
		require.NoError(t, user.CheckUserPassword(u, "newpassword"))
		db.AssertMissing(t, "sessions", map[string]any{"user_id": 1})
	})
}

func TestSetUserPasswordAndInvalidateSessions(t *testing.T) {
	db.LoadAndAssertFixtures(t)
	events.ClearDispatchedEvents()
	s := db.NewSession()
	defer s.Close()

	require.NoError(t, SetUserPasswordAndInvalidateSessions(s, &user.User{ID: 2}, "newpassword"))
	require.NoError(t, s.Commit())
	events.DispatchPending(context.Background(), s)

	u, err := user.GetUserByID(s, 2)
	require.NoError(t, err)
	require.NoError(t, user.CheckUserPassword(u, "newpassword"))
	db.AssertMissing(t, "sessions", map[string]any{"user_id": 2})
	assert.Equal(t, &SessionsRevokedEvent{UserID: 2}, singleDispatchedEvent[*SessionsRevokedEvent](t))
}

func TestUserGeneralSettings_WorkDays(t *testing.T) {
	db.LoadAndAssertFixtures(t)

	update := func(t *testing.T, workDays int) *user.User {
		t.Helper()
		s := db.NewSession()
		defer s.Close()
		u, err := user.GetUserWithEmail(s, &user.User{ID: 1})
		require.NoError(t, err)
		settings := NewUserGeneralSettings(u)
		settings.WorkDays = workDays
		require.NoError(t, UpdateUserGeneralSettings(s, u, settings))
		require.NoError(t, s.Commit())
		return u
	}

	s := db.NewSession()
	u, err := user.GetUserByID(s, 1)
	s.Close()
	require.NoError(t, err)
	assert.Equal(t, DefaultWorkDays, NewUserGeneralSettings(u).WorkDays, "Monday to Friday unless changed")

	// Sunday to Thursday
	update(t, 0b0011111)
	db.AssertExists(t, "users", map[string]any{"id": 1, "work_days": 0b0011111}, false)

	// Clients that don't know the field send 0.
	u = update(t, 0)
	db.AssertExists(t, "users", map[string]any{"id": 1, "work_days": 0b0011111}, false)
	assert.Equal(t, 0b0011111, NewUserGeneralSettings(u).WorkDays)
}

func TestUserGeneralSettings_KeepSubtasksOnRepeat(t *testing.T) {
	db.LoadAndAssertFixtures(t)

	update := func(t *testing.T, keep *bool) *user.User {
		t.Helper()
		s := db.NewSession()
		defer s.Close()
		u, err := user.GetUserWithEmail(s, &user.User{ID: 1})
		require.NoError(t, err)
		settings := NewUserGeneralSettings(u)
		settings.KeepSubtasksOnRepeat = keep
		require.NoError(t, UpdateUserGeneralSettings(s, u, settings))
		require.NoError(t, s.Commit())
		return u
	}

	yes, no := true, false
	update(t, &yes)
	db.AssertExists(t, "users", map[string]any{"id": 1, "keep_subtasks_on_repeat": true}, false)

	// Clients that don't know the field leave it out.
	u := update(t, nil)
	db.AssertExists(t, "users", map[string]any{"id": 1, "keep_subtasks_on_repeat": true}, false)
	assert.True(t, *NewUserGeneralSettings(u).KeepSubtasksOnRepeat)

	update(t, &no)
	db.AssertExists(t, "users", map[string]any{"id": 1, "keep_subtasks_on_repeat": false}, false)
}
