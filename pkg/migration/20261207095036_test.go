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

package migration

import (
	"testing"
	"time"

	"code.vikunja.io/api/pkg/db"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"xorm.io/xorm"
	"xorm.io/xorm/schemas"
)

// The parts of tasks and users this migration reads or must leave intact.
type tasksBefore20261207095036 struct {
	ID          int64     `xorm:"bigint autoincr not null unique pk"`
	ProjectID   int64     `xorm:"bigint INDEX not null index(project_done_due_date)"`
	Done        bool      `xorm:"INDEX null index(project_done_due_date)"`
	DueDate     time.Time `xorm:"DATETIME INDEX null index(project_done_due_date) 'due_date'"`
	RepeatAfter int64     `xorm:"bigint INDEX null"`
	RepeatMode  int       `xorm:"not null default 0"`
}

func (tasksBefore20261207095036) TableName() string {
	return "tasks"
}

type usersBefore20261207095036 struct {
	ID       int64  `xorm:"bigint autoincr not null unique pk"`
	Username string `xorm:"varchar(250) not null unique"`
}

func (usersBefore20261207095036) TableName() string {
	return "users"
}

type tasksAfter20261207095036 struct {
	ID                   int64 `xorm:"bigint autoincr not null unique pk"`
	RepeatAfter          int64
	RepeatMode           int
	RepeatUnit           string
	RepeatInterval       int64
	RepeatWeekdays       int
	RepeatFromCompletion bool
	RepeatAnchorDay      int
	RepeatSubtasks       string
}

func (tasksAfter20261207095036) TableName() string {
	return "tasks"
}

type usersAfter20261207095036 struct {
	ID                   int64 `xorm:"bigint autoincr not null unique pk"`
	WorkDays             int
	KeepSubtasksOnRepeat bool
}

func (usersAfter20261207095036) TableName() string {
	return "users"
}

func TestAddCalendarRepeat20261207095036(t *testing.T) {
	x, err := db.CreateTestEngine()
	require.NoError(t, err)

	tasks, users := tasksBefore20261207095036{}, usersBefore20261207095036{}
	t.Cleanup(func() {
		require.NoError(t, x.DropTables(tasks, users))
	})
	require.NoError(t, x.DropTables(tasks, users))
	require.NoError(t, x.Sync2(tasks, users))

	const day = 86400
	rows := []*tasksBefore20261207095036{
		{ID: 1, ProjectID: 1},
		{ID: 2, ProjectID: 1, RepeatAfter: day},
		{ID: 3, ProjectID: 1, RepeatAfter: 2 * 7 * day},
		{ID: 4, ProjectID: 1, RepeatAfter: 30 * day},
		{ID: 5, ProjectID: 1, RepeatAfter: 3 * 3600, RepeatMode: repeatModeFromCurrentDate20261207095036},
		{ID: 6, ProjectID: 1, RepeatAfter: 8600},
		{ID: 7, ProjectID: 1, RepeatMode: repeatModeMonth20261207095036},
		{ID: 8, ProjectID: 1, RepeatAfter: day, RepeatMode: repeatModeMonth20261207095036},
		{ID: 9, ProjectID: 1, RepeatMode: repeatModeFromCurrentDate20261207095036},
		{ID: 10, ProjectID: 1, RepeatAfter: 90 * 60},
	}
	_, err = x.Insert(&rows)
	require.NoError(t, err)
	_, err = x.Insert(&usersBefore20261207095036{ID: 1, Username: "user1"})
	require.NoError(t, err)

	before := tableMeta20261207095036(t, x, "tasks")
	require.NotEmpty(t, before.Indexes)
	usersBefore := tableMeta20261207095036(t, x, "users")

	require.NoError(t, addCalendarRepeat20261207095036(x))

	for name, b := range map[string]*schemas.Table{"tasks": before, "users": usersBefore} {
		after := tableMeta20261207095036(t, x, name)
		for _, column := range b.ColumnsSeq() {
			require.NotNilf(t, after.GetColumn(column), "migration dropped %s.%s", name, column)
		}
		for indexName, index := range b.Indexes {
			preserved, found := after.Indexes[indexName]
			require.Truef(t, found, "migration dropped index %s on %s", indexName, name)
			require.Equal(t, index.Type, preserved.Type)
			require.Equal(t, index.Cols, preserved.Cols)
		}
	}

	expected := map[int64]struct {
		unit           string
		interval       int64
		fromCompletion bool
	}{
		1:  {"", 0, false},
		2:  {"day", 1, false},
		3:  {"week", 2, false},
		4:  {"day", 30, false},
		5:  {"hour", 3, true},
		6:  {"second", 8600, false},
		7:  {"month", 1, false},
		8:  {"month", 1, false},
		9:  {"", 0, true},
		10: {"minute", 90, false},
	}
	got := []*tasksAfter20261207095036{}
	require.NoError(t, x.OrderBy("id").Find(&got))
	require.Len(t, got, len(expected))
	for _, task := range got {
		want := expected[task.ID]
		assert.Equal(t, want.unit, task.RepeatUnit, "task %d", task.ID)
		assert.Equal(t, want.interval, task.RepeatInterval, "task %d", task.ID)
		assert.Equal(t, want.fromCompletion, task.RepeatFromCompletion, "task %d", task.ID)
		assert.Equal(t, 0, task.RepeatWeekdays, "task %d", task.ID)
		assert.Equal(t, 0, task.RepeatAnchorDay, "task %d", task.ID)
		// Existing tasks follow their creator's setting, which reopens subtasks.
		assert.Empty(t, task.RepeatSubtasks, "task %d", task.ID)
	}
	// The legacy fields stay as they were.
	assert.Equal(t, int64(2*7*day), got[2].RepeatAfter)
	assert.Equal(t, repeatModeFromCurrentDate20261207095036, got[4].RepeatMode)

	user := &usersAfter20261207095036{}
	found, err := x.ID(1).Get(user)
	require.NoError(t, err)
	require.True(t, found)
	assert.Equal(t, 0, user.WorkDays)
	assert.False(t, user.KeepSubtasksOnRepeat)
}

func tableMeta20261207095036(t *testing.T, x *xorm.Engine, name string) *schemas.Table {
	t.Helper()
	tables, err := x.DBMetas()
	require.NoError(t, err)
	for _, table := range tables {
		if table.Name == name {
			return table
		}
	}
	t.Fatalf("%s table not found", name)
	return nil
}
