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
	"time"

	"code.vikunja.io/api/pkg/db"
	"code.vikunja.io/api/pkg/user"
	"code.vikunja.io/api/pkg/web"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestGetProjectsProgress(t *testing.T) {
	get := func(t *testing.T, a web.Auth, ids ...int64) map[int64]*ProjectProgress {
		t.Helper()
		s := db.NewSession()
		defer s.Close()
		progress, total, err := GetProjectsProgress(s, a, ids, 1, 100)
		require.NoError(t, err)
		assert.Len(t, progress, int(total))
		byProject := make(map[int64]*ProjectProgress, len(progress))
		for _, p := range progress {
			byProject[p.ProjectID] = p
		}
		return byProject
	}
	update := func(t *testing.T, id int64, task *Task, cols ...string) {
		t.Helper()
		s := db.NewSession()
		defer s.Close()
		_, err := s.Unscoped().ID(id).Cols(cols...).Update(task)
		require.NoError(t, err)
		require.NoError(t, s.Commit())
	}
	user1 := &user.User{ID: 1}

	t.Run("counts tasks without the trash", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		update(t, 2, &Task{Duration: 7200}, "duration") // done
		update(t, 3, &Task{Duration: 3600}, "duration")
		update(t, 4, &Task{Duration: 60, DueDate: time.Now().Add(time.Hour)}, "duration", "due_date")
		// In the trash, due before every other task of the project
		update(t, 51, &Task{Duration: 100}, "duration")

		s := db.NewSession()
		defer s.Close()
		total, err := s.Where("project_id = ?", 1).Count(&Task{})
		require.NoError(t, err)

		progress := get(t, user1, 1)
		require.Len(t, progress, 1)
		assert.Equal(t, total, progress[1].TotalTasks)
		assert.Equal(t, int64(1), progress[1].DoneTasks)
		// Tasks 5, 6 and 28. Task 4 is due later.
		assert.Equal(t, int64(3), progress[1].OverdueTasks)
		assert.Equal(t, int64(3660), progress[1].OpenDuration)
		assert.True(t, progress[1].NextDueDate.Equal(time.Date(2018, 11, 30, 22, 25, 24, 0, time.UTC)), progress[1].NextDueDate)
	})
	t.Run("overdue in any timezone of the server", func(t *testing.T) {
		original := time.Local                      //nolint:gosmopolitan // simulates a server with another timezone
		t.Cleanup(func() { time.Local = original }) //nolint:gosmopolitan // simulates a server with another timezone
		for _, offset := range []int{-10, 10} {
			db.LoadAndAssertFixtures(t)
			time.Local = time.FixedZone("test", offset*60*60) //nolint:gosmopolitan // simulates a server with another timezone
			before := get(t, user1, 1)[1].OverdueTasks
			update(t, 3, &Task{DueDate: time.Now().Add(-time.Hour)}, "due_date")
			update(t, 4, &Task{DueDate: time.Now().Add(time.Hour)}, "due_date")

			// Task 3 is overdue now, task 4 is due later.
			assert.Equal(t, before+1, get(t, user1, 1)[1].OverdueTasks, "offset %d", offset)
		}
	})
	t.Run("upcoming tasks are not overdue, a null done is open", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		due := time.Now().Add(time.Hour).Truncate(time.Second)
		update(t, 39, &Task{DueDate: due}, "due_date")

		progress := get(t, &user.User{ID: 6}, 25)
		require.Len(t, progress, 1)
		assert.Equal(t, int64(1), progress[25].TotalTasks)
		assert.Equal(t, int64(0), progress[25].DoneTasks)
		assert.Equal(t, int64(0), progress[25].OverdueTasks)
		assert.True(t, progress[25].NextDueDate.Equal(due), progress[25].NextDueDate)
	})
	t.Run("does not roll up subprojects", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		// 42 is a subproject of 41, both have one task
		progress := get(t, &user.User{ID: 6}, 41, 42)
		require.Len(t, progress, 2)
		assert.Equal(t, int64(1), progress[41].TotalTasks)
		assert.Equal(t, int64(1), progress[42].TotalTasks)
	})
	t.Run("without ids returns readable, unarchived projects", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		progress := get(t, user1)

		assert.Contains(t, progress, int64(1))
		assert.Contains(t, progress, int64(3), "shared directly")
		assert.Contains(t, progress, int64(12), "through its shared parent")
		// Without tasks
		require.Contains(t, progress, int64(27))
		assert.Equal(t, &ProjectProgress{ProjectID: 27}, progress[27])

		assert.NotContains(t, progress, int64(2), "no access")
		assert.NotContains(t, progress, int64(22), "archived")
		assert.NotContains(t, progress, int64(45), "in the trash")
	})
	t.Run("archived projects when asked by id", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		progress := get(t, user1, 22)
		require.Len(t, progress, 1)
		// One open and one done task, both with a due date in the past
		assert.Equal(t, int64(2), progress[22].TotalTasks)
		assert.Equal(t, int64(1), progress[22].DoneTasks)
		assert.Equal(t, int64(1), progress[22].OverdueTasks)
	})
	t.Run("leaves out projects the user can't read", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		// 2 belongs to user 3, 45 is in the trash, 99999 does not exist, the rest are pseudo projects
		progress := get(t, user1, 1, 2, 45, 99999, -1, -2)
		assert.Len(t, progress, 1)
		assert.Contains(t, progress, int64(1))

		assert.Empty(t, get(t, &user.User{ID: 13}, 1))
	})
	t.Run("link shares see only their project", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		share := &LinkSharing{
			ID:         1,
			ProjectID:  1,
			Permission: PermissionRead,
		}
		for _, ids := range [][]int64{nil, {1, 2, 3}} {
			progress := get(t, share, ids...)
			assert.Len(t, progress, 1)
			assert.Contains(t, progress, int64(1))
		}
		assert.Empty(t, get(t, share, 2))
	})
	t.Run("instance admins can ask for any project", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		admin := setUpInstanceAdmin(t)
		foreign := int64(36)

		assert.Contains(t, get(t, admin, foreign), foreign)
		assert.NotContains(t, get(t, admin), foreign)
		assert.Empty(t, get(t, admin, 45), "in the trash")
	})
	t.Run("pages by project id", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()

		progress, total, err := GetProjectsProgress(s, user1, []int64{9, 3, 1}, 2, 2)
		require.NoError(t, err)
		assert.Equal(t, int64(3), total)
		require.Len(t, progress, 1)
		assert.Equal(t, int64(9), progress[0].ProjectID)
	})
}
