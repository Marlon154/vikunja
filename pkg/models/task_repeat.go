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
	"math/bits"
	"slices"
	"time"

	"code.vikunja.io/api/pkg/config"
	"code.vikunja.io/api/pkg/user"
	"code.vikunja.io/api/pkg/web"

	"xorm.io/xorm"
)

// RepeatUnit is the unit a repeating task advances by each time it is marked done.
type RepeatUnit string

const (
	RepeatUnitNone   RepeatUnit = ""
	RepeatUnitSecond RepeatUnit = "second"
	RepeatUnitMinute RepeatUnit = "minute"
	RepeatUnitHour   RepeatUnit = "hour"
	RepeatUnitDay    RepeatUnit = "day"
	RepeatUnitWeek   RepeatUnit = "week"
	RepeatUnitMonth  RepeatUnit = "month"
	RepeatUnitYear   RepeatUnit = "year"
	// RepeatUnitWeekday repeats on the days in repeat_weekdays, every repeat_interval weeks.
	RepeatUnitWeekday RepeatUnit = "weekday"
)

// Weekday masks hold one bit per day, bit 0 for Sunday through bit 6 for
// Saturday, so bit n is time.Weekday(n).
const (
	WeekdayMaskAll = 0b1111111
	// DefaultWorkDays is Monday to Friday.
	DefaultWorkDays = 0b0111110
)

// fixedDuration is the length of one unit for the units that have a fixed
// length. Day-based units follow the calendar instead, so a daily task keeps
// its time of day across daylight saving changes.
func (u RepeatUnit) fixedDuration() (time.Duration, bool) {
	switch u {
	case RepeatUnitSecond:
		return time.Second, true
	case RepeatUnitMinute:
		return time.Minute, true
	case RepeatUnitHour:
		return time.Hour, true
	case RepeatUnitNone, RepeatUnitDay, RepeatUnitWeek, RepeatUnitMonth, RepeatUnitYear, RepeatUnitWeekday:
	}
	return 0, false
}

// approxSeconds is roughly how long one unit lasts, used to cap intervals.
func (u RepeatUnit) approxSeconds() int64 {
	switch u {
	case RepeatUnitSecond:
		return 1
	case RepeatUnitMinute:
		return 60
	case RepeatUnitHour:
		return 3600
	case RepeatUnitDay:
		return 86400
	case RepeatUnitWeek, RepeatUnitWeekday:
		return 7 * 86400
	case RepeatUnitMonth:
		return 30 * 86400
	case RepeatUnitYear:
		return 365 * 86400
	case RepeatUnitNone:
	}
	return 0
}

func (u RepeatUnit) valid() bool {
	return u == RepeatUnitNone || u.approxSeconds() > 0
}

// usesAnchorDay reports whether the unit keeps a day of month across clamped months.
func (u RepeatUnit) usesAnchorDay() bool {
	return u == RepeatUnitMonth || u == RepeatUnitYear
}

// RepeatSubtasks says what happens to a task's subtasks when it repeats.
type RepeatSubtasks string

const (
	// RepeatSubtasksDefault follows the creator's keep_subtasks_on_repeat setting.
	RepeatSubtasksDefault RepeatSubtasks = ""
	// RepeatSubtasksReopen reopens the subtasks and moves their dates along with the task's.
	RepeatSubtasksReopen RepeatSubtasks = "reopen"
	// RepeatSubtasksKeep leaves the subtasks as they are.
	RepeatSubtasksKeep RepeatSubtasks = "keep"
)

func (r RepeatSubtasks) valid() bool {
	return r == RepeatSubtasksDefault || r == RepeatSubtasksReopen || r == RepeatSubtasksKeep
}

// repeatContext is where a task's repeats are computed: its creator's time zone,
// work week and what their tasks do with subtasks by default.
type repeatContext struct {
	loc      *time.Location
	workDays int
	// subtasks is RepeatSubtasksReopen or RepeatSubtasksKeep.
	subtasks RepeatSubtasks
}

func defaultRepeatContext() repeatContext {
	return repeatContext{loc: config.GetTimeZone(), workDays: DefaultWorkDays, subtasks: RepeatSubtasksReopen}
}

func repeatContextForUser(u *user.User) repeatContext {
	rc := defaultRepeatContext()
	if u == nil {
		return rc
	}
	if u.Timezone != "" {
		if loc, err := time.LoadLocation(u.Timezone); err == nil {
			rc.loc = loc
		}
	}
	rc.workDays = userWorkDays(u)
	if u.KeepSubtasksOnRepeat {
		rc.subtasks = RepeatSubtasksKeep
	}
	return rc
}

// userWorkDays is the user's work week as a weekday mask, Monday to Friday unless they changed it.
func userWorkDays(u *user.User) int {
	if workDays := u.WorkDays & WeekdayMaskAll; workDays != 0 {
		return workDays
	}
	return DefaultWorkDays
}

// repeatContextForCreator loads the context of the user who created a task. Tasks
// created through a link share, or whose creator was deleted, use the defaults.
// A disabled or locked creator still counts: their tasks keep repeating for the
// people they share them with.
func repeatContextForCreator(s *xorm.Session, creatorID int64) (repeatContext, error) {
	if creatorID <= 0 {
		return defaultRepeatContext(), nil
	}
	users, err := user.GetUsersByIDs(s, []int64{creatorID})
	if err != nil {
		return repeatContext{}, err
	}
	u, exists := users[creatorID]
	if !exists {
		return defaultRepeatContext(), nil
	}
	return repeatContextForUser(u), nil
}

// repeatRule is a task's repeat settings, resolved against its context.
type repeatRule struct {
	unit     RepeatUnit
	interval int64
	// weekdays is the resolved mask for RepeatUnitWeekday; never 0.
	weekdays int
	// anchorDay is the day of month month and year repeats return to; 0 uses the reference date's day.
	anchorDay      int
	fromCompletion bool
	loc            *time.Location
	// refClockShifted says the reference date is where a clock change left it; see Task.RepeatClockShifted.
	refClockShifted bool
	// clock is the time of day occurrences land on. Set by next.
	clock wallClock
}

// repeatRuleFor resolves a task's repeat settings. Tasks that only carry the
// legacy repeat_after / repeat_mode pair are read through repeatFromLegacy.
func repeatRuleFor(t *Task, rc repeatContext) (repeatRule, bool) {
	r := repeatRule{
		unit:           t.RepeatUnit,
		interval:       t.RepeatInterval,
		weekdays:       t.RepeatWeekdays & WeekdayMaskAll,
		anchorDay:      t.RepeatAnchorDay,
		fromCompletion: t.RepeatFromCompletion,
		loc:            rc.loc,
	}
	if r.unit == RepeatUnitNone {
		r.unit, r.interval, r.fromCompletion = repeatFromLegacy(t.RepeatAfter, t.RepeatMode)
		r.weekdays = 0
	}
	if r.unit == RepeatUnitNone || !r.unit.valid() {
		return repeatRule{}, false
	}
	if r.interval < 1 {
		r.interval = 1
	}
	if r.unit == RepeatUnitWeekday && r.weekdays == 0 {
		r.weekdays = rc.workDays
	}
	if r.unit == RepeatUnitWeekday && r.weekdays == 0 {
		r.weekdays = DefaultWorkDays
	}
	if r.loc == nil {
		r.loc = config.GetTimeZone()
	}
	return r, true
}

// next returns the reference date's next occurrence. Normally that is the first
// occurrence of the series through ref that lies after now, so missed
// occurrences are skipped. With fromCompletion the series restarts on the day
// the task is completed, keeping ref's time of day (or at now itself for
// hour-based units).
func (r repeatRule) next(ref, now time.Time) time.Time {
	if d, ok := r.unit.fixedDuration(); ok {
		step := time.Duration(r.interval) * d
		if r.fromCompletion {
			return now.Add(step)
		}
		return addRepeatIntervalToTime(now, ref, step)
	}

	// The time of day the series keeps, which is not ref's own on a day a clock change moved it.
	r.clock = intendedClock(ref.In(r.loc), r.refClockShifted)

	base := ref
	if r.fromCompletion {
		ref = r.clock.on(now.In(r.loc))
		base = ref
		r.anchorDay = 0
	} else if now.After(base) {
		base = now
	}

	switch r.unit {
	case RepeatUnitDay, RepeatUnitWeek:
		return r.nextByDays(ref, base)
	case RepeatUnitMonth, RepeatUnitYear:
		return r.nextByMonths(ref, base)
	case RepeatUnitWeekday:
		return r.nextWeekday(ref, base)
	case RepeatUnitNone, RepeatUnitSecond, RepeatUnitMinute, RepeatUnitHour:
		// Handled above or not repeating.
	}
	return ref
}

// nextByDays returns the first date after base that lies a whole number of
// steps of calendar days after ref, at ref's time of day.
func (r repeatRule) nextByDays(ref, base time.Time) time.Time {
	step := r.interval
	if r.unit == RepeatUnitWeek {
		step *= 7
	}
	refL := ref.In(r.loc)
	k := max((civilDay(base.In(r.loc))-civilDay(refL))/step, 1)
	for {
		c := r.clock.on(addCivilDays(atNoon(refL), k*step))
		if c.After(base) {
			return c
		}
		k++
	}
}

// nextByMonths returns the first date after base that lies a whole number of
// steps of months after ref, on the anchor day or the month's last day if
// that is earlier.
func (r repeatRule) nextByMonths(ref, base time.Time) time.Time {
	step := r.interval
	if r.unit == RepeatUnitYear {
		step *= 12
	}
	refL := ref.In(r.loc)
	anchor := r.anchorDay
	if !anchorDayFits(anchor, refL) {
		anchor = refL.Day()
	}
	k := max((monthIndex(base.In(r.loc))-monthIndex(refL))/step, 1)
	for {
		c := r.clock.on(addMonthsClamped(atNoon(refL), k*step, anchor))
		if c.After(base) {
			return c
		}
		k++
	}
}

// nextWeekday returns the first date after base that falls on one of the rule's
// weekdays, in a week that is a whole number of intervals after ref's week
// (weeks start on Monday), at ref's time of day.
func (r repeatRule) nextWeekday(ref, base time.Time) time.Time {
	refL := ref.In(r.loc)
	refWeek := weekIndex(refL)
	first := atNoon(base.In(r.loc))
	// The next matching week starts at most interval weeks after base's week.
	limit := 7 * (r.interval + 1)
	for i := int64(0); i < limit; i++ {
		c := r.clock.on(addCivilDays(first, i))
		if !c.After(base) || r.weekdays&(1<<int(c.Weekday())) == 0 {
			continue
		}
		if (weekIndex(c)-refWeek)%r.interval == 0 {
			return c
		}
	}
	// Unreachable while weekdays is non-zero.
	return r.clock.on(addCivilDays(first, 7*r.interval))
}

// shift moves another of the task's dates by as much as the reference date moved
// from ref to newRef. Calendar units move it by whole days and keep its own time
// of day; fixed units move it by the same duration.
func (r repeatRule) shift(t, ref, newRef time.Time) time.Time {
	moved, _ := r.shiftClocked(t, false, ref, newRef)
	return moved
}

// shiftClocked is shift for a date that may sit where a clock change left it
// (clockShifted, see Task.RepeatClockShifted): it goes back to its own time of
// day. The second result says whether a clock change moved the new date.
func (r repeatRule) shiftClocked(t time.Time, clockShifted bool, ref, newRef time.Time) (time.Time, bool) {
	if t.IsZero() {
		return t, false
	}
	if _, fixed := r.unit.fixedDuration(); fixed {
		return shiftTime(t, ref, newRef), false
	}
	tL := t.In(r.loc)
	clock := intendedClock(tL, clockShifted)
	days := civilDay(newRef.In(r.loc)) - civilDay(ref.In(r.loc))
	moved := clock.on(addCivilDays(atNoon(tL), days))
	return moved, clockOf(moved) != clock
}

// Bits of Task.RepeatClockShifted.
const (
	clockShiftedDueDate = 1 << iota
	clockShiftedStartDate
	clockShiftedEndDate
)

// wallClock is a time of day as a clock shows it.
type wallClock struct {
	hour, minute, second, nanosecond int
}

func clockOf(t time.Time) wallClock {
	return wallClock{t.Hour(), t.Minute(), t.Second(), t.Nanosecond()}
}

// on returns day's calendar date at this time of day, in day's location. A time
// the clocks skip that day comes out after the gap, by as much as they skip.
func (c wallClock) on(day time.Time) time.Time {
	return time.Date(day.Year(), day.Month(), day.Day(), c.hour, c.minute, c.second, c.nanosecond, day.Location())
}

func (c wallClock) seconds() int {
	return c.hour*3600 + c.minute*60 + c.second
}

// intendedClock is the time of day the series through t keeps. That is t's own,
// unless a clock change moved t (clockShifted) and the time it was moved from
// still leads to t: then it is that time. A date edited since no longer matches
// and counts as it stands.
func intendedClock(t time.Time, clockShifted bool) wallClock {
	clock := clockOf(t)
	if !clockShifted {
		return clock
	}
	// Clocks never skip more than a few hours, so half a day earlier is before the change.
	_, after := t.Zone()
	_, before := t.Add(-12 * time.Hour).Zone()
	seconds := clock.seconds() - (after - before)
	if after <= before || seconds < 0 {
		return clock
	}
	intended := wallClock{seconds / 3600, seconds / 60 % 60, seconds % 60, clock.nanosecond}
	if !intended.on(t).Equal(t) {
		return clock
	}
	return intended
}

// atNoon is t's calendar date at noon, a time no clock change skips, to count days from.
func atNoon(t time.Time) time.Time {
	return time.Date(t.Year(), t.Month(), t.Day(), 12, 0, 0, 0, t.Location())
}

// keptClockShifts is the RepeatClockShifted of a task being saved: the stored
// marks of the dates the save leaves where they are.
func keptClockShifts(t, stored *Task) int {
	kept := stored.RepeatClockShifted
	if !t.DueDate.Equal(stored.DueDate) {
		kept &^= clockShiftedDueDate
	}
	if !t.StartDate.Equal(stored.StartDate) {
		kept &^= clockShiftedStartDate
	}
	if !t.EndDate.Equal(stored.EndDate) {
		kept &^= clockShiftedEndDate
	}
	return kept
}

// anchorDayFits reports whether anchor can be the day of month the series
// through t returns to: t is on that day, or on the last day of a month too
// short to have it. Anything else is a leftover, for instance from before the
// creator changed their time zone and the date moved to another day with it;
// counting from it would move the task by a day instead of a month.
func anchorDayFits(anchor int, t time.Time) bool {
	if anchor < 1 || anchor > 31 {
		return false
	}
	day := t.Day()
	return day == anchor || (day < anchor && day == daysInMonth(t.Year(), t.Month()))
}

// civilDay is the number of days between 1970-01-01 and t's calendar date.
func civilDay(t time.Time) int64 {
	return time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, time.UTC).Unix() / 86400
}

// weekIndex numbers weeks starting on Monday; 1970-01-01 was a Thursday.
func weekIndex(t time.Time) int64 {
	return floorDiv(civilDay(t)+3, 7)
}

func floorDiv(a, b int64) int64 {
	q := a / b
	if a%b != 0 && (a < 0) != (b < 0) {
		q--
	}
	return q
}

func monthIndex(t time.Time) int64 {
	return int64(t.Year())*12 + int64(t.Month()) - 1
}

func addCivilDays(t time.Time, days int64) time.Time {
	return time.Date(t.Year(), t.Month(), t.Day()+int(days), t.Hour(), t.Minute(), t.Second(), t.Nanosecond(), t.Location())
}

// addMonthsClamped moves t by months to the given day, or to the month's last day if it is shorter.
func addMonthsClamped(t time.Time, months int64, day int) time.Time {
	total := monthIndex(t) + months
	year, month := int(total/12), time.Month(total%12+1)
	if last := daysInMonth(year, month); day > last {
		day = last
	}
	return time.Date(year, month, day, t.Hour(), t.Minute(), t.Second(), t.Nanosecond(), t.Location())
}

func daysInMonth(year int, month time.Month) int {
	return time.Date(year, month+1, 0, 0, 0, 0, 0, time.UTC).Day()
}

// repeatFromLegacy translates the legacy repeat_after / repeat_mode pair.
func repeatFromLegacy(repeatAfter int64, mode TaskRepeatMode) (unit RepeatUnit, interval int64, fromCompletion bool) {
	const (
		minute = 60
		hour   = 60 * minute
		day    = 24 * hour
		week   = 7 * day
	)

	fromCompletion = mode == TaskRepeatModeFromCurrentDate
	switch {
	case mode == TaskRepeatModeMonth:
		return RepeatUnitMonth, 1, false
	case repeatAfter <= 0:
		return RepeatUnitNone, 0, fromCompletion
	case repeatAfter%week == 0:
		return RepeatUnitWeek, repeatAfter / week, fromCompletion
	case repeatAfter%day == 0:
		return RepeatUnitDay, repeatAfter / day, fromCompletion
	case repeatAfter%hour == 0:
		return RepeatUnitHour, repeatAfter / hour, fromCompletion
	case repeatAfter%minute == 0:
		return RepeatUnitMinute, repeatAfter / minute, fromCompletion
	default:
		return RepeatUnitSecond, repeatAfter, fromCompletion
	}
}

// repeatToLegacy is the closest legacy repeat_after / repeat_mode pair, for
// clients that only know those fields. Months beyond one, years and weekdays
// have no exact equivalent and are approximated.
func repeatToLegacy(unit RepeatUnit, interval int64, weekdays int, fromCompletion bool) (int64, TaskRepeatMode) {
	mode := TaskRepeatModeDefault
	if fromCompletion {
		mode = TaskRepeatModeFromCurrentDate
	}
	if interval < 1 {
		interval = 1
	}
	switch unit {
	case RepeatUnitNone:
		return 0, mode
	case RepeatUnitMonth:
		if interval == 1 && !fromCompletion {
			return 0, TaskRepeatModeMonth
		}
	case RepeatUnitWeekday:
		if bits.OnesCount(uint(weekdays&WeekdayMaskAll)) == 1 {
			return interval * RepeatUnitWeek.approxSeconds(), mode
		}
		return RepeatUnitDay.approxSeconds(), mode
	case RepeatUnitSecond, RepeatUnitMinute, RepeatUnitHour, RepeatUnitDay, RepeatUnitWeek, RepeatUnitYear:
	}
	return interval * unit.approxSeconds(), mode
}

// validateRepeatRule checks the calendar repeat fields.
func validateRepeatRule(t *Task) error {
	invalid := ErrInvalidTaskRepeatRule{RepeatUnit: t.RepeatUnit, RepeatInterval: t.RepeatInterval, RepeatWeekdays: t.RepeatWeekdays}
	if !t.RepeatUnit.valid() || t.RepeatInterval < 0 || t.RepeatWeekdays < 0 || t.RepeatWeekdays > WeekdayMaskAll || !t.RepeatSubtasks.valid() {
		return invalid
	}
	if seconds := t.RepeatUnit.approxSeconds(); seconds > 0 && t.RepeatInterval > MaxTaskRepeatAfterSeconds/seconds {
		return invalid
	}
	return nil
}

// ClearInvalidRepeat removes a repeat the API would reject, such as one every
// 20 years, and reports whether it did. Importers use it so that one such task
// arrives without its repeat instead of failing the whole import.
func (t *Task) ClearInvalidRepeat() bool {
	// What happens to the subtasks is not part of the repeat; an unknown value
	// falls back to the default without taking the repeat with it.
	if !t.RepeatSubtasks.valid() {
		t.RepeatSubtasks = RepeatSubtasksDefault
	}
	var err error
	if t.RepeatUnit == RepeatUnitNone {
		err = validateRepeat(t)
	} else {
		err = validateRepeatRule(t)
	}
	if err == nil {
		return false
	}
	t.RepeatUnit, t.RepeatInterval, t.RepeatWeekdays, t.RepeatFromCompletion = RepeatUnitNone, 0, 0, false
	t.RepeatAfter, t.RepeatMode = 0, TaskRepeatModeDefault
	return true
}

// syncRepeatFields validates a task's repeat settings and brings the calendar
// fields and the legacy repeat_after / repeat_mode pair in line. stored is the
// task as saved, nil on create.
//
// legacy means the request only carried the legacy pair, as API v1, older apps
// and CalDAV clients do. Its values then replace the calendar fields, unless they
// are the stored ones: such a client sends them back unchanged when it edits
// something else, and a weekday or yearly repeat, which the pair can't express,
// has to survive that.
func syncRepeatFields(t, stored *Task, legacy bool) error {
	if legacy {
		// Values saved before repeat_mode was checked come back unchanged from
		// clients that send the whole task; only a change has to be valid.
		unchanged := stored != nil && t.RepeatAfter == stored.RepeatAfter && t.RepeatMode == stored.RepeatMode
		if !unchanged {
			if err := validateRepeat(t); err != nil {
				return err
			}
		}
		if unchanged && stored.RepeatUnit != RepeatUnitNone {
			t.RepeatUnit = stored.RepeatUnit
			t.RepeatInterval = stored.RepeatInterval
			t.RepeatWeekdays = stored.RepeatWeekdays
			t.RepeatFromCompletion = stored.RepeatFromCompletion
		} else {
			t.RepeatUnit, t.RepeatInterval, t.RepeatFromCompletion = repeatFromLegacy(t.RepeatAfter, t.RepeatMode)
			t.RepeatWeekdays = 0
		}
	}

	if err := validateRepeatRule(t); err != nil {
		return err
	}
	switch {
	case t.RepeatUnit == RepeatUnitNone:
		t.RepeatInterval = 0
	case t.RepeatInterval < 1:
		t.RepeatInterval = 1
	}
	if t.RepeatUnit != RepeatUnitWeekday {
		t.RepeatWeekdays = 0
	}
	t.RepeatAfter, t.RepeatMode = repeatToLegacy(t.RepeatUnit, t.RepeatInterval, t.RepeatWeekdays, t.RepeatFromCompletion)
	return nil
}

// sendsStoredCalendarRepeat reports whether t carries the calendar repeat fields
// exactly as stored has them.
func sendsStoredCalendarRepeat(t, stored *Task) bool {
	return t.RepeatUnit == stored.RepeatUnit &&
		t.RepeatInterval == stored.RepeatInterval &&
		t.RepeatWeekdays == stored.RepeatWeekdays &&
		t.RepeatFromCompletion == stored.RepeatFromCompletion
}

// repeatAnchorDay is the day of month t's month or year repeat returns to after
// a shorter month, or 0 if it has none. The stored anchor is kept while the
// reference date and the unit stay as they are, so a date a short month clamped
// goes back to its original day; otherwise it is the reference date's day in
// the creator's time zone. stored is nil on create.
func repeatAnchorDay(t, stored *Task, context func() (repeatContext, error)) (int, error) {
	ref := repeatReferenceDate(t)
	if !t.RepeatUnit.usesAnchorDay() || t.RepeatFromCompletion || ref.IsZero() {
		return 0, nil
	}
	if stored != nil && stored.RepeatAnchorDay != 0 &&
		stored.RepeatUnit == t.RepeatUnit && !stored.RepeatFromCompletion &&
		repeatReferenceDate(stored).Equal(ref) {
		return stored.RepeatAnchorDay, nil
	}
	rc, err := context()
	if err != nil {
		return 0, err
	}
	refL := ref.In(rc.loc)
	// A new task may bring its anchor along: the copy of a task a short month
	// clamped to the 28th goes back to the 31st like the original.
	if stored == nil && anchorDayFits(t.RepeatAnchorDay, refL) {
		return t.RepeatAnchorDay, nil
	}
	return refL.Day(), nil
}

// lazyCreatorRepeatContext returns a loader for a task creator's repeat context
// that queries the database at most once, and only if it is needed.
func lazyCreatorRepeatContext(s *xorm.Session, creatorID int64) func() (repeatContext, error) {
	var loaded *repeatContext
	return func() (repeatContext, error) {
		if loaded != nil {
			return *loaded, nil
		}
		rc, err := repeatContextForCreator(s, creatorID)
		if err != nil {
			return repeatContext{}, err
		}
		loaded = &rc
		return rc, nil
	}
}

// scheduleNextOccurrence reopens a repeating task that was marked done: its
// reference date moves to the next occurrence and every other date and reminder
// moves along with it. The repeat settings are read from oldTask; the new dates
// are written to newTask.
func scheduleNextOccurrence(oldTask, newTask *Task, rule repeatRule, now time.Time) repeatShift {
	newTask.Done = false

	ref := repeatReferenceDate(oldTask)
	if ref.IsZero() {
		return repeatShift{}
	}

	if rule.unit.usesAnchorDay() && !rule.fromCompletion {
		// Tasks from before anchors existed get theirs on their first repeat, and
		// an anchor that no longer fits the date is replaced.
		if refL := ref.In(rule.loc); !anchorDayFits(rule.anchorDay, refL) {
			rule.anchorDay = refL.Day()
		}
		// The dates below follow the stored task, so its anchor is the one to keep.
		if newTask.RepeatUnit == rule.unit && !newTask.RepeatFromCompletion {
			newTask.RepeatAnchorDay = rule.anchorDay
		}
	}

	rule.refClockShifted = oldTask.RepeatClockShifted&referenceClockBit(oldTask) != 0
	shift := repeatShift{rule: rule, ref: ref, newRef: rule.next(ref, now)}
	newTask.DueDate, newTask.StartDate, newTask.EndDate, newTask.RepeatClockShifted = shift.applyToDates(oldTask)
	newTask.Reminders = oldTask.Reminders
	for _, r := range newTask.Reminders {
		r.Reminder = shift.apply(r.Reminder)
	}
	return shift
}

// referenceClockBit is the RepeatClockShifted bit of the date repeatReferenceDate picks, 0 for a reminder.
func referenceClockBit(t *Task) int {
	switch {
	case !t.DueDate.IsZero():
		return clockShiftedDueDate
	case !t.StartDate.IsZero():
		return clockShiftedStartDate
	case !t.EndDate.IsZero():
		return clockShiftedEndDate
	}
	return 0
}

// repeatShift is how far a repeating task moved to its next occurrence. It is
// zero for a task without dates, which reopens without moving.
type repeatShift struct {
	rule        repeatRule
	ref, newRef time.Time
}

// apply moves at by as much as the task moved.
func (sh repeatShift) apply(at time.Time) time.Time {
	if sh.ref.IsZero() {
		return at
	}
	return sh.rule.shift(at, sh.ref, sh.newRef)
}

// applyToDates moves t's dates by as much as the task moved. Dates a clock
// change moved earlier go back to their own time of day, and the last result
// marks the ones a clock change moved now, as Task.RepeatClockShifted.
func (sh repeatShift) applyToDates(t *Task) (due, start, end time.Time, clockShifted int) {
	if sh.ref.IsZero() {
		return t.DueDate, t.StartDate, t.EndDate, t.RepeatClockShifted
	}
	move := func(at time.Time, bit int) time.Time {
		moved, shifted := sh.rule.shiftClocked(at, t.RepeatClockShifted&bit != 0, sh.ref, sh.newRef)
		if shifted {
			clockShifted |= bit
		}
		return moved
	}
	due = move(t.DueDate, clockShiftedDueDate)
	start = move(t.StartDate, clockShiftedStartDate)
	end = move(t.EndDate, clockShiftedEndDate)
	return due, start, end, clockShifted
}

// reopensSubtasks reports whether t's subtasks reopen when it repeats.
func (t *Task) reopensSubtasks(rc repeatContext) bool {
	if t.RepeatSubtasks != RepeatSubtasksDefault {
		return t.RepeatSubtasks == RepeatSubtasksReopen
	}
	return rc.subtasks == RepeatSubtasksReopen
}

// reopenSubtasks reopens the subtasks of a task that repeated, and their
// subtasks, so a checklist kept as subtasks starts over with each occurrence.
// Their dates and reminders move by as much as the task's. Subtasks that repeat
// on their own keep their own schedule, and those the doer can't edit stay as
// they are; the subtasks of either are left alone too.
func reopenSubtasks(s *xorm.Session, a web.Auth, taskID int64, shift repeatShift) error {
	seen := map[int64]bool{taskID: true}
	level := []int64{taskID}
	for len(level) > 0 {
		relations := []*TaskRelation{}
		if err := s.
			In("task_id", level).
			And("relation_kind = ?", RelationKindSubtask).
			Find(&relations); err != nil {
			return err
		}
		ids := make([]int64, 0, len(relations))
		for _, r := range relations {
			if !seen[r.OtherTaskID] {
				seen[r.OtherTaskID] = true
				ids = append(ids, r.OtherTaskID)
			}
		}
		if len(ids) == 0 {
			return nil
		}

		subtasks, err := GetTasksSimpleByIDs(s, ids)
		if err != nil {
			return err
		}
		level = make([]int64, 0, len(subtasks))
		for _, sub := range subtasks {
			if sub.isRepeating() {
				continue
			}
			can, err := (&Task{ID: sub.ID}).CanUpdate(s, a)
			if err != nil && !isNotEditableError(err) {
				return err
			}
			if can && err == nil {
				level = append(level, sub.ID)
			}
		}
		if err := reopenTasks(s, a, level, shift); err != nil {
			return err
		}
	}
	return nil
}

// isNotEditableError reports whether a permission check failed because the task
// can't be edited, rather than because the check itself went wrong: its project
// is archived or was deleted, the task is gone, or the doer has no access.
func isNotEditableError(err error) bool {
	return IsErrProjectIsArchived(err) ||
		IsErrProjectDoesNotExist(err) ||
		IsErrTaskDoesNotExist(err) ||
		IsErrGenericForbidden(err)
}

// reopenTasks marks the tasks undone and moves their dates and reminders by shift,
// through the regular update so buckets, events and reminders follow.
func reopenTasks(s *xorm.Session, a web.Auth, ids []int64, shift repeatShift) error {
	if len(ids) == 0 {
		return nil
	}
	existing, views, err := lockViewsAndTasksForWrite(s, a, ids)
	if err != nil {
		return err
	}
	reminders, err := getTaskReminderMap(s, ids)
	if err != nil {
		return err
	}
	for _, id := range ids {
		ot := existing[id]
		nt := &Task{
			ID:               id,
			ProjectID:        ot.ProjectID,
			reopenedByRepeat: true,
			Reminders:        make([]*TaskReminder, 0, len(reminders[id])),
		}
		nt.DueDate, nt.StartDate, nt.EndDate, nt.RepeatClockShifted = shift.applyToDates(&ot)
		changed := ot.Done ||
			!nt.DueDate.Equal(ot.DueDate) ||
			!nt.StartDate.Equal(ot.StartDate) ||
			!nt.EndDate.Equal(ot.EndDate)
		for _, r := range reminders[id] {
			moved := *r
			if moved.RelativeTo == "" {
				moved.Reminder = shift.apply(moved.Reminder)
				changed = changed || !moved.Reminder.Equal(r.Reminder)
			}
			nt.Reminders = append(nt.Reminders, &moved)
		}
		// An open subtask without dates has nothing to start over.
		if !changed {
			continue
		}
		if err := nt.updateSingleTaskInViews(s, a, []string{"done", "due_date", "start_date", "end_date", "reminders"}, ot, views, nil); err != nil {
			return err
		}
	}
	return nil
}

// taskRepeatColumns are the columns a client sets a task's repeat through.
var taskRepeatColumns = []string{
	"repeat_after",
	"repeat_mode",
	"repeat_unit",
	"repeat_interval",
	"repeat_weekdays",
	"repeat_from_completion",
}

func appendMissingColumns(cols []string, add ...string) []string {
	for _, c := range add {
		if !slices.Contains(cols, c) {
			cols = append(cols, c)
		}
	}
	return cols
}

// setRepeatContextFields fills in the read-only fields that tell clients which
// work week and time zone the task's repeat follows, those of rc.
func (t *Task) setRepeatContextFields(rc repeatContext) {
	t.RepeatWorkDays = rc.workDays
	t.RepeatTimeZone = rc.loc.String()
	t.RepeatSubtasksDefault = rc.subtasks
}

// RepeatLocation is the time zone a task's repeat counts days in: its creator's,
// or the configured default when CreatedBy is not loaded or has none.
func (t *Task) RepeatLocation() *time.Location {
	return repeatContextForUser(t.CreatedBy).loc
}

// RepeatWeekdayMask is the days a weekday repeat lands on: the task's own
// weekdays, or else its creator's work week. The work week is only known when
// CreatedBy is loaded; otherwise it is Monday to Friday.
func (t *Task) RepeatWeekdayMask() int {
	if mask := t.RepeatWeekdays & WeekdayMaskAll; mask != 0 {
		return mask
	}
	if t.CreatedBy != nil {
		return userWorkDays(t.CreatedBy)
	}
	return DefaultWorkDays
}
