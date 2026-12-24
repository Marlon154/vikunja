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

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func orderedTaskIDs(tasks []*Task) []int64 {
	ids := make([]int64, 0, len(tasks))
	for _, task := range tasks {
		ids = append(ids, task.ID)
	}
	return ids
}

func TestTaskCollection_FilterPlaces(t *testing.T) {
	db.LoadAndAssertFixtures(t)
	s := db.NewSession()
	defer s.Close()

	u := &user.User{ID: 1}
	project := &Project{
		Title:   "places",
		OwnerID: u.ID,
	}
	insertTestProject(t, s, project)
	const (
		atSupermarket = "at place 1"
		atBoth        = "at places 1 and 2"
		anywhere      = "at no place"
	)
	for i, tt := range []struct {
		title  string
		places []int64
	}{
		{
			title:  atSupermarket,
			places: []int64{1},
		},
		{
			title:  atBoth,
			places: []int64{1, 2},
		},
		{
			title: anywhere,
		},
	} {
		task := &Task{
			Title:       tt.title,
			ProjectID:   project.ID,
			CreatedByID: u.ID,
			Index:       int64(i + 1),
		}
		insertTestRows(t, s, task)
		for _, placeID := range tt.places {
			insertTestRows(t, s, &TaskPlace{TaskID: task.ID, PlaceID: placeID})
		}
	}

	for name, tt := range map[string]struct {
		filter       string
		includeNulls bool
		want         []string
	}{
		"equals": {
			filter: "places = 1",
			want: []string{
				atSupermarket,
				atBoth,
			},
		},
		"equals with one match": {
			filter: "places = 2",
			want:   []string{atBoth},
		},
		"in": {
			filter: "places in 2, 9999",
			want:   []string{atBoth},
		},
		"both": {
			filter: "places = 1 && places = 2",
			want:   []string{atBoth},
		},
		"either": {
			filter: "(places = 2 || places = null)",
			want: []string{
				atBoth,
				anywhere,
			},
		},
		"not equals includes tasks without a place": {
			filter: "places != 2",
			want: []string{
				atSupermarket,
				anywhere,
			},
		},
		"not in includes tasks without a place": {
			filter: "places not in 1, 2",
			want:   []string{anywhere},
		},
		"no place": {
			filter: "places = null",
			want:   []string{anywhere},
		},
		"any place": {
			filter: "places != null",
			want: []string{
				atSupermarket,
				atBoth,
			},
		},
		"equals with include nulls": {
			filter:       "places = 2",
			includeNulls: true,
			want: []string{
				atBoth,
				anywhere,
			},
		},
		"no place with include nulls": {
			filter:       "places = null",
			includeNulls: true,
			want:         []string{anywhere},
		},
		"any place with include nulls": {
			filter:       "places != null",
			includeNulls: true,
			want: []string{
				atSupermarket,
				atBoth,
			},
		},
	} {
		t.Run(name, func(t *testing.T) {
			tc := &TaskCollection{
				ProjectID:          project.ID,
				Filter:             tt.filter,
				FilterIncludeNulls: tt.includeNulls,
			}
			result, _, total, err := tc.ReadAll(s, u, "", 0, 50)
			require.NoError(t, err)
			titles := []string{}
			for _, task := range result.([]*Task) {
				titles = append(titles, task.Title)
			}
			assert.ElementsMatch(t, tt.want, titles)
			assert.Equal(t, int64(len(tt.want)), total)
		})
	}
}

func TestTaskFilterPlaces_Invalid(t *testing.T) {
	for _, filter := range []string{
		"places = Supermarket",
		"places = 1.5",
		"places in 1, Supermarket",
		"places in null",
		"places in 1, null",
		"places not in null, 1",
		"places like 1",
		"places like null",
		"places > 1",
		"places >= 1",
		"places < 1",
		"places <= 1",
		"places > null",
	} {
		t.Run(filter, func(t *testing.T) {
			_, err := getTaskFiltersFromFilterString(filter, "")
			require.Error(t, err)
			assert.True(t, IsErrInvalidTaskFilterValue(err), "got %T", err)
		})
	}

	// Anything but the id would let others find out where a place is.
	for _, filter := range []string{
		"place_title = Home",
		"spots like Street",
		"latitude > 1",
	} {
		t.Run(filter, func(t *testing.T) {
			_, err := getTaskFiltersFromFilterString(filter, "")
			require.True(t, IsErrInvalidTaskField(err), "got %T", err)
		})
	}
}

func TestTaskPlaces_NotSortable(t *testing.T) {
	require.NoError(t, validateTaskField(taskPropertyPlaces))

	err := (&sortParam{
		sortBy:  taskPropertyPlaces,
		orderBy: orderAscending,
	}).validate()
	require.True(t, IsErrInvalidTaskField(err))
}

func TestTaskCollection_FilterPlacesExpandSubtasks(t *testing.T) {
	u := &user.User{ID: 1}

	for name, tt := range map[string]struct {
		filter       string
		parentPlaces []int64
		subPlaces    []int64
		wantParent   bool
		wantTotal    int64
	}{
		"only the subtask is at the place": {
			filter:    "places = 1",
			subPlaces: []int64{1},
			wantTotal: 1,
		},
		"the parent is at another place": {
			filter:       "places in 1, 3",
			parentPlaces: []int64{2},
			subPlaces:    []int64{1},
			wantTotal:    1,
		},
		"both are at the place": {
			filter:       "places = 1",
			parentPlaces: []int64{1},
			subPlaces:    []int64{1},
			wantParent:   true,
			wantTotal:    1,
		},
		"only the subtask has any place": {
			filter:    "places != null",
			subPlaces: []int64{1},
			wantTotal: 1,
		},
		"only the subtask has no place": {
			filter:       "places = null",
			parentPlaces: []int64{1},
			wantTotal:    1,
		},
	} {
		t.Run(name, func(t *testing.T) {
			project, parent, sub := setupSubtaskExpansionFixture(t, u, "places", nil)
			s := db.NewSession()
			defer s.Close()
			for _, id := range tt.parentPlaces {
				insertTestRows(t, s, &TaskPlace{TaskID: parent.ID, PlaceID: id})
			}
			for _, id := range tt.subPlaces {
				insertTestRows(t, s, &TaskPlace{TaskID: sub.ID, PlaceID: id})
			}

			filters, err := getTaskFiltersFromFilterString(tt.filter, "")
			require.NoError(t, err)
			tasks, _, total, err := getRawTasksForProjects(s, []*Project{project}, u, &taskSearchOptions{
				expand:        []TaskCollectionExpandable{TaskCollectionExpandSubtasks},
				parsedFilters: filters,
			})
			require.NoError(t, err)

			want := []int64{sub.ID}
			if tt.wantParent {
				want = append(want, parent.ID)
			}
			assert.ElementsMatch(t, want, orderedTaskIDs(tasks))
			assert.Equal(t, tt.wantTotal, total)
		})
	}
}
