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

type integrationAccountsAfter20270101175043 struct {
	ID                  int64    `xorm:"bigint autoincr not null unique pk"`
	Server              string   `xorm:"varchar(250) not null"`
	EncryptedCredential string   `xorm:"text not null"`
	UserID              int64    `xorm:"bigint not null INDEX"`
	Username            string   `xorm:"varchar(250) not null default ''"`
	CalendarServers     []string `xorm:"json null"`
}

func (integrationAccountsAfter20270101175043) TableName() string {
	return "integration_accounts"
}

func TestMigrationIntegrationAccountCalendars20270101175043(t *testing.T) {
	engine, err := db.CreateTestEngine()
	require.NoError(t, err)
	table := integrationAccounts20261228072833{}
	require.NoError(t, engine.DropTables(table))
	require.NoError(t, engine.Sync(table))
	t.Cleanup(func() {
		require.NoError(t, engine.DropTables(table))
	})
	existing := &integrationAccounts20261228072833{
		Provider:            "github",
		Server:              "github.com",
		EncryptedCredential: "v1:encrypted",
		UserID:              1,
	}
	_, err = engine.Insert(existing)
	require.NoError(t, err)

	before := integrationAccountsTable20270101175043(t, engine)
	require.NotEmpty(t, before.Indexes)
	require.NoError(t, addIntegrationAccountCalendars20270101175043(engine))

	after := integrationAccountsTable20270101175043(t, engine)
	for _, column := range before.ColumnsSeq() {
		require.NotNilf(t, after.GetColumn(column), "migration dropped column %s", column)
	}
	for name := range before.Indexes {
		require.Containsf(t, after.Indexes, name, "migration dropped index %s", name)
	}

	migrated := &integrationAccountsAfter20270101175043{}
	found, err := engine.ID(existing.ID).Get(migrated)
	require.NoError(t, err)
	require.True(t, found)
	require.Equal(t, "github.com", migrated.Server)
	require.Equal(t, "v1:encrypted", migrated.EncryptedCredential)
	require.Equal(t, int64(1), migrated.UserID)
	require.Empty(t, migrated.Username)
	require.Empty(t, migrated.CalendarServers)
}

func integrationAccountsTable20270101175043(t *testing.T, engine *xorm.Engine) *schemas.Table {
	t.Helper()
	tables, err := engine.DBMetas()
	require.NoError(t, err)
	for _, table := range tables {
		if table.Name == "integration_accounts" {
			return table
		}
	}
	require.Fail(t, "integration_accounts table not found")
	return nil
}
