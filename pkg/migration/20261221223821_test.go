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
	"strings"
	"testing"

	"code.vikunja.io/api/pkg/db"

	"github.com/stretchr/testify/require"
)

func TestMigrationProjectIntegrations20261221223821(t *testing.T) {
	engine, err := db.CreateTestEngine()
	require.NoError(t, err)
	tables := []any{
		projectIntegrations20261221223821{},
		projectIntegrationItems20261221223821{},
	}
	require.NoError(t, engine.DropTables(tables...))
	require.NoError(t, createProjectIntegrations20261221223821(engine))
	t.Cleanup(func() {
		require.NoError(t, engine.DropTables(tables...))
	})

	insert := func(integrationID int64, externalID string) error {
		_, err := engine.Insert(&projectIntegrationItems20261221223821{
			IntegrationID: integrationID,
			ExternalID:    externalID,
			TaskID:        1,
			Synced:        map[string]any{},
		})
		return err
	}

	// The max length must fit the composite unique index on MySQL.
	require.NoError(t, insert(1, strings.Repeat("i", 250)))
	require.NoError(t, insert(1, "abc"))
	require.NoError(t, insert(2, "abc"), "another integration may import the same item")
	require.NoError(t, insert(1, "ABC"), "external ids are case-sensitive")
	require.Error(t, insert(1, "abc"), "an item must be imported only once per integration")
}
