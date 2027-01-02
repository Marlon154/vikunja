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
	"testing"

	"code.vikunja.io/api/pkg/db"
	"code.vikunja.io/api/pkg/user"
	"code.vikunja.io/api/pkg/web"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"xorm.io/xorm"
)

func TestProject_AllowMemberIntegrations(t *testing.T) {
	// Project 11 belongs to user 6, user 1 is an admin of it.
	owner := &user.User{ID: 6}
	admin := &user.User{ID: 1}
	update := func(t *testing.T, a web.Auth, allow *bool) (*Project, error) {
		t.Helper()
		s := db.NewSession()
		defer s.Close()
		project := &Project{
			ID:                      11,
			Title:                   "Renamed",
			AllowMemberIntegrations: allow,
		}
		if err := project.Update(s, a); err != nil {
			return nil, err
		}
		return project, s.Commit()
	}
	isAllowed := func(t *testing.T, projectID int64) (allowed bool) {
		t.Helper()
		inTestSession(t, func(s *xorm.Session) {
			project, err := GetProjectSimpleByID(s, projectID)
			require.NoError(t, err)
			allowed = *project.AllowMemberIntegrations
		})
		return allowed
	}

	t.Run("off by default", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		assert.False(t, isAllowed(t, 11))
	})
	t.Run("owner", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		for _, allow := range []bool{true, false} {
			updated, err := update(t, owner, &allow)
			require.NoError(t, err)
			assert.Equal(t, allow, *updated.AllowMemberIntegrations)
			assert.Equal(t, allow, isAllowed(t, 11))
		}
	})
	t.Run("project admin", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		_, err := update(t, admin, Ptr(true))
		assert.True(t, IsErrGenericForbidden(err), "%v", err)
		assert.False(t, isAllowed(t, 11))
	})
	t.Run("link share with the id of the owner", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		_, err := update(t, &LinkSharing{
			ID:         owner.ID,
			ProjectID:  11,
			Permission: PermissionAdmin,
		}, Ptr(true))
		assert.True(t, IsErrGenericForbidden(err), "%v", err)
		assert.False(t, isAllowed(t, 11))
	})
	t.Run("other changes keep it", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		allowMemberIntegrations(t, 11, true)
		for name, allow := range map[string]*bool{
			"left out":  nil,
			"sent back": Ptr(true),
		} {
			updated, err := update(t, admin, allow)
			require.NoError(t, err, name)
			assert.Equal(t, "Renamed", updated.Title, name)
			assert.True(t, isAllowed(t, 11), name)
		}
	})
	t.Run("create", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		for name, tt := range map[string]struct {
			sent     *bool
			expected bool
		}{
			"left out": {},
			"allowed": {
				sent:     Ptr(true),
				expected: true,
			},
		} {
			project := &Project{
				Title:                   name,
				AllowMemberIntegrations: tt.sent,
			}
			inTestSession(t, func(s *xorm.Session) {
				require.NoError(t, project.Create(s, admin))
			})
			assert.Equal(t, tt.expected, *project.AllowMemberIntegrations, name)
			assert.Equal(t, tt.expected, isAllowed(t, project.ID), name)
		}
	})
	t.Run("a copy belongs to someone else", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		allowMemberIntegrations(t, 11, true)
		duplicate := &ProjectDuplicate{ProjectID: 11}
		inTestSession(t, func(s *xorm.Session) {
			can, err := duplicate.CanCreate(s, admin)
			require.NoError(t, err)
			require.True(t, can)
			require.NoError(t, duplicate.Create(s, admin))
		})
		assert.False(t, isAllowed(t, duplicate.Project.ID))
	})
}
