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

	"code.vikunja.io/api/pkg/db"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type tasksAfter20261210164319 struct {
	ID                 int64 `xorm:"bigint autoincr not null unique pk"`
	RepeatClockShifted int
}

func (tasksAfter20261210164319) TableName() string {
	return "tasks"
}

func TestAddRepeatClockShifted20261210164319(t *testing.T) {
	x, err := db.CreateTestEngine()
	require.NoError(t, err)

	tasks := tasksBefore20261207095036{}
	t.Cleanup(func() {
		require.NoError(t, x.DropTables(tasks))
	})
	require.NoError(t, x.DropTables(tasks))
	require.NoError(t, x.Sync2(tasks))
	_, err = x.Insert(&tasksBefore20261207095036{ID: 1, ProjectID: 1})
	require.NoError(t, err)

	before := tableMeta20261207095036(t, x, "tasks")
	require.NotEmpty(t, before.Indexes)

	require.NoError(t, partialSync(x, tasks20261210164319{}))

	after := tableMeta20261207095036(t, x, "tasks")
	for _, column := range before.ColumnsSeq() {
		require.NotNilf(t, after.GetColumn(column), "migration dropped tasks.%s", column)
	}
	for indexName, index := range before.Indexes {
		preserved, found := after.Indexes[indexName]
		require.Truef(t, found, "migration dropped index %s on tasks", indexName)
		require.Equal(t, index.Type, preserved.Type)
		require.Equal(t, index.Cols, preserved.Cols)
	}

	task := &tasksAfter20261210164319{}
	found, err := x.ID(1).Get(task)
	require.NoError(t, err)
	require.True(t, found)
	assert.Equal(t, 0, task.RepeatClockShifted)
}
