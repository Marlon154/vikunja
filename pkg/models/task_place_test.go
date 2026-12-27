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
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"strings"
	"testing"
	"time"

	"code.vikunja.io/api/pkg/db"
	"code.vikunja.io/api/pkg/events"
	"code.vikunja.io/api/pkg/files"
	"code.vikunja.io/api/pkg/notifications"
	"code.vikunja.io/api/pkg/user"
	"code.vikunja.io/api/pkg/web"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"xorm.io/xorm"
	"xorm.io/xorm/schemas"
)

var (
	supermarketReference = &TaskPlaceReference{
		ID:    1,
		Title: "Supermarket",
	}
	officeReference = &TaskPlaceReference{
		ID:    2,
		Title: "Office",
	}
)

func forgedPlaces() []*TaskPlaceReference {
	return []*TaskPlaceReference{
		{
			ID:    4,
			Title: "forged",
		},
	}
}

func insertTestRows(t *testing.T, s *xorm.Session, rows ...any) {
	t.Helper()
	_, err := s.Insert(rows...)
	require.NoError(t, err)
}

func readTaskPlaces(t *testing.T, s *xorm.Session, taskID int64, a web.Auth) []*TaskPlaceReference {
	t.Helper()
	task := &Task{ID: taskID}
	require.NoError(t, task.ReadOne(s, a))
	return task.Places
}

func TestTask_Places(t *testing.T) {
	db.LoadAndAssertFixtures(t)
	s := db.NewSession()
	defer s.Close()

	t.Run("sorted by title", func(t *testing.T) {
		assert.Equal(t, []*TaskPlaceReference{officeReference, supermarketReference}, readTaskPlaces(t, s, 22, &user.User{ID: 1}))
	})
	t.Run("same title sorted by id", func(t *testing.T) {
		twin := &Place{Title: "Office"}
		require.NoError(t, twin.Create(s, &user.User{ID: 1}))
		insertTestRows(t, s, &TaskPlace{TaskID: 22, PlaceID: twin.ID})
		places := readTaskPlaces(t, s, 22, &user.User{ID: 1})
		require.Len(t, places, 3)
		assert.Equal(t, int64(2), places[0].ID)
		assert.Equal(t, twin.ID, places[1].ID)
	})
	t.Run("someone else sees only id and title", func(t *testing.T) {
		task := &Task{ID: 49}
		require.NoError(t, task.ReadOne(s, &user.User{ID: 14}))
		encoded, err := json.Marshal(task)
		require.NoError(t, err)

		var fields map[string]any
		require.NoError(t, json.Unmarshal(encoded, &fields))
		assert.Equal(t, []any{map[string]any{
			"id":    float64(4),
			"title": "Home",
		}}, fields["places"])
		for _, secret := range []string{"Secret Street", "33.85", "151.2", "latitude", "radius"} {
			assert.NotContains(t, string(encoded), secret)
		}
	})
	t.Run("absent for a link share", func(t *testing.T) {
		insertTestRows(t, s, &TaskPlace{TaskID: 1, PlaceID: 1})
		assert.Len(t, readTaskPlaces(t, s, 1, &user.User{ID: 1}), 1)

		task := &Task{ID: 1}
		require.NoError(t, task.ReadOne(s, &LinkSharing{ID: 1, ProjectID: 1, Permission: PermissionRead}))
		encoded, err := json.Marshal(task)
		require.NoError(t, err)
		assert.NotContains(t, string(encoded), `"places"`)
	})
	t.Run("absent without places", func(t *testing.T) {
		task := &Task{ID: 2}
		require.NoError(t, task.ReadOne(s, &user.User{ID: 1}))
		encoded, err := json.Marshal(task)
		require.NoError(t, err)
		assert.NotContains(t, string(encoded), `"places"`)
	})
}

func TestTaskPlace_CanCreate(t *testing.T) {
	db.LoadAndAssertFixtures(t)
	s := db.NewSession()
	defer s.Close()

	// Project 9 and 10 are shared with user 1, read only and with write access.
	const (
		readOnlyTask = 18
		writableTask = 19
	)

	for name, tt := range map[string]struct {
		link TaskPlace
		auth web.Auth
		want bool
	}{
		"own place, own task": {
			link: TaskPlace{TaskID: 1, PlaceID: 1},
			auth: &user.User{ID: 1},
			want: true,
		},
		"own place, shared task with write access": {
			link: TaskPlace{TaskID: writableTask, PlaceID: 1},
			auth: &user.User{ID: 1},
			want: true,
		},
		"own place, shared task with read access": {
			link: TaskPlace{TaskID: readOnlyTask, PlaceID: 1},
			auth: &user.User{ID: 1},
		},
		"own place, inaccessible task": {
			link: TaskPlace{TaskID: 34, PlaceID: 1},
			auth: &user.User{ID: 1},
		},
		"place of someone else, own task": {
			link: TaskPlace{TaskID: 1, PlaceID: 5},
			auth: &user.User{ID: 1},
		},
		"visible place of the task's owner": {
			link: TaskPlace{TaskID: 49, PlaceID: 4},
			auth: &user.User{ID: 14},
		},
		"link share with write access": {
			link: TaskPlace{TaskID: 13, PlaceID: 1},
			auth: &LinkSharing{
				ID:         1,
				ProjectID:  2,
				Permission: PermissionWrite,
			},
		},
	} {
		t.Run(name, func(t *testing.T) {
			can, err := tt.link.CanCreate(s, tt.auth)
			require.NoError(t, err)
			assert.Equal(t, tt.want, can)
		})
	}

	t.Run("missing place", func(t *testing.T) {
		for _, id := range []int64{0, 9999} {
			_, err := (&TaskPlace{TaskID: 1, PlaceID: id}).CanCreate(s, &user.User{ID: 1})
			require.ErrorIs(t, err, ErrPlaceDoesNotExist{ID: id})
		}
	})
	t.Run("missing task", func(t *testing.T) {
		_, err := (&TaskPlace{TaskID: 9999, PlaceID: 1}).CanCreate(s, &user.User{ID: 1})
		require.True(t, IsErrTaskDoesNotExist(err))
	})
}

func TestTaskPlace_CanDelete(t *testing.T) {
	db.LoadAndAssertFixtures(t)
	s := db.NewSession()
	defer s.Close()
	insertTestRows(t, s,
		&TaskPlace{TaskID: 1, PlaceID: 4},
		&TaskPlace{TaskID: 13, PlaceID: 4},
		&TaskPlace{TaskID: 18, PlaceID: 1},
	)

	for name, tt := range map[string]struct {
		link TaskPlace
		auth web.Auth
		want bool
	}{
		"own place": {
			link: TaskPlace{TaskID: 23, PlaceID: 1},
			auth: &user.User{ID: 1},
			want: true,
		},
		"place of someone else on a writable task": {
			link: TaskPlace{TaskID: 1, PlaceID: 4},
			auth: &user.User{ID: 1},
			want: true,
		},
		"own place on a read only task": {
			link: TaskPlace{TaskID: 18, PlaceID: 1},
			auth: &user.User{ID: 1},
		},
		"unrelated user": {
			link: TaskPlace{TaskID: 23, PlaceID: 1},
			auth: &user.User{ID: 13},
		},
		"place which is not on the task": {
			link: TaskPlace{TaskID: 23, PlaceID: 2},
			auth: &user.User{ID: 1},
		},
		"no place id": {
			link: TaskPlace{TaskID: 23},
			auth: &user.User{ID: 1},
		},
		"link share with write access": {
			link: TaskPlace{TaskID: 13, PlaceID: 4},
			auth: &LinkSharing{
				ID:         2,
				ProjectID:  2,
				Permission: PermissionWrite,
			},
		},
	} {
		t.Run(name, func(t *testing.T) {
			can, err := tt.link.CanDelete(s, tt.auth)
			require.NoError(t, err)
			assert.Equal(t, tt.want, can)
		})
	}
}

func TestTaskPlace_ReadAll(t *testing.T) {
	db.LoadAndAssertFixtures(t)
	s := db.NewSession()
	defer s.Close()

	t.Run("owner", func(t *testing.T) {
		result, count, total, err := (&TaskPlace{TaskID: 22}).ReadAll(s, &user.User{ID: 1}, "", 1, 50)
		require.NoError(t, err)
		assert.Equal(t, []*TaskPlaceReference{officeReference, supermarketReference}, result)
		assert.Equal(t, 2, count)
		assert.Equal(t, int64(2), total)
	})
	t.Run("search and pagination", func(t *testing.T) {
		result, _, total, err := (&TaskPlace{TaskID: 22}).ReadAll(s, &user.User{ID: 1}, "market", 1, 50)
		require.NoError(t, err)
		assert.Equal(t, []*TaskPlaceReference{supermarketReference}, result)
		assert.Equal(t, int64(1), total)

		result, _, total, err = (&TaskPlace{TaskID: 22}).ReadAll(s, &user.User{ID: 1}, "", 2, 1)
		require.NoError(t, err)
		assert.Equal(t, []*TaskPlaceReference{supermarketReference}, result)
		assert.Equal(t, int64(2), total)
	})
	t.Run("someone else who can read the task", func(t *testing.T) {
		result, _, _, err := (&TaskPlace{TaskID: 49}).ReadAll(s, &user.User{ID: 14}, "", 1, 50)
		require.NoError(t, err)
		assert.Equal(t, []*TaskPlaceReference{
			{
				ID:    4,
				Title: "Home",
			},
		}, result)
	})
	t.Run("forbidden", func(t *testing.T) {
		for name, tt := range map[string]struct {
			taskID int64
			auth   web.Auth
		}{
			"unrelated user": {
				taskID: 49,
				auth:   &user.User{ID: 13},
			},
			"link share": {
				taskID: 1,
				auth: &LinkSharing{
					ID:         1,
					ProjectID:  1,
					Permission: PermissionAdmin,
				},
			},
		} {
			link := &TaskPlace{TaskID: tt.taskID}
			can, _, err := link.CanRead(s, tt.auth)
			require.NoError(t, err, name)
			assert.False(t, can, name)
			_, _, _, err = link.ReadAll(s, tt.auth, "", 1, 50)
			require.True(t, IsErrNoPermissionToSeeTask(err), name)
		}
	})
}

func TestTaskPlace_Create(t *testing.T) {
	db.LoadAndAssertFixtures(t)
	events.ClearDispatchedEvents()
	s := db.NewSession()
	defer s.Close()
	u := &user.User{ID: 1}

	link := &TaskPlace{
		ID:      1,
		TaskID:  1,
		PlaceID: 1,
	}
	require.NoError(t, link.Create(s, u))
	require.ErrorIs(t, (&TaskPlace{TaskID: 1, PlaceID: 1}).Create(s, u), ErrPlaceIsAlreadyOnTask{PlaceID: 1, TaskID: 1})
	require.NoError(t, s.Commit())
	events.DispatchPending(context.Background(), s)

	db.AssertExists(t, "task_places", map[string]interface{}{"task_id": 1, "place_id": 1}, false)
	db.AssertExists(t, "task_places", map[string]interface{}{"id": 1, "task_id": 23}, false)
	assertTaskAndProjectBumped(t, 1, 1)
}

// Fresh installs create the tables from the model tags instead of running the migration.
func TestTaskPlace_FreshSchema(t *testing.T) {
	db.LoadAndAssertFixtures(t)

	t.Run("indexes", func(t *testing.T) {
		tables, err := x.DBMetas()
		require.NoError(t, err)
		found := map[string]int{}
		for _, table := range tables {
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
	t.Run("a place can be on a task only once", func(t *testing.T) {
		s := db.NewSession()
		defer s.Close()
		link := func() *TaskPlace {
			return &TaskPlace{
				TaskID:  1,
				PlaceID: 1,
			}
		}
		insertTestRows(t, s, link())
		_, err := s.Insert(link())
		require.Error(t, err)
	})
}

func TestTaskPlace_CreateAfterPlaceIsGone(t *testing.T) {
	u := &user.User{ID: 1}

	t.Run("deleted since the permission check", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()
		link := &TaskPlace{
			TaskID:  1,
			PlaceID: 1,
		}
		can, err := link.CanCreate(s, u)
		require.NoError(t, err)
		require.True(t, can)
		require.NoError(t, (&Place{ID: 1}).Delete(s, u))

		require.ErrorIs(t, link.Create(s, u), ErrPlaceDoesNotExist{ID: 1})
		exists, err := link.exists(s)
		require.NoError(t, err)
		assert.False(t, exists)
	})
	t.Run("not the place of the user", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()
		link := &TaskPlace{
			TaskID:  1,
			PlaceID: 5,
		}
		require.ErrorIs(t, link.Create(s, u), ErrPlaceDoesNotExist{ID: 5})
	})
}

func TestTaskPlaces_ConcurrentPlaceDelete(t *testing.T) {
	if db.Type() != schemas.MYSQL && db.Type() != schemas.POSTGRES {
		t.Skip("Requires concurrent write transactions") //nolint:forbidigo // shared-cache SQLite test DB cannot run concurrent writers
	}
	files.InitTestFileFixtures(t)
	u := &user.User{ID: 1}
	attach := func(s *xorm.Session) error {
		return (&TaskPlace{TaskID: 1, PlaceID: 1}).Create(s, u)
	}
	duplicate := func(s *xorm.Session) error {
		return (&TaskDuplicate{TaskID: 23}).Create(s, u)
	}
	deletePlace := func(s *xorm.Session) error {
		return (&Place{ID: 1}).Delete(s, u)
	}
	deleteOwner := func(s *xorm.Session) error {
		return deleteUserPlaces(s, 1)
	}

	for name, tt := range map[string]struct {
		first   func(s *xorm.Session) error
		second  func(s *xorm.Session) error
		wantErr error
	}{
		"attach while the place is being deleted": {
			first:   deletePlace,
			second:  attach,
			wantErr: ErrPlaceDoesNotExist{ID: 1},
		},
		"attach while the owner is being deleted": {
			first:   deleteOwner,
			second:  attach,
			wantErr: ErrPlaceDoesNotExist{ID: 1},
		},
		"delete the place while it is being attached": {
			first:  attach,
			second: deletePlace,
		},
		"delete the owner while a place is being attached": {
			first:  attach,
			second: deleteOwner,
		},
		"duplicate while the place is being deleted": {
			first:  deletePlace,
			second: duplicate,
		},
		"delete the place while a task is being duplicated": {
			first:  duplicate,
			second: deletePlace,
		},
	} {
		t.Run(name, func(t *testing.T) {
			db.LoadAndAssertFixtures(t)
			ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
			defer cancel()
			first := db.NewSession().Context(ctx)
			defer first.Close()
			defer events.CleanupPending(first)
			require.NoError(t, tt.first(first))

			result := make(chan error, 1)
			go func() {
				second := db.NewSession().Context(ctx)
				defer second.Close()
				defer events.CleanupPending(second)
				err := tt.second(second)
				if err == nil {
					err = second.Commit()
				}
				result <- err
			}()
			select {
			case err := <-result:
				t.Fatalf("The second transaction did not wait for the first one: %v", err)
			case <-time.After(300 * time.Millisecond):
			}
			require.NoError(t, first.Commit())
			if tt.wantErr != nil {
				require.ErrorIs(t, <-result, tt.wantErr)
			} else {
				require.NoError(t, <-result)
			}

			db.AssertMissing(t, "places", map[string]interface{}{"id": 1})
			db.AssertMissing(t, "task_places", map[string]interface{}{"place_id": 1})
		})
	}
}

func TestTaskPlace_Delete(t *testing.T) {
	db.LoadAndAssertFixtures(t)
	events.ClearDispatchedEvents()
	s := db.NewSession()
	defer s.Close()

	require.NoError(t, (&TaskPlace{TaskID: 22, PlaceID: 1}).Delete(s, &user.User{ID: 1}))
	require.NoError(t, s.Commit())
	events.DispatchPending(context.Background(), s)

	db.AssertMissing(t, "task_places", map[string]interface{}{"task_id": 22, "place_id": 1})
	db.AssertExists(t, "task_places", map[string]interface{}{"task_id": 22, "place_id": 2}, false)
	db.AssertExists(t, "task_places", map[string]interface{}{"task_id": 23, "place_id": 1}, false)
	db.AssertExists(t, "places", map[string]interface{}{"id": 1}, false)
	assertTaskAndProjectBumped(t, 22, 33)
}

func assertTaskAndProjectBumped(t *testing.T, taskID, projectID int64) {
	t.Helper()
	s := db.NewSession()
	defer s.Close()

	task, err := GetTaskByIDSimple(s, taskID)
	require.NoError(t, err)
	assert.Greater(t, task.Updated.Year(), 2018)
	project, err := GetProjectSimpleByID(s, projectID)
	require.NoError(t, err)
	assert.Greater(t, project.Updated.Year(), 2018)

	dispatched := events.GetDispatchedEvents((&TaskUpdatedEvent{}).Name())
	require.Len(t, dispatched, 1)
	assert.Equal(t, taskID, dispatched[0].(*TaskUpdatedEvent).Task.ID)
}

func TestTask_ForgedPlacesAreIgnored(t *testing.T) {
	u := &user.User{ID: 1}
	assertClean := func(t *testing.T, s *xorm.Session, task *Task, links int64) {
		t.Helper()
		assert.Empty(t, task.Places, "the response must not echo what the client sent")
		count, err := s.Where("task_id = ?", task.ID).Count(&TaskPlace{})
		require.NoError(t, err)
		assert.Equal(t, links, count)

		require.NoError(t, s.Commit())
		events.DispatchPending(context.Background(), s)
		for _, name := range []string{(&TaskCreatedEvent{}).Name(), (&TaskUpdatedEvent{}).Name(), (&TasksBatchCreatedEvent{}).Name()} {
			for _, event := range events.GetDispatchedEvents(name) {
				encoded, err := json.Marshal(event)
				require.NoError(t, err)
				assert.NotContains(t, string(encoded), "forged")
			}
		}
	}
	setup := func(t *testing.T) *xorm.Session {
		t.Helper()
		db.LoadAndAssertFixtures(t)
		events.ClearDispatchedEvents()
		s := db.NewSession()
		t.Cleanup(func() { s.Close() })
		return s
	}

	t.Run("create", func(t *testing.T) {
		s := setup(t)
		task := &Task{
			Title:     "new",
			ProjectID: 1,
			Places:    forgedPlaces(),
		}
		require.NoError(t, task.Create(s, u))
		assertClean(t, s, task, 0)
	})
	t.Run("bulk create", func(t *testing.T) {
		s := setup(t)
		task := &Task{
			Title:  "new",
			Places: forgedPlaces(),
		}
		require.NoError(t, (&BulkTaskCreation{ProjectID: 1, Tasks: []*Task{task}}).Create(s, u))
		assertClean(t, s, task, 0)
	})
	t.Run("import", func(t *testing.T) {
		s := setup(t)
		task := &Task{
			Title:  "imported",
			Places: forgedPlaces(),
		}
		require.NoError(t, CreateTasksForImport(s, 1, []*Task{task}, u))
		assertClean(t, s, task, 0)
	})
	t.Run("update", func(t *testing.T) {
		s := setup(t)
		task := &Task{
			ID:     23,
			Title:  "updated",
			Places: forgedPlaces(),
		}
		require.NoError(t, task.Update(s, u))
		assertClean(t, s, task, 1)
		assert.Equal(t, []*TaskPlaceReference{supermarketReference}, readTaskPlaces(t, s, 23, u))
	})
	t.Run("bulk update", func(t *testing.T) {
		s := setup(t)
		bulk := &BulkTask{
			TaskIDs: []int64{23},
			Fields:  []string{"title"},
			Values: &Task{
				Title:  "updated",
				Places: forgedPlaces(),
			},
		}
		require.NoError(t, bulk.Update(s, u))
		require.Len(t, bulk.Tasks, 1)
		assertClean(t, s, bulk.Tasks[0], 1)
	})
}

func TestTaskPlaces_DuplicateTask(t *testing.T) {
	files.InitTestFileFixtures(t)
	db.LoadAndAssertFixtures(t)
	s := db.NewSession()
	defer s.Close()

	t.Run("own places are copied", func(t *testing.T) {
		duplicate := &TaskDuplicate{TaskID: 22}
		require.NoError(t, duplicate.Create(s, &user.User{ID: 1}))
		assert.Equal(t, []*TaskPlaceReference{officeReference, supermarketReference}, duplicate.Task.Places)
	})
	t.Run("places of others are dropped", func(t *testing.T) {
		place := &Place{Title: "User 6's place"}
		require.NoError(t, place.Create(s, &user.User{ID: 6}))
		insertTestRows(t, s,
			&TaskPlace{TaskID: 19, PlaceID: place.ID},
			&TaskPlace{TaskID: 19, PlaceID: 1},
		)

		// Shared with user 1 with write access.
		duplicate := &TaskDuplicate{TaskID: 19}
		require.NoError(t, duplicate.Create(s, &user.User{ID: 1}))
		assert.Equal(t, []*TaskPlaceReference{supermarketReference}, duplicate.Task.Places)
		assert.Len(t, readTaskPlaces(t, s, 19, &user.User{ID: 1}), 2, "the original keeps both")
	})
	t.Run("a link share copies none", func(t *testing.T) {
		insertTestRows(t, s, &TaskPlace{TaskID: 13, PlaceID: 1})
		share := &LinkSharing{ID: 2}
		has, err := s.Get(share)
		require.NoError(t, err)
		require.True(t, has)

		duplicate := &TaskDuplicate{TaskID: 13}
		require.NoError(t, duplicate.Create(s, share))
		count, err := s.Where("task_id = ?", duplicate.Task.ID).Count(&TaskPlace{})
		require.NoError(t, err)
		assert.Zero(t, count)
	})
}

func TestTaskPlaces_DuplicateProject(t *testing.T) {
	files.InitTestFileFixtures(t)

	duplicatedPlaces := func(t *testing.T, projectID int64, title string, doer *user.User) []*TaskPlaceReference {
		t.Helper()
		s := db.NewSession()
		defer s.Close()
		duplicate := &ProjectDuplicate{ProjectID: projectID}
		can, err := duplicate.CanCreate(s, doer)
		require.NoError(t, err)
		require.True(t, can)
		require.NoError(t, duplicate.Create(s, doer))

		task := &Task{}
		has, err := s.Where("project_id = ? AND title = ?", duplicate.Project.ID, title).Get(task)
		require.NoError(t, err)
		require.True(t, has)
		return readTaskPlaces(t, s, task.ID, doer)
	}

	t.Run("own places are copied", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		assert.Equal(t, []*TaskPlaceReference{officeReference, supermarketReference}, duplicatedPlaces(t, 33, "task #22", &user.User{ID: 1}))
	})
	t.Run("places of others are dropped", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		assert.Empty(t, duplicatedPlaces(t, 41, "task #49 in hierarchy parent", &user.User{ID: 14}))
	})
}

// More links than fit into one insert: SQLite allows 32,766 parameters, Postgres and MySQL 65,535.
func TestCopyTaskPlaces_ManyLinks(t *testing.T) {
	db.LoadAndAssertFixtures(t)
	s := db.NewSession()
	defer s.Close()

	const (
		taskCount    = 450
		placeCount   = 50
		firstTaskID  = 100_000
		firstCopyID  = 200_000
		firstPlaceID = 1000
	)
	for i := int64(0); i < placeCount; i++ {
		insertTestRows(t, s, &Place{
			ID:      firstPlaceID + i,
			Title:   "Many",
			OwnerID: 1,
		})
	}
	newTaskIDs := make(map[int64]int64, taskCount)
	for i := int64(0); i < taskCount; i++ {
		newTaskIDs[firstTaskID+i] = firstCopyID + i
		links := make([]*TaskPlace, 0, placeCount)
		for j := int64(0); j < placeCount; j++ {
			links = append(links, &TaskPlace{
				TaskID:  firstTaskID + i,
				PlaceID: firstPlaceID + j,
			})
		}
		_, err := s.Insert(&links)
		require.NoError(t, err)
	}

	require.NoError(t, copyTaskPlaces(s, newTaskIDs, &user.User{ID: 1}))

	count, err := s.Where("task_id >= ?", firstCopyID).Count(&TaskPlace{})
	require.NoError(t, err)
	assert.EqualValues(t, taskCount*placeCount, count)
}

func TestDeleteUser_RemovesPlaces(t *testing.T) {
	db.LoadAndAssertFixtures(t)
	notifications.Fake()
	t.Cleanup(notifications.Unfake)
	s := db.NewSession()
	defer s.Close()

	u, err := user.GetUserByID(s, 1)
	require.NoError(t, err)
	require.NoError(t, DeleteUser(s, u))
	require.NoError(t, s.Commit())

	db.AssertMissing(t, "places", map[string]interface{}{"owner_id": 1})
	for _, id := range []int64{1, 2, 3} {
		db.AssertMissing(t, "task_places", map[string]interface{}{"place_id": id})
	}
	db.AssertExists(t, "tasks", map[string]interface{}{"id": 22}, false)
	db.AssertExists(t, "places", map[string]interface{}{"id": 4}, false)
	db.AssertExists(t, "task_places", map[string]interface{}{"place_id": 4}, false)
}

func TestExportPlaces(t *testing.T) {
	db.LoadAndAssertFixtures(t)
	files.InitTestFileFixtures(t)
	notifications.Fake()
	t.Cleanup(notifications.Unfake)

	export := func(t *testing.T, userID int64) map[string]string {
		t.Helper()
		s := db.NewSession()
		defer s.Close()
		u, err := user.GetUserByID(s, userID)
		require.NoError(t, err)
		_, err = ExportUserData(s, u)
		require.NoError(t, err)
		require.NoError(t, s.Commit())

		exportFile := &files.File{ID: u.ExportFileID}
		require.NoError(t, exportFile.LoadFileByID())
		defer exportFile.File.Close()
		raw, err := io.ReadAll(exportFile.File)
		require.NoError(t, err)
		archive, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
		require.NoError(t, err)

		contents := map[string]string{}
		for _, name := range []string{"places.json", "data.json"} {
			entry, err := archive.Open(name)
			require.NoError(t, err)
			content, err := io.ReadAll(entry)
			require.NoError(t, err)
			require.NoError(t, entry.Close())
			contents[name] = string(content)
		}
		return contents
	}

	t.Run("own places with their spots", func(t *testing.T) {
		exported := export(t, 1)
		places := []*Place{}
		require.NoError(t, json.Unmarshal([]byte(exported["places.json"]), &places))
		assert.Equal(t, []int64{1, 2, 3}, placeIDs(places))
		require.Len(t, places[0].Spots, 2)
		assert.Equal(t, "Main Street 1", places[0].Spots[0].Address)
		assert.NotContains(t, exported["data.json"], "Main Street 1")
	})
	t.Run("nothing but the title of other people's places", func(t *testing.T) {
		exported := export(t, 14)
		assert.JSONEq(t, `[]`, exported["places.json"])
		assert.Contains(t, exported["data.json"], `"places":[{"id":4,"title":"Home"}]`)
		assert.NotContains(t, exported["data.json"], "Secret Street")
	})
}

func TestTaskPlaces_DeletedTaskEvent(t *testing.T) {
	db.LoadAndAssertFixtures(t)
	events.ClearDispatchedEvents()
	s := db.NewSession()
	defer s.Close()

	require.NoError(t, (&Task{ID: 23}).Delete(s, &user.User{ID: 1}))
	require.NoError(t, s.Commit())
	events.DispatchPending(context.Background(), s)

	dispatched := events.GetDispatchedEvents((&TaskDeletedEvent{}).Name())
	require.Len(t, dispatched, 1)
	encoded, err := json.Marshal(dispatched[0])
	require.NoError(t, err)
	assert.Contains(t, string(encoded), "Supermarket")
	assert.NotContains(t, string(encoded), "Main Street", "webhooks and notifications get this copy")
	db.AssertExists(t, "task_places", map[string]interface{}{"task_id": 23}, false)
}
