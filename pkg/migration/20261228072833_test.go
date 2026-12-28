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

	"github.com/stretchr/testify/require"
	"xorm.io/xorm"
	"xorm.io/xorm/schemas"
)

type projectIntegrationsAfter20261228072833 struct {
	ID                  int64  `xorm:"bigint autoincr not null unique pk"`
	EncryptedCredential string `xorm:"text null"`
	AccountID           int64  `xorm:"bigint not null default 0 INDEX"`
	OnlySelected        bool   `xorm:"not null default false"`
}

func (projectIntegrationsAfter20261228072833) TableName() string {
	return "project_integrations"
}

func TestMigrationIntegrationAccounts20261228072833(t *testing.T) {
	engine, err := db.CreateTestEngine()
	require.NoError(t, err)
	tables := []any{
		projectIntegrations20261221223821{},
		projectIntegrationItems20261221223821{},
		integrationAccounts20261228072833{},
	}
	require.NoError(t, engine.DropTables(tables...))
	require.NoError(t, createProjectIntegrations20261221223821(engine))
	t.Cleanup(func() {
		require.NoError(t, engine.DropTables(tables...))
	})
	existing := &projectIntegrations20261221223821{
		ProjectID:           1,
		Provider:            "github",
		Config:              map[string]any{"repository": "owner/repo"},
		EncryptedCredential: "v1:encrypted",
		PollIntervalMinutes: 10,
		OwnerID:             1,
		NextSyncAt:          time.Now(),
	}
	_, err = engine.Insert(existing)
	require.NoError(t, err)

	before := projectIntegrationsTable20261228072833(t, engine)
	require.NotEmpty(t, before.Indexes)
	require.NoError(t, addIntegrationAccounts20261228072833(engine))

	after := projectIntegrationsTable20261228072833(t, engine)
	for _, column := range before.ColumnsSeq() {
		require.NotNilf(t, after.GetColumn(column), "migration dropped column %s", column)
	}
	for name := range before.Indexes {
		require.Containsf(t, after.Indexes, name, "migration dropped index %s", name)
	}

	migrated := &projectIntegrationsAfter20261228072833{}
	found, err := engine.ID(existing.ID).Get(migrated)
	require.NoError(t, err)
	require.True(t, found)
	require.Equal(t, "v1:encrypted", migrated.EncryptedCredential)
	require.Zero(t, migrated.AccountID)
	require.False(t, migrated.OnlySelected)

	_, err = engine.Insert(&integrationAccounts20261228072833{
		Provider:            "github",
		Server:              "github.com",
		EncryptedCredential: "v1:encrypted",
		UserID:              1,
	})
	require.NoError(t, err)
}

func projectIntegrationsTable20261228072833(t *testing.T, engine *xorm.Engine) *schemas.Table {
	t.Helper()
	tables, err := engine.DBMetas()
	require.NoError(t, err)
	for _, table := range tables {
		if table.Name == "project_integrations" {
			return table
		}
	}
	require.Fail(t, "project_integrations table not found")
	return nil
}
