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

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"xorm.io/xorm"
)

// nextWeekdayIn returns the first day on or after from that falls on day.
func nextWeekdayIn(from time.Time, day time.Weekday) time.Time {
	return from.AddDate(0, 0, (int(day)-int(from.Weekday())+7)%7)
}

// setRepeatSettings puts user 1 in Berlin with the given work week.
func setRepeatSettings(t *testing.T, s *xorm.Session, workDays int) {
	t.Helper()
	_, err := s.ID(1).Cols("timezone", "work_days").Update(&user.User{Timezone: "Europe/Berlin", WorkDays: workDays})
	require.NoError(t, err)
}

func TestRepeatContextForCreator(t *testing.T) {
	db.LoadAndAssertFixtures(t)
	s := db.NewSession()
	defer s.Close()

	// User 17 is disabled and 18 locked; the tasks they created keep repeating on their settings.
	for _, id := range []int64{17, 18} {
		_, err := s.ID(id).Cols("timezone", "work_days").Update(&user.User{Timezone: "Asia/Tokyo", WorkDays: 0b0011111})
		require.NoError(t, err)

		rc, err := repeatContextForCreator(s, id)
		require.NoError(t, err, id)
		assert.Equal(t, "Asia/Tokyo", rc.loc.String(), id)
		assert.Equal(t, 0b0011111, rc.workDays, id)
	}

	rc, err := repeatContextForCreator(s, 9999)
	require.NoError(t, err)
	assert.Equal(t, defaultRepeatContext(), rc)
}

func TestTask_RepeatCalendarFields(t *testing.T) {
	u := &user.User{ID: 1}
	berlin, err := time.LoadLocation("Europe/Berlin")
	require.NoError(t, err)
	// Far enough ahead that marking a task done never has to skip missed occurrences.
	due := nextWeekdayIn(time.Date(2099, 1, 5, 9, 0, 0, 0, berlin), time.Monday)

	createWorkdayTask := func(t *testing.T, s *xorm.Session) *Task {
		t.Helper()
		task := &Task{Title: "workdays", ProjectID: 1, DueDate: due, RepeatUnit: RepeatUnitWeekday}
		require.NoError(t, task.Create(s, u))
		return task
	}

	t.Run("create derives the legacy fields", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()

		task := createWorkdayTask(t, s)
		require.NoError(t, s.Commit())

		assert.Equal(t, int64(1), task.RepeatInterval)
		db.AssertExists(t, "tasks", map[string]interface{}{
			"id":              task.ID,
			"repeat_unit":     "weekday",
			"repeat_interval": 1,
			"repeat_weekdays": 0,
			"repeat_after":    86400,
			"repeat_mode":     TaskRepeatModeDefault,
		}, false)
	})

	t.Run("create from the legacy fields fills in the calendar fields", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()

		task := &Task{Title: "fortnightly", ProjectID: 1, RepeatAfter: 2 * 7 * 86400, RepeatMode: TaskRepeatModeFromCurrentDate}
		require.NoError(t, task.Create(s, u))
		require.NoError(t, s.Commit())

		db.AssertExists(t, "tasks", map[string]interface{}{
			"id":                     task.ID,
			"repeat_unit":            "week",
			"repeat_interval":        2,
			"repeat_from_completion": true,
			"repeat_after":           2 * 7 * 86400,
			"repeat_mode":            TaskRepeatModeFromCurrentDate,
		}, false)
	})

	t.Run("an older client saving the task keeps a repeat it can't express", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()

		task := createWorkdayTask(t, s)
		// What a client that only knows repeat_after and repeat_mode sends back.
		older := &Task{ID: task.ID, Title: "renamed", ProjectID: 1, DueDate: due, RepeatAfter: task.RepeatAfter, RepeatMode: task.RepeatMode}
		require.NoError(t, older.Update(s, u))
		require.NoError(t, s.Commit())

		assert.Equal(t, RepeatUnitWeekday, older.RepeatUnit)
		db.AssertExists(t, "tasks", map[string]interface{}{
			"id":          task.ID,
			"title":       "renamed",
			"repeat_unit": "weekday",
		}, false)
	})

	t.Run("a client echoing the calendar fields can still change the legacy pair", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()

		task := &Task{Title: "daily", ProjectID: 1, DueDate: due, RepeatUnit: RepeatUnitDay}
		require.NoError(t, task.Create(s, u))
		// A patch on /api/v2 and a script that edits the task it fetched both send
		// the stored calendar fields along with the repeat_after they changed.
		weekly := &Task{ID: task.ID, Title: "daily", ProjectID: 1, DueDate: due, RepeatUnit: RepeatUnitDay, RepeatInterval: 1, RepeatAfter: 7 * 86400}
		require.NoError(t, weekly.Update(s, u))
		assert.Equal(t, RepeatUnitWeek, weekly.RepeatUnit)
		assert.Equal(t, int64(1), weekly.RepeatInterval)

		stopped := &Task{ID: task.ID, Title: "daily", ProjectID: 1, DueDate: due, RepeatUnit: RepeatUnitWeek, RepeatInterval: 1}
		require.NoError(t, stopped.Update(s, u))
		require.NoError(t, s.Commit())

		db.AssertExists(t, "tasks", map[string]interface{}{
			"id":              task.ID,
			"repeat_unit":     "",
			"repeat_interval": 0,
			"repeat_after":    0,
		}, false)
	})

	t.Run("a client changing the calendar fields overrides the legacy pair it echoes", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()

		task := &Task{Title: "daily", ProjectID: 1, DueDate: due, RepeatUnit: RepeatUnitDay}
		require.NoError(t, task.Create(s, u))
		yearly := &Task{ID: task.ID, Title: "daily", ProjectID: 1, DueDate: due, RepeatUnit: RepeatUnitYear, RepeatInterval: 1, RepeatAfter: task.RepeatAfter}
		require.NoError(t, yearly.Update(s, u))
		require.NoError(t, s.Commit())

		db.AssertExists(t, "tasks", map[string]interface{}{
			"id":           task.ID,
			"repeat_unit":  "year",
			"repeat_after": 365 * 86400,
		}, false)
	})

	t.Run("an older client saving a repeat_mode from before it was checked", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()

		task := &Task{Title: "weekly", ProjectID: 1, DueDate: due, RepeatAfter: 7 * 86400}
		require.NoError(t, task.Create(s, u))
		_, err := s.ID(task.ID).Cols("repeat_mode").Update(&Task{RepeatMode: 3})
		require.NoError(t, err)

		older := &Task{ID: task.ID, Title: "renamed", ProjectID: 1, DueDate: due, RepeatAfter: 7 * 86400, RepeatMode: 3}
		require.NoError(t, older.Update(s, u))
		require.NoError(t, s.Commit())

		db.AssertExists(t, "tasks", map[string]interface{}{
			"id":          task.ID,
			"title":       "renamed",
			"repeat_unit": "week",
			"repeat_mode": 0,
		}, false)

		changed := &Task{ID: task.ID, Title: "renamed", ProjectID: 1, DueDate: due, RepeatAfter: 7 * 86400, RepeatMode: 4}
		require.ErrorAs(t, changed.Update(s, u), &ErrInvalidTaskRepeatMode{})
	})

	t.Run("an older client changing the repeat replaces it", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()

		task := createWorkdayTask(t, s)
		older := &Task{ID: task.ID, Title: "every 3 days", ProjectID: 1, DueDate: due, RepeatAfter: 3 * 86400}
		require.NoError(t, older.Update(s, u))
		require.NoError(t, s.Commit())

		db.AssertExists(t, "tasks", map[string]interface{}{
			"id":              task.ID,
			"repeat_unit":     "day",
			"repeat_interval": 3,
			"repeat_after":    3 * 86400,
		}, false)
	})

	t.Run("a calendar update replaces the legacy fields", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()

		task := createWorkdayTask(t, s)
		task.RepeatUnit = RepeatUnitMonth
		task.RepeatInterval = 1
		require.NoError(t, task.Update(s, u))
		require.NoError(t, s.Commit())

		db.AssertExists(t, "tasks", map[string]interface{}{
			"id":           task.ID,
			"repeat_unit":  "month",
			"repeat_after": 0,
			"repeat_mode":  TaskRepeatModeMonth,
		}, false)
	})

	t.Run("clearing the repeat", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()

		task := createWorkdayTask(t, s)
		task.RepeatUnit = RepeatUnitNone
		task.RepeatAfter = 0
		require.NoError(t, task.Update(s, u))
		require.NoError(t, s.Commit())

		db.AssertExists(t, "tasks", map[string]interface{}{
			"id":              task.ID,
			"repeat_unit":     "",
			"repeat_interval": 0,
			"repeat_after":    0,
		}, false)
	})

	t.Run("a partial update naming repeat_unit clears the repeat", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()

		task := createWorkdayTask(t, s)
		partial := &Task{ID: task.ID}
		require.NoError(t, partial.updateSingleTask(s, u, []string{"repeat_unit"}))
		require.NoError(t, s.Commit())

		db.AssertExists(t, "tasks", map[string]interface{}{
			"id":           task.ID,
			"title":        "workdays",
			"repeat_unit":  "",
			"repeat_after": 0,
		}, false)
	})

	t.Run("a partial update of repeat_after converts", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()

		task := createWorkdayTask(t, s)
		partial := &Task{ID: task.ID, RepeatAfter: 3600}
		require.NoError(t, partial.updateSingleTask(s, u, []string{"repeat_after"}))
		require.NoError(t, s.Commit())

		db.AssertExists(t, "tasks", map[string]interface{}{
			"id":           task.ID,
			"repeat_unit":  "hour",
			"repeat_after": 3600,
		}, false)
	})

	t.Run("invalid calendar fields are rejected", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()

		for _, task := range []*Task{
			{RepeatUnit: "fortnight"},
			{RepeatUnit: RepeatUnitDay, RepeatInterval: -1},
			{RepeatUnit: RepeatUnitYear, RepeatInterval: 11},
			{RepeatUnit: RepeatUnitWeekday, RepeatWeekdays: 128},
		} {
			task.Title = "invalid"
			task.ProjectID = 1
			err := task.Create(s, u)
			require.Error(t, err, "%+v", task)
			assert.True(t, IsErrInvalidTaskRepeatRule(err), "%+v: %v", task, err)
		}
	})

	t.Run("monthly repeats return to the 31st after a short month", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()
		setRepeatSettings(t, s, 0)

		task := &Task{
			Title:      "rent",
			ProjectID:  1,
			DueDate:    time.Date(2099, 1, 31, 9, 0, 0, 0, berlin),
			RepeatUnit: RepeatUnitMonth,
		}
		require.NoError(t, task.Create(s, u))
		assert.Equal(t, 31, task.RepeatAnchorDay)

		task.Done = true
		require.NoError(t, task.Update(s, u))
		assert.False(t, task.Done)
		assert.True(t, time.Date(2099, 2, 28, 9, 0, 0, 0, berlin).Equal(task.DueDate), task.DueDate.In(berlin).String())
		assert.Equal(t, 31, task.RepeatAnchorDay)

		task.Done = true
		require.NoError(t, task.Update(s, u))
		assert.True(t, time.Date(2099, 3, 31, 9, 0, 0, 0, berlin).Equal(task.DueDate), task.DueDate.In(berlin).String())
		require.NoError(t, s.Commit())
	})

	t.Run("moving the due date moves the anchor", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()
		setRepeatSettings(t, s, 0)

		task := &Task{
			Title:      "rent",
			ProjectID:  1,
			DueDate:    time.Date(2099, 1, 31, 9, 0, 0, 0, berlin),
			RepeatUnit: RepeatUnitMonth,
		}
		require.NoError(t, task.Create(s, u))
		task.DueDate = time.Date(2099, 1, 15, 9, 0, 0, 0, berlin)
		require.NoError(t, task.Update(s, u))
		require.NoError(t, s.Commit())

		db.AssertExists(t, "tasks", map[string]interface{}{
			"id":                task.ID,
			"repeat_anchor_day": 15,
		}, false)
	})

	t.Run("a time the clocks skip sits after the gap for one occurrence and then returns", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()
		setRepeatSettings(t, s, 0)

		// In Berlin the clocks go from 02:00 to 03:00 on 2099-03-29.
		task := &Task{
			Title:      "night shift handover",
			ProjectID:  1,
			DueDate:    time.Date(2099, 3, 28, 2, 30, 0, 0, berlin),
			RepeatUnit: RepeatUnitDay,
		}
		require.NoError(t, task.Create(s, u))
		markDone := func() *Task {
			done := &Task{ID: task.ID, Title: task.Title, ProjectID: 1, DueDate: task.DueDate, Done: true, RepeatUnit: RepeatUnitDay}
			require.NoError(t, done.Update(s, u))
			stored := &Task{}
			_, err := s.ID(task.ID).Get(stored)
			require.NoError(t, err)
			task.DueDate = stored.DueDate
			return stored
		}

		moved := markDone()
		assert.True(t, time.Date(2099, 3, 29, 3, 30, 0, 0, berlin).Equal(moved.DueDate), "got %s", moved.DueDate)
		assert.Equal(t, clockShiftedDueDate, moved.RepeatClockShifted)

		// Saving something else leaves the mark alone.
		rename := &Task{ID: task.ID, Title: "handover", ProjectID: 1, DueDate: moved.DueDate, RepeatUnit: RepeatUnitDay}
		require.NoError(t, rename.Update(s, u))
		task.Title = "handover"

		back := markDone()
		assert.True(t, time.Date(2099, 3, 30, 2, 30, 0, 0, berlin).Equal(back.DueDate), "got %s", back.DueDate.In(berlin))
		assert.Equal(t, 0, back.RepeatClockShifted)
		require.NoError(t, s.Commit())
	})

	t.Run("tasks from before anchors get one when they first repeat", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()
		setRepeatSettings(t, s, 0)

		task := &Task{
			Title:      "rent",
			ProjectID:  1,
			DueDate:    time.Date(2099, 1, 31, 9, 0, 0, 0, berlin),
			RepeatUnit: RepeatUnitMonth,
		}
		require.NoError(t, task.Create(s, u))
		_, err := s.ID(task.ID).Cols("repeat_anchor_day").Update(&Task{})
		require.NoError(t, err)

		bucket := &TaskBucket{TaskID: task.ID, BucketID: 3, ProjectViewID: 4, ProjectID: 1}
		require.NoError(t, bucket.Update(s, u))
		require.NoError(t, s.Commit())

		db.AssertExists(t, "tasks", map[string]interface{}{
			"id":                task.ID,
			"done":              false,
			"repeat_anchor_day": 31,
		}, false)
	})

	t.Run("weekday repeats follow the creator's work week", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()
		// Sunday to Thursday
		setRepeatSettings(t, s, 0b0011111)

		thursday := nextWeekdayIn(due, time.Thursday)
		task := &Task{Title: "standup", ProjectID: 1, DueDate: thursday, RepeatUnit: RepeatUnitWeekday}
		require.NoError(t, task.Create(s, u))

		task.Done = true
		require.NoError(t, task.Update(s, u))
		require.NoError(t, s.Commit())
		assert.Equal(t, time.Sunday, task.DueDate.In(berlin).Weekday())
		assert.Equal(t, 9, task.DueDate.In(berlin).Hour())
	})

	t.Run("marking a task done while turning off its repeat keeps buckets and state together", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()

		task := &Task{Title: "weekly", ProjectID: 1, DueDate: due, RepeatUnit: RepeatUnitWeek}
		require.NoError(t, task.Create(s, u))

		// The stored repeat decides: the task reopens for its next week and leaves the done bucket.
		update := &Task{ID: task.ID, Title: "weekly", ProjectID: 1, DueDate: due, Done: true}
		require.NoError(t, update.Update(s, u))
		require.NoError(t, s.Commit())

		db.AssertExists(t, "tasks", map[string]interface{}{
			"id":          task.ID,
			"done":        false,
			"repeat_unit": "",
		}, false)
		db.AssertExists(t, "task_buckets", map[string]interface{}{
			"task_id":         task.ID,
			"project_view_id": 4,
			"bucket_id":       1,
		}, false)
	})

	t.Run("tasks tell which work week and time zone their repeat follows", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()
		// Sunday to Thursday
		setRepeatSettings(t, s, 0b0011111)

		task := createWorkdayTask(t, s)
		assert.Equal(t, 0b0011111, task.RepeatWorkDays, "create")
		assert.Equal(t, "Europe/Berlin", task.RepeatTimeZone, "create")

		read := &Task{ID: task.ID}
		require.NoError(t, read.ReadOne(s, u))
		assert.Equal(t, 0b0011111, read.RepeatWorkDays, "read")
		assert.Equal(t, "Europe/Berlin", read.RepeatTimeZone, "read")

		update := &Task{ID: task.ID, Title: "renamed", ProjectID: 1, DueDate: due, RepeatUnit: RepeatUnitWeekday}
		require.NoError(t, update.Update(s, u))
		assert.Equal(t, 0b0011111, update.RepeatWorkDays, "update")
		assert.Equal(t, "Europe/Berlin", update.RepeatTimeZone, "update")

		// Listed tasks carry them too.
		collection := &TaskCollection{ProjectID: 1}
		result, _, _, err := collection.ReadAll(s, u, "", 1, 50)
		require.NoError(t, err)
		found := false
		for _, listed := range result.([]*Task) {
			if listed.ID == task.ID {
				found = true
				assert.Equal(t, 0b0011111, listed.RepeatWorkDays, "list")
				assert.Equal(t, "Europe/Berlin", listed.RepeatTimeZone, "list")
			}
		}
		assert.True(t, found)
	})

	t.Run("a duplicate keeps the calendar repeat", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()

		task := createWorkdayTask(t, s)
		duplicate := &TaskDuplicate{TaskID: task.ID}
		require.NoError(t, duplicate.Create(s, u))
		require.NoError(t, s.Commit())

		assert.Equal(t, RepeatUnitWeekday, duplicate.Task.RepeatUnit)
		assert.Equal(t, int64(1), duplicate.Task.RepeatInterval)
	})
}

func TestTask_RepeatReopensSubtasks(t *testing.T) {
	u := &user.User{ID: 1}
	berlin, err := time.LoadLocation("Europe/Berlin")
	require.NoError(t, err)
	due := time.Date(2099, 1, 5, 9, 0, 0, 0, berlin)
	childDue := due.Add(-2 * time.Hour)

	relate := func(t *testing.T, s *xorm.Session, taskID, subtaskID int64) {
		t.Helper()
		_, err := s.Insert(&TaskRelation{TaskID: taskID, OtherTaskID: subtaskID, RelationKind: RelationKindSubtask, CreatedByID: 1})
		require.NoError(t, err)
	}
	// A weekly task with a checklist of subtasks: child, and grandchild under it.
	create := func(t *testing.T, s *xorm.Session, subtasks RepeatSubtasks) (parent, child, grandchild *Task) {
		t.Helper()
		setRepeatSettings(t, s, 0)
		parent = &Task{Title: "weekly review", ProjectID: 1, DueDate: due, RepeatUnit: RepeatUnitWeek, RepeatSubtasks: subtasks}
		require.NoError(t, parent.Create(s, u))
		child = &Task{Title: "inbox zero", ProjectID: 1, DueDate: childDue, Done: true}
		require.NoError(t, child.Create(s, u))
		grandchild = &Task{Title: "archive mail", ProjectID: 1, Done: true}
		require.NoError(t, grandchild.Create(s, u))
		relate(t, s, parent.ID, child.ID)
		relate(t, s, child.ID, grandchild.ID)
		return parent, child, grandchild
	}
	markDone := func(t *testing.T, s *xorm.Session, task *Task) {
		t.Helper()
		done := &Task{ID: task.ID, Title: task.Title, ProjectID: 1, DueDate: due, Done: true, RepeatUnit: RepeatUnitWeek, RepeatSubtasks: task.RepeatSubtasks}
		require.NoError(t, done.Update(s, u))
		require.NoError(t, s.Commit())
	}
	assertSubtask := func(t *testing.T, id int64, done bool, dueDate time.Time) {
		t.Helper()
		s := db.NewSession()
		defer s.Close()
		got := &Task{}
		exists, err := s.ID(id).Get(got)
		require.NoError(t, err)
		require.True(t, exists)
		assert.Equal(t, done, got.Done, "done of task %d", id)
		assert.True(t, dueDate.Equal(got.DueDate), "due date of task %d: want %s, got %s", id, dueDate, got.DueDate)
	}

	t.Run("subtasks reopen and move along with the task", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()

		parent, child, grandchild := create(t, s, RepeatSubtasksDefault)
		assert.Equal(t, RepeatSubtasksReopen, parent.RepeatSubtasksDefault)

		// A subtask with a schedule of its own, and one user 1 may only read.
		ownSchedule := &Task{Title: "water plants", ProjectID: 1, DueDate: due.AddDate(0, 0, 3), RepeatUnit: RepeatUnitDay}
		require.NoError(t, ownSchedule.Create(s, u))
		relate(t, s, parent.ID, ownSchedule.ID)
		_, err := s.ID(32).Cols("done").Update(&Task{Done: true})
		require.NoError(t, err)
		relate(t, s, parent.ID, 32)

		markDone(t, s, parent)

		assertSubtask(t, parent.ID, false, due.AddDate(0, 0, 7))
		assertSubtask(t, child.ID, false, childDue.AddDate(0, 0, 7))
		assertSubtask(t, grandchild.ID, false, time.Time{})
		assertSubtask(t, ownSchedule.ID, false, due.AddDate(0, 0, 3))
		assertSubtask(t, 32, true, time.Time{})
		// The reopened subtask left the done bucket for the default one.
		db.AssertMissing(t, "task_buckets", map[string]interface{}{
			"task_id":         child.ID,
			"project_view_id": 4,
			"bucket_id":       3,
		})
		db.AssertExists(t, "task_buckets", map[string]interface{}{
			"task_id":         child.ID,
			"project_view_id": 4,
			"bucket_id":       1,
		}, false)
	})

	t.Run("a subtask in an archived project stays as it is and does not stop the repeat", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()

		parent, child, grandchild := create(t, s, RepeatSubtasksDefault)
		// Project 22 is archived.
		_, err := s.ID(child.ID).Cols("project_id").Update(&Task{ProjectID: 22})
		require.NoError(t, err)

		markDone(t, s, parent)

		assertSubtask(t, parent.ID, false, due.AddDate(0, 0, 7))
		assertSubtask(t, child.ID, true, childDue)
		assertSubtask(t, grandchild.ID, true, time.Time{})
	})

	t.Run("a full default bucket does not stop the repeat", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()

		parent, child, _ := create(t, s, RepeatSubtasksDefault)
		// The done child sits in the done bucket; reopening it moves it to the default one, which is full.
		_, err := s.ID(1).Cols("limit").Update(&Bucket{Limit: 1})
		require.NoError(t, err)

		markDone(t, s, parent)

		assertSubtask(t, parent.ID, false, due.AddDate(0, 0, 7))
		assertSubtask(t, child.ID, false, childDue.AddDate(0, 0, 7))
		db.AssertExists(t, "task_buckets", map[string]interface{}{
			"task_id":         child.ID,
			"project_view_id": 4,
			"bucket_id":       1,
		}, false)
	})

	t.Run("moving the task to another project while marking it done moves the subtasks once", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()

		parent, child, _ := create(t, s, RepeatSubtasksDefault)
		// User 1 may write to project 10.
		_, err := s.ID(parent.ID).Cols("project_id").Update(&Task{ProjectID: 10})
		require.NoError(t, err)

		// Project 1 has a kanban view with a done bucket.
		markDone(t, s, parent)

		assertSubtask(t, parent.ID, false, due.AddDate(0, 0, 7))
		assertSubtask(t, child.ID, false, childDue.AddDate(0, 0, 7))
		// The task repeated, so it waits in the default bucket, not the done one.
		db.AssertExists(t, "task_buckets", map[string]interface{}{
			"task_id":         parent.ID,
			"project_view_id": 4,
			"bucket_id":       1,
		}, false)
	})

	t.Run("keep leaves the subtasks done", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()

		parent, child, _ := create(t, s, RepeatSubtasksKeep)
		markDone(t, s, parent)

		assertSubtask(t, parent.ID, false, due.AddDate(0, 0, 7))
		assertSubtask(t, child.ID, true, childDue)
	})

	t.Run("the creator's setting decides for a task that doesn't", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()

		parent, child, _ := create(t, s, RepeatSubtasksDefault)
		reopening, reopened, _ := create(t, s, RepeatSubtasksReopen)
		_, err := s.ID(1).Cols("keep_subtasks_on_repeat").Update(&user.User{KeepSubtasksOnRepeat: true})
		require.NoError(t, err)

		read := &Task{ID: parent.ID}
		require.NoError(t, read.ReadOne(s, u))
		assert.Equal(t, RepeatSubtasksKeep, read.RepeatSubtasksDefault)

		markDone(t, s, parent)
		assertSubtask(t, child.ID, true, childDue)

		s = db.NewSession()
		defer s.Close()
		markDone(t, s, reopening)
		assertSubtask(t, reopened.ID, false, childDue.AddDate(0, 0, 7))
	})

	t.Run("moving the task into the done bucket reopens them too", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()

		parent, child, grandchild := create(t, s, RepeatSubtasksDefault)
		bucket := &TaskBucket{TaskID: parent.ID, BucketID: 3, ProjectViewID: 4, ProjectID: 1}
		require.NoError(t, bucket.Update(s, u))
		require.NoError(t, s.Commit())

		assertSubtask(t, child.ID, false, childDue.AddDate(0, 0, 7))
		assertSubtask(t, grandchild.ID, false, time.Time{})
	})

	t.Run("a client that doesn't send it keeps the choice", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()

		parent, _, _ := create(t, s, RepeatSubtasksKeep)
		older := &Task{ID: parent.ID, Title: "renamed", ProjectID: 1, DueDate: due, RepeatAfter: parent.RepeatAfter, RepeatMode: parent.RepeatMode}
		require.NoError(t, older.Update(s, u))
		require.NoError(t, s.Commit())

		db.AssertExists(t, "tasks", map[string]interface{}{
			"id":              parent.ID,
			"title":           "renamed",
			"repeat_subtasks": "keep",
		}, false)
	})

	t.Run("an unknown value is rejected", func(t *testing.T) {
		db.LoadAndAssertFixtures(t)
		s := db.NewSession()
		defer s.Close()

		task := &Task{Title: "weekly", ProjectID: 1, DueDate: due, RepeatUnit: RepeatUnitWeek, RepeatSubtasks: "sometimes"}
		require.ErrorAs(t, task.Create(s, u), &ErrInvalidTaskRepeatRule{})
	})
}

func TestTaskCollection_FilterByRepeatUnit(t *testing.T) {
	db.LoadAndAssertFixtures(t)
	s := db.NewSession()
	defer s.Close()
	u := &user.User{ID: 1}

	due := time.Date(2099, 1, 5, 9, 0, 0, 0, time.UTC)
	monthly := &Task{Title: "pay rent", ProjectID: 1, DueDate: due, RepeatUnit: RepeatUnitMonth}
	require.NoError(t, monthly.Create(s, u))
	// Set through the legacy fields by an older client.
	daily := &Task{Title: "water plants", ProjectID: 1, DueDate: due, RepeatAfter: 86400}
	require.NoError(t, daily.Create(s, u))

	titles := func(filter string) []string {
		t.Helper()
		c := &TaskCollection{Filter: filter, SortBy: []string{"repeat_unit", "id"}}
		got, _, _, err := c.ReadAll(s, u, "", 1, 500)
		require.NoError(t, err)
		out := []string{}
		for _, task := range got.([]*Task) {
			out = append(out, task.Title)
		}
		return out
	}

	assert.Equal(t, []string{"water plants", "pay rent"}, titles(`repeat_unit != ""`))
	assert.Equal(t, []string{"pay rent"}, titles("repeat_unit = month"))
}
