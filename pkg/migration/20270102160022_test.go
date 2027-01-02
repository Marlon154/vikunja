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

	"github.com/stretchr/testify/require"
	"xorm.io/xorm"
	"xorm.io/xorm/schemas"
)

type projectsBefore20270102160022 struct {
	ID              int64  `xorm:"bigint autoincr not null unique pk"`
	Title           string `xorm:"varchar(250) not null"`
	OwnerID         int64  `xorm:"bigint INDEX not null"`
	ParentProjectID *int64 `xorm:"bigint INDEX null"`
}

func (projectsBefore20270102160022) TableName() string {
	return "projects"
}

type projectsAfter20270102160022 struct {
	ID                      int64  `xorm:"bigint autoincr not null unique pk"`
	Title                   string `xorm:"varchar(250) not null"`
	OwnerID                 int64  `xorm:"bigint INDEX not null"`
	AllowMemberIntegrations *bool  `xorm:"null"`
}

func (projectsAfter20270102160022) TableName() string {
	return "projects"
}

func TestMigrationProjectAllowMemberIntegrations20270102160022(t *testing.T) {
	engine, err := db.CreateTestEngine()
	require.NoError(t, err)
	table := projectsBefore20270102160022{}
	require.NoError(t, engine.DropTables(table))
	require.NoError(t, engine.Sync(table))
	t.Cleanup(func() {
		require.NoError(t, engine.DropTables(table))
	})
	existing := &projectsBefore20270102160022{
		Title:   "Garden",
		OwnerID: 1,
	}
	_, err = engine.Insert(existing)
	require.NoError(t, err)

	before := projectsTable20270102160022(t, engine)
	require.NotEmpty(t, before.Indexes)
	require.NoError(t, addProjectAllowMemberIntegrations20270102160022(engine))

	after := projectsTable20270102160022(t, engine)
	for _, column := range before.ColumnsSeq() {
		require.NotNilf(t, after.GetColumn(column), "migration dropped column %s", column)
	}
	for name := range before.Indexes {
		require.Containsf(t, after.Indexes, name, "migration dropped index %s", name)
	}

	migrated := &projectsAfter20270102160022{}
	found, err := engine.ID(existing.ID).Get(migrated)
	require.NoError(t, err)
	require.True(t, found)
	require.Equal(t, "Garden", migrated.Title)
	require.Equal(t, int64(1), migrated.OwnerID)
	require.Nil(t, migrated.AllowMemberIntegrations)
}

func projectsTable20270102160022(t *testing.T, engine *xorm.Engine) *schemas.Table {
	t.Helper()
	tables, err := engine.DBMetas()
	require.NoError(t, err)
	for _, table := range tables {
		if table.Name == "projects" {
			return table
		}
	}
	require.Fail(t, "projects table not found")
	return nil
}
