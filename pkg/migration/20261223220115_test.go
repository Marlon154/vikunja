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
	"time"

	"code.vikunja.io/api/pkg/db"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"xorm.io/xorm/schemas"
)

func TestMigrationPlaces20261223220115(t *testing.T) {
	engine, err := db.CreateTestEngine()
	require.NoError(t, err)
	tables := []any{
		places20261223220115{},
		taskPlaces20261223220115{},
	}
	require.NoError(t, engine.DropTables(tables...))
	require.NoError(t, createPlaces20261223220115(engine))
	t.Cleanup(func() {
		require.NoError(t, engine.DropTables(tables...))
	})

	t.Run("indexes", func(t *testing.T) {
		metas, err := engine.DBMetas()
		require.NoError(t, err)
		found := map[string]int{}
		for _, table := range metas {
			for _, index := range table.Indexes {
				found[table.Name+": "+strings.Join(index.Cols, ", ")] = index.Type
			}
		}
		for index, kind := range map[string]int{
			"places: owner_id":               schemas.IndexType,
			"task_places: place_id":          schemas.IndexType,
			"task_places: task_id, place_id": schemas.UniqueType,
		} {
			require.Contains(t, found, index)
			assert.Equal(t, kind, found[index], index)
		}
	})

	t.Run("spots survive a round trip", func(t *testing.T) {
		spots := []*placeSpot20261223220115{
			{
				Address:   "Straße 1",
				Latitude:  -33.856784,
				Longitude: 151.215297,
				Radius:    200,
			},
		}
		withSpots := &places20261223220115{
			Title:   "Opera",
			OwnerID: 1,
			Spots:   spots,
		}
		_, err := engine.Insert(withSpots)
		require.NoError(t, err)
		withoutSpots := &places20261223220115{
			Title:   "Anywhere",
			OwnerID: 1,
			Spots:   []*placeSpot20261223220115{},
		}
		_, err = engine.Insert(withoutSpots)
		require.NoError(t, err)

		stored := &places20261223220115{}
		has, err := engine.ID(withSpots.ID).Get(stored)
		require.NoError(t, err)
		require.True(t, has)
		assert.Equal(t, spots, stored.Spots)
		assert.WithinDuration(t, time.Now(), stored.Created, time.Minute)
	})

	t.Run("a place can be on a task only once", func(t *testing.T) {
		link := func(taskID, placeID int64) error {
			_, err := engine.Insert(&taskPlaces20261223220115{
				TaskID:  taskID,
				PlaceID: placeID,
			})
			return err
		}
		require.NoError(t, link(1, 1))
		require.NoError(t, link(1, 2))
		require.NoError(t, link(2, 1))
		require.Error(t, link(1, 1))
	})
}
