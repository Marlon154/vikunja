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
	"time"

	"code.vikunja.io/api/pkg/config"
	"code.vikunja.io/api/pkg/user"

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

// repeatContext is where a task's repeats are computed: its creator's time zone
// and work week.
type repeatContext struct {
	loc      *time.Location
	workDays int
}

func defaultRepeatContext() repeatContext {
	return repeatContext{loc: config.GetTimeZone(), workDays: DefaultWorkDays}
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
	if u.WorkDays&WeekdayMaskAll != 0 {
		rc.workDays = u.WorkDays & WeekdayMaskAll
	}
	return rc
}

// repeatContextForCreator loads the context of the user who created a task. Tasks
// created through a link share, or whose creator was deleted, use the defaults.
func repeatContextForCreator(s *xorm.Session, creatorID int64) (repeatContext, error) {
	if creatorID <= 0 {
		return defaultRepeatContext(), nil
	}
	u, err := user.GetUserByID(s, creatorID)
	if user.IsErrUserDoesNotExist(err) {
		return defaultRepeatContext(), nil
	}
	if err != nil {
		return repeatContext{}, err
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

	base := ref
	if r.fromCompletion {
		ref = atTimeOf(now.In(r.loc), ref.In(r.loc))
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
		c := addCivilDays(refL, k*step)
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
	if anchor < 1 || anchor > 31 {
		anchor = refL.Day()
	}
	k := max((monthIndex(base.In(r.loc))-monthIndex(refL))/step, 1)
	for {
		c := addMonthsClamped(refL, k*step, anchor)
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
	first := atTimeOf(base.In(r.loc), refL)
	// The next matching week starts at most interval weeks after base's week.
	limit := 7 * (r.interval + 1)
	for i := int64(0); i < limit; i++ {
		c := addCivilDays(first, i)
		if !c.After(base) || r.weekdays&(1<<int(c.Weekday())) == 0 {
			continue
		}
		if (weekIndex(c)-refWeek)%r.interval == 0 {
			return c
		}
	}
	// Unreachable while weekdays is non-zero.
	return addCivilDays(first, 7*r.interval)
}

// shift moves another of the task's dates by as much as the reference date moved
// from ref to newRef. Calendar units move it by whole days and keep its own time
// of day; fixed units move it by the same duration.
func (r repeatRule) shift(t, ref, newRef time.Time) time.Time {
	if t.IsZero() {
		return t
	}
	if _, fixed := r.unit.fixedDuration(); fixed {
		return shiftTime(t, ref, newRef)
	}
	days := civilDay(newRef.In(r.loc)) - civilDay(ref.In(r.loc))
	return addCivilDays(t.In(r.loc), days)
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

// atTimeOf returns day's calendar date at clock's time of day, in day's location.
func atTimeOf(day, clock time.Time) time.Time {
	return time.Date(day.Year(), day.Month(), day.Day(), clock.Hour(), clock.Minute(), clock.Second(), clock.Nanosecond(), day.Location())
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
		return RepeatUnitNone, 1, fromCompletion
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
	}
	return interval * unit.approxSeconds(), mode
}
