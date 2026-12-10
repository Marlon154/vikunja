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
	"encoding/json"
	"os"
	"testing"
	"time"

	"code.vikunja.io/api/pkg/user"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// repeatVector is one case of testdata/repeat_vectors.json. The frontend runs
// the same file against its copy of the calculation, so both stay in step.
type repeatVector struct {
	Name           string     `json:"name"`
	Unit           RepeatUnit `json:"unit"`
	Interval       int64      `json:"interval"`
	Weekdays       int        `json:"weekdays"`
	AnchorDay      int        `json:"anchor_day"`
	FromCompletion bool       `json:"from_completion"`
	TZ             string     `json:"tz"`
	Ref            time.Time  `json:"ref"`
	Now            time.Time  `json:"now"`
	Expected       time.Time  `json:"expected"`
}

func TestRepeatRuleNext_Vectors(t *testing.T) {
	raw, err := os.ReadFile("testdata/repeat_vectors.json")
	require.NoError(t, err)
	var vectors []repeatVector
	require.NoError(t, json.Unmarshal(raw, &vectors))
	require.NotEmpty(t, vectors)

	for _, v := range vectors {
		t.Run(v.Name, func(t *testing.T) {
			loc, err := time.LoadLocation(v.TZ)
			require.NoError(t, err)
			task := &Task{
				RepeatUnit:           v.Unit,
				RepeatInterval:       v.Interval,
				RepeatWeekdays:       v.Weekdays,
				RepeatAnchorDay:      v.AnchorDay,
				RepeatFromCompletion: v.FromCompletion,
			}
			rule, ok := repeatRuleFor(task, repeatContext{loc: loc, workDays: DefaultWorkDays})
			require.True(t, ok)

			got := rule.next(v.Ref, v.Now)
			assert.True(t, v.Expected.Equal(got), "expected %s, got %s", v.Expected.In(loc), got.In(loc))
		})
	}
}

func TestRepeatRuleFor(t *testing.T) {
	berlin, err := time.LoadLocation("Europe/Berlin")
	require.NoError(t, err)
	rc := repeatContext{loc: berlin, workDays: 0b0011111}

	t.Run("no repeat", func(t *testing.T) {
		_, ok := repeatRuleFor(&Task{}, rc)
		assert.False(t, ok)
	})
	t.Run("an unknown unit does not repeat", func(t *testing.T) {
		_, ok := repeatRuleFor(&Task{RepeatUnit: "fortnight"}, rc)
		assert.False(t, ok)
	})
	t.Run("interval 0 means 1", func(t *testing.T) {
		rule, ok := repeatRuleFor(&Task{RepeatUnit: RepeatUnitDay}, rc)
		require.True(t, ok)
		assert.Equal(t, int64(1), rule.interval)
	})
	t.Run("weekdays 0 follows the creator's work week", func(t *testing.T) {
		rule, ok := repeatRuleFor(&Task{RepeatUnit: RepeatUnitWeekday}, rc)
		require.True(t, ok)
		assert.Equal(t, 0b0011111, rule.weekdays)
	})
	t.Run("weekdays 0 without a work week falls back to Monday to Friday", func(t *testing.T) {
		rule, ok := repeatRuleFor(&Task{RepeatUnit: RepeatUnitWeekday}, repeatContext{loc: berlin})
		require.True(t, ok)
		assert.Equal(t, DefaultWorkDays, rule.weekdays)
	})
	t.Run("legacy fields are read when no unit is set", func(t *testing.T) {
		rule, ok := repeatRuleFor(&Task{RepeatAfter: 2 * 86400, RepeatMode: TaskRepeatModeFromCurrentDate}, rc)
		require.True(t, ok)
		assert.Equal(t, RepeatUnitDay, rule.unit)
		assert.Equal(t, int64(2), rule.interval)
		assert.True(t, rule.fromCompletion)
	})
}

func TestRepeatFromLegacy(t *testing.T) {
	tests := []struct {
		after          int64
		mode           TaskRepeatMode
		unit           RepeatUnit
		interval       int64
		fromCompletion bool
	}{
		{0, TaskRepeatModeDefault, RepeatUnitNone, 0, false},
		{0, TaskRepeatModeFromCurrentDate, RepeatUnitNone, 0, true},
		{0, TaskRepeatModeMonth, RepeatUnitMonth, 1, false},
		{86400, TaskRepeatModeMonth, RepeatUnitMonth, 1, false},
		{2 * 604800, TaskRepeatModeDefault, RepeatUnitWeek, 2, false},
		{3 * 86400, TaskRepeatModeFromCurrentDate, RepeatUnitDay, 3, true},
		{30 * 86400, TaskRepeatModeDefault, RepeatUnitDay, 30, false},
		{25 * 3600, TaskRepeatModeDefault, RepeatUnitHour, 25, false},
		{90 * 60, TaskRepeatModeDefault, RepeatUnitMinute, 90, false},
		{8600, TaskRepeatModeDefault, RepeatUnitSecond, 8600, false},
	}
	for _, tt := range tests {
		unit, interval, fromCompletion := repeatFromLegacy(tt.after, tt.mode)
		assert.Equal(t, tt.unit, unit, "repeat_after %d, mode %d", tt.after, tt.mode)
		assert.Equal(t, tt.interval, interval, "repeat_after %d, mode %d", tt.after, tt.mode)
		assert.Equal(t, tt.fromCompletion, fromCompletion, "repeat_after %d, mode %d", tt.after, tt.mode)
	}
}

func TestRepeatToLegacy(t *testing.T) {
	const day = int64(86400)
	tests := []struct {
		unit           RepeatUnit
		interval       int64
		weekdays       int
		fromCompletion bool
		after          int64
		mode           TaskRepeatMode
	}{
		{RepeatUnitNone, 1, 0, false, 0, TaskRepeatModeDefault},
		{RepeatUnitNone, 1, 0, true, 0, TaskRepeatModeFromCurrentDate},
		{RepeatUnitDay, 3, 0, false, 3 * day, TaskRepeatModeDefault},
		{RepeatUnitWeek, 2, 0, true, 14 * day, TaskRepeatModeFromCurrentDate},
		{RepeatUnitMonth, 1, 0, false, 0, TaskRepeatModeMonth},
		{RepeatUnitMonth, 3, 0, false, 90 * day, TaskRepeatModeDefault},
		{RepeatUnitMonth, 1, 0, true, 30 * day, TaskRepeatModeFromCurrentDate},
		{RepeatUnitYear, 1, 0, false, 365 * day, TaskRepeatModeDefault},
		{RepeatUnitWeekday, 1, 0, false, day, TaskRepeatModeDefault},
		{RepeatUnitWeekday, 1, DefaultWorkDays, false, day, TaskRepeatModeDefault},
		{RepeatUnitWeekday, 2, 0b0000010, false, 14 * day, TaskRepeatModeDefault},
		{RepeatUnitHour, 0, 0, false, 3600, TaskRepeatModeDefault},
	}
	for _, tt := range tests {
		after, mode := repeatToLegacy(tt.unit, tt.interval, tt.weekdays, tt.fromCompletion)
		assert.Equal(t, tt.after, after, "%s every %d", tt.unit, tt.interval)
		assert.Equal(t, tt.mode, mode, "%s every %d", tt.unit, tt.interval)
	}

	t.Run("legacy values survive a round trip", func(t *testing.T) {
		for _, legacy := range []struct {
			after int64
			mode  TaskRepeatMode
		}{{0, 0}, {0, 1}, {0, 2}, {3600, 0}, {8600, 2}, {7 * day, 0}, {30 * day, 0}, {365 * day, 2}} {
			unit, interval, fromCompletion := repeatFromLegacy(legacy.after, legacy.mode)
			after, mode := repeatToLegacy(unit, interval, 0, fromCompletion)
			assert.Equal(t, legacy.after, after)
			assert.Equal(t, legacy.mode, mode)
		}
	})
}

func TestRepeatRuleShift(t *testing.T) {
	berlin, err := time.LoadLocation("Europe/Berlin")
	require.NoError(t, err)

	t.Run("calendar units keep each date's own time of day across DST", func(t *testing.T) {
		rule := repeatRule{unit: RepeatUnitDay, interval: 1, loc: berlin}
		ref := time.Date(2026, 3, 28, 9, 0, 0, 0, berlin)
		newRef := time.Date(2026, 3, 29, 9, 0, 0, 0, berlin)
		start := time.Date(2026, 3, 27, 18, 0, 0, 0, berlin)

		assert.Equal(t, time.Date(2026, 3, 28, 18, 0, 0, 0, berlin), rule.shift(start, ref, newRef))
	})
	t.Run("fixed units move by the same duration", func(t *testing.T) {
		rule := repeatRule{unit: RepeatUnitHour, interval: 2, loc: berlin}
		ref := time.Date(2026, 12, 7, 9, 0, 0, 0, berlin)
		newRef := ref.Add(4 * time.Hour)
		reminder := ref.Add(-30 * time.Minute)

		assert.True(t, newRef.Add(-30*time.Minute).Equal(rule.shift(reminder, ref, newRef)))
	})
	t.Run("zero dates stay zero", func(t *testing.T) {
		rule := repeatRule{unit: RepeatUnitDay, interval: 1, loc: berlin}
		assert.True(t, rule.shift(time.Time{}, time.Now(), time.Now().Add(24*time.Hour)).IsZero())
	})
}

func TestRepeatRuleNext_AncientReference(t *testing.T) {
	// GHSA-r4fg-73rc-hhh7: the catch-up must not walk the series one step at a time.
	berlin, err := time.LoadLocation("Europe/Berlin")
	require.NoError(t, err)
	ref := time.Date(1900, 1, 1, 9, 0, 0, 0, berlin)
	now := time.Date(2026, 12, 7, 10, 0, 0, 0, berlin)

	for _, unit := range []RepeatUnit{RepeatUnitSecond, RepeatUnitDay, RepeatUnitWeek, RepeatUnitMonth, RepeatUnitYear, RepeatUnitWeekday} {
		rule, ok := repeatRuleFor(&Task{RepeatUnit: unit}, repeatContext{loc: berlin})
		require.True(t, ok)
		start := time.Now()
		got := rule.next(ref, now)
		assert.Less(t, time.Since(start), 100*time.Millisecond, string(unit))
		assert.True(t, got.After(now), "%s: %s is not after now", unit, got)
	}
}

func TestTask_RepeatWeekdayMask(t *testing.T) {
	assert.Equal(t, 0b0000010, (&Task{RepeatWeekdays: 0b0000010}).RepeatWeekdayMask())
	assert.Equal(t, 0b0011111, (&Task{CreatedBy: &user.User{WorkDays: 0b0011111}}).RepeatWeekdayMask(), "the creator's work week")
	assert.Equal(t, DefaultWorkDays, (&Task{CreatedBy: &user.User{}}).RepeatWeekdayMask())
	assert.Equal(t, DefaultWorkDays, (&Task{}).RepeatWeekdayMask())
}

func TestTask_ClearInvalidRepeat(t *testing.T) {
	tests := []struct {
		name    string
		task    Task
		cleared bool
	}{
		{name: "every year", task: Task{RepeatUnit: RepeatUnitYear, RepeatInterval: 1}},
		{name: "every 10 years", task: Task{RepeatUnit: RepeatUnitYear, RepeatInterval: 10}},
		{name: "every 20 years", task: Task{RepeatUnit: RepeatUnitYear, RepeatInterval: 20}, cleared: true},
		{name: "an unknown unit", task: Task{RepeatUnit: "fortnight", RepeatInterval: 1}, cleared: true},
		{name: "legacy weekly", task: Task{RepeatAfter: 7 * 86400}},
		{name: "legacy over the cap", task: Task{RepeatAfter: MaxTaskRepeatAfterSeconds + 1}, cleared: true},
		{name: "an unknown repeat mode", task: Task{RepeatAfter: 86400, RepeatMode: 7}, cleared: true},
		{name: "no repeat", task: Task{}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			task := tt.task
			assert.Equal(t, tt.cleared, task.ClearInvalidRepeat())
			if tt.cleared {
				assert.Equal(t, Task{RepeatUnit: RepeatUnitNone}, task)
			} else {
				assert.Equal(t, tt.task, task)
			}
		})
	}
}

func TestScheduleNextOccurrence_ClockChange(t *testing.T) {
	berlin, err := time.LoadLocation("Europe/Berlin")
	require.NoError(t, err)
	at := func(day, hour, minute int) time.Time {
		return time.Date(2026, time.March, day, hour, minute, 0, 0, berlin)
	}
	rule := repeatRule{unit: RepeatUnitDay, interval: 1, loc: berlin}
	assertTime := func(t *testing.T, want, got time.Time) {
		t.Helper()
		assert.True(t, want.Equal(got), "want %s, got %s", want, got.In(berlin))
	}

	// The clocks go from 02:00 to 03:00 on March 29. A block from 02:00 to 03:30, due 02:30.
	saturday := &Task{StartDate: at(28, 2, 0), DueDate: at(28, 2, 30), EndDate: at(28, 3, 30)}

	t.Run("dates in the skipped hour sit after it for a day and then return", func(t *testing.T) {
		sunday := &Task{}
		scheduleNextOccurrence(saturday, sunday, rule, at(28, 10, 0))
		assertTime(t, at(29, 3, 0), sunday.StartDate)
		assertTime(t, at(29, 3, 30), sunday.DueDate)
		assertTime(t, at(29, 3, 30), sunday.EndDate)
		// The end date is at its own time; only the other two were moved.
		assert.Equal(t, clockShiftedDueDate|clockShiftedStartDate, sunday.RepeatClockShifted)

		monday := &Task{}
		scheduleNextOccurrence(sunday, monday, rule, at(29, 10, 0))
		assertTime(t, at(30, 2, 0), monday.StartDate)
		assertTime(t, at(30, 2, 30), monday.DueDate)
		assertTime(t, at(30, 3, 30), monday.EndDate)
		assert.Equal(t, 0, monday.RepeatClockShifted)
	})

	t.Run("a missed occurrence returns to its time too", func(t *testing.T) {
		sunday := &Task{}
		scheduleNextOccurrence(saturday, sunday, rule, at(28, 10, 0))
		wednesday := &Task{}
		scheduleNextOccurrence(sunday, wednesday, rule, at(31, 10, 0))
		assertTime(t, time.Date(2026, time.April, 1, 2, 30, 0, 0, berlin), wednesday.DueDate)
	})

	t.Run("a date edited since keeps the time it was given", func(t *testing.T) {
		sunday := &Task{}
		scheduleNextOccurrence(saturday, sunday, rule, at(28, 10, 0))
		edited := *sunday
		edited.DueDate = at(29, 3, 45)
		edited.RepeatClockShifted = keptClockShifts(&edited, sunday)
		assert.Equal(t, clockShiftedStartDate, edited.RepeatClockShifted)

		monday := &Task{}
		scheduleNextOccurrence(&edited, monday, rule, at(29, 10, 0))
		assertTime(t, at(30, 3, 45), monday.DueDate)
		assertTime(t, at(30, 2, 0), monday.StartDate)
	})

	t.Run("a time that exists is never taken for a moved one", func(t *testing.T) {
		// 03:30 on the day of the change, without the mark: it stays 03:30.
		sunday := &Task{DueDate: at(29, 3, 30)}
		monday := &Task{}
		scheduleNextOccurrence(sunday, monday, rule, at(29, 10, 0))
		assertTime(t, at(30, 3, 30), monday.DueDate)
		// A stale mark on a day without a clock change changes nothing either.
		stale := &Task{DueDate: at(30, 3, 30), RepeatClockShifted: clockShiftedDueDate}
		tuesday := &Task{}
		scheduleNextOccurrence(stale, tuesday, rule, at(30, 10, 0))
		assertTime(t, at(31, 3, 30), tuesday.DueDate)
	})

	t.Run("weekly, monthly and weekday repeats return as well", func(t *testing.T) {
		for _, unit := range []RepeatUnit{RepeatUnitWeek, RepeatUnitMonth, RepeatUnitWeekday} {
			rule := repeatRule{unit: unit, interval: 1, loc: berlin, weekdays: WeekdayMaskAll}
			moved := &Task{DueDate: at(29, 3, 30), RepeatClockShifted: clockShiftedDueDate}
			next := &Task{}
			scheduleNextOccurrence(moved, next, rule, at(29, 10, 0))
			got := next.DueDate.In(berlin)
			assert.Equal(t, "02:30", got.Format("15:04"), "unit %s: %s", unit, got)
		}
	})
}
