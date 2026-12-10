// The frontend copy of the backend's repeat calculation in pkg/models/task_repeat.go.
// Both run the cases in pkg/models/testdata/repeat_vectors.json, so keep them in step.

import type {Task} from '@/client/generated'
import {TASK_REPEAT_MODES} from '@/types/IRepeatMode'

export const REPEAT_UNITS = {
	None: '',
	Second: 'second',
	Minute: 'minute',
	Hour: 'hour',
	Day: 'day',
	Week: 'week',
	Month: 'month',
	Year: 'year',
	// Repeats on the days in repeat_weekdays, every repeat_interval weeks.
	Weekday: 'weekday',
} as const

export type RepeatUnit = typeof REPEAT_UNITS[keyof typeof REPEAT_UNITS]

const KNOWN_UNITS = new Set<string>(Object.values(REPEAT_UNITS))

export function isRepeatUnit(unit: unknown): unit is RepeatUnit {
	return typeof unit === 'string' && KNOWN_UNITS.has(unit)
}

// Weekday masks hold one bit per day, bit 0 for Sunday through bit 6 for Saturday,
// so bit n is the day Date.prototype.getDay() returns as n.
export const WEEKDAY_MASK_ALL = 0b1111111
// Monday to Friday.
export const DEFAULT_WORK_DAYS = 0b0111110

const SECOND = 1000
const DAY_MS = 86400 * SECOND

const FIXED_UNIT_MS: Partial<Record<RepeatUnit, number>> = {
	[REPEAT_UNITS.Second]: SECOND,
	[REPEAT_UNITS.Minute]: 60 * SECOND,
	[REPEAT_UNITS.Hour]: 3600 * SECOND,
}

export type RepeatFields = Pick<Task,
	'repeat_after' | 'repeat_mode' | 'repeat_unit' | 'repeat_interval' | 'repeat_weekdays' | 'repeat_from_completion' | 'repeat_anchor_day'
>

export interface RepeatRule {
	unit: Exclude<RepeatUnit, ''>
	interval: number
	// The resolved mask for weekday repeats; never 0.
	weekdays: number
	// The day of month month and year repeats return to; 0 uses the reference date's day.
	anchorDay: number
	fromCompletion: boolean
	timeZone: string
}

export interface RepeatContext {
	timeZone: string
	// The work week weekday repeats without their own days follow.
	workDays: number
}

function validTimeZone(zone?: string | null): string | undefined {
	if (!zone) return undefined
	try {
		new Intl.DateTimeFormat('en-US', {timeZone: zone})
		return zone
	} catch {
		return undefined
	}
}

/**
 * The time zone and work week a task's repeat follows. The server sends its
 * creator's; a task it has not seen yet is the current user's own.
 */
export function taskRepeatContext(
	task: Pick<Task, 'repeat_time_zone' | 'repeat_work_days'>,
	own: {timeZone?: string | null, workDays?: number | null},
): RepeatContext {
	return {
		timeZone: validTimeZone(task.repeat_time_zone)
			?? validTimeZone(own.timeZone)
			?? Intl.DateTimeFormat().resolvedOptions().timeZone,
		workDays: (task.repeat_work_days ?? 0) & WEEKDAY_MASK_ALL
			|| (own.workDays ?? 0) & WEEKDAY_MASK_ALL
			|| DEFAULT_WORK_DAYS,
	}
}

/**
 * Translates the legacy repeat_after / repeat_mode pair, like repeatFromLegacy in Go.
 */
export function repeatFromLegacy(repeatAfter: number, mode: number): {unit: RepeatUnit, interval: number, fromCompletion: boolean} {
	const minute = 60
	const hour = 60 * minute
	const day = 24 * hour
	const week = 7 * day
	const fromCompletion = mode === TASK_REPEAT_MODES.REPEAT_MODE_FROM_CURRENT_DATE

	if (mode === TASK_REPEAT_MODES.REPEAT_MODE_MONTH) return {unit: REPEAT_UNITS.Month, interval: 1, fromCompletion: false}
	if (repeatAfter <= 0) return {unit: REPEAT_UNITS.None, interval: 0, fromCompletion}
	if (repeatAfter % week === 0) return {unit: REPEAT_UNITS.Week, interval: repeatAfter / week, fromCompletion}
	if (repeatAfter % day === 0) return {unit: REPEAT_UNITS.Day, interval: repeatAfter / day, fromCompletion}
	if (repeatAfter % hour === 0) return {unit: REPEAT_UNITS.Hour, interval: repeatAfter / hour, fromCompletion}
	if (repeatAfter % minute === 0) return {unit: REPEAT_UNITS.Minute, interval: repeatAfter / minute, fromCompletion}
	return {unit: REPEAT_UNITS.Second, interval: repeatAfter, fromCompletion}
}

/**
 * The task's repeat as calendar fields. Tasks that only carry the legacy pair are
 * read through it, like the backend does.
 */
export function taskRepeat(task: RepeatFields): {unit: RepeatUnit, interval: number, weekdays: number, fromCompletion: boolean, anchorDay: number} {
	const unit = task.repeat_unit ?? ''
	if (unit === '' || !isRepeatUnit(unit)) {
		const legacy = repeatFromLegacy(task.repeat_after ?? 0, task.repeat_mode ?? 0)
		return {...legacy, weekdays: 0, anchorDay: 0}
	}
	return {
		unit,
		interval: task.repeat_interval ?? 0,
		weekdays: (task.repeat_weekdays ?? 0) & WEEKDAY_MASK_ALL,
		fromCompletion: task.repeat_from_completion ?? false,
		anchorDay: task.repeat_anchor_day ?? 0,
	}
}

// Mirrors Task.isRepeating in pkg/models/tasks.go.
export function isRepeatingTask(task: RepeatFields): boolean {
	return taskRepeat(task).unit !== REPEAT_UNITS.None
}

/**
 * Resolves a task's repeat against its context, like repeatRuleFor in Go.
 */
export function repeatRuleFor(task: RepeatFields, context: RepeatContext): RepeatRule | null {
	const repeat = taskRepeat(task)
	if (repeat.unit === REPEAT_UNITS.None) return null

	let weekdays = repeat.weekdays
	if (repeat.unit === REPEAT_UNITS.Weekday && weekdays === 0) {
		weekdays = (context.workDays & WEEKDAY_MASK_ALL) || DEFAULT_WORK_DAYS
	}
	return {
		unit: repeat.unit,
		interval: Math.max(repeat.interval, 1),
		weekdays,
		anchorDay: repeat.anchorDay,
		fromCompletion: repeat.fromCompletion,
		timeZone: context.timeZone,
	}
}

/**
 * Returns the reference date's next occurrence. Normally that is the first occurrence
 * of the series through ref that lies after now, so missed occurrences are skipped.
 * With fromCompletion the series restarts on the day the task is completed, keeping
 * ref's time of day (or at now itself for hour-based units).
 */
export function nextOccurrence(rule: RepeatRule, ref: Date, now: Date): Date {
	const fixed = FIXED_UNIT_MS[rule.unit]
	if (fixed !== undefined) {
		const step = rule.interval * fixed
		if (rule.fromCompletion) return new Date(now.getTime() + step)
		return addRepeatIntervalToTime(now, ref, step)
	}

	const tz = rule.timeZone
	let anchorDay = rule.anchorDay
	let base = ref
	if (rule.fromCompletion) {
		ref = atTimeOf(now, ref, tz)
		base = ref
		anchorDay = 0
	} else if (now.getTime() > base.getTime()) {
		base = now
	}

	switch (rule.unit) {
		case REPEAT_UNITS.Day:
		case REPEAT_UNITS.Week:
			return nextByDays(rule, ref, base)
		case REPEAT_UNITS.Month:
		case REPEAT_UNITS.Year:
			return nextByMonths(rule, anchorDay, ref, base)
		case REPEAT_UNITS.Weekday:
			return nextWeekday(rule, ref, base)
	}
	return ref
}

/**
 * Moves another of the task's dates by as much as the reference date moved from ref to
 * newRef. Calendar units move it by whole days and keep its own time of day; fixed units
 * move it by the same duration.
 */
export function shiftDate(rule: RepeatRule, date: Date, ref: Date, newRef: Date): Date {
	if (FIXED_UNIT_MS[rule.unit] !== undefined) {
		return new Date(date.getTime() + newRef.getTime() - ref.getTime())
	}
	const days = civilDay(newRef, rule.timeZone) - civilDay(ref, rule.timeZone)
	return addCivilDays(date, days, rule.timeZone)
}

// The previous series step that lies after now, in constant time (GHSA-r4fg-73rc-hhh7).
function addRepeatIntervalToTime(now: Date, ref: Date, step: number): Date {
	if (step <= 0) return ref
	if (ref.getTime() >= now.getTime()) return new Date(ref.getTime() + step)
	const intervals = Math.floor((now.getTime() - ref.getTime()) / step) + 1
	return new Date(ref.getTime() + intervals * step)
}

function nextByDays(rule: RepeatRule, ref: Date, base: Date): Date {
	const tz = rule.timeZone
	const step = rule.unit === REPEAT_UNITS.Week ? rule.interval * 7 : rule.interval
	let k = Math.max(Math.trunc((civilDay(base, tz) - civilDay(ref, tz)) / step), 1)
	for (;;) {
		const candidate = addCivilDays(ref, k * step, tz)
		if (candidate.getTime() > base.getTime()) return candidate
		k++
	}
}

function nextByMonths(rule: RepeatRule, anchorDay: number, ref: Date, base: Date): Date {
	const tz = rule.timeZone
	const step = rule.unit === REPEAT_UNITS.Year ? rule.interval * 12 : rule.interval
	const refClock = wallClock(ref, tz)
	const anchor = anchorDayFits(anchorDay, refClock) ? anchorDay : refClock.day
	let k = Math.max(Math.trunc((monthIndex(base, tz) - monthIndex(ref, tz)) / step), 1)
	for (;;) {
		const candidate = addMonthsClamped(ref, k * step, anchor, tz)
		if (candidate.getTime() > base.getTime()) return candidate
		k++
	}
}

// Whether anchor can be the day of month the series through the date returns
// to: the date is on that day, or on the last day of a month too short to have
// it. Anything else is a leftover, for instance from before the creator changed
// their time zone, and counting from it would move the task by a day.
function anchorDayFits(anchor: number, c: WallClock): boolean {
	if (anchor < 1 || anchor > 31) return false
	return c.day === anchor || (c.day < anchor && c.day === daysInMonth(c.year, c.month))
}

function nextWeekday(rule: RepeatRule, ref: Date, base: Date): Date {
	const tz = rule.timeZone
	const refWeek = weekIndex(civilDay(ref, tz))
	const first = atTimeOf(base, ref, tz)
	// The next matching week starts at most interval weeks after base's week.
	const limit = 7 * (rule.interval + 1)
	for (let i = 0; i < limit; i++) {
		const candidate = addCivilDays(first, i, tz)
		const day = civilDay(candidate, tz)
		if (candidate.getTime() <= base.getTime() || (rule.weekdays & (1 << weekdayOf(day))) === 0) continue
		if ((weekIndex(day) - refWeek) % rule.interval === 0) return candidate
	}
	// Unreachable while weekdays is non-zero.
	return addCivilDays(first, 7 * rule.interval, tz)
}

interface WallClock {
	year: number
	month: number // 1-12
	day: number
	hour: number
	minute: number
	second: number
	millisecond: number
}

const formatters = new Map<string, Intl.DateTimeFormat>()

function formatterFor(timeZone: string): Intl.DateTimeFormat {
	let formatter = formatters.get(timeZone)
	if (!formatter) {
		formatter = new Intl.DateTimeFormat('en-US', {
			timeZone,
			hourCycle: 'h23',
			year: 'numeric',
			month: 'numeric',
			day: 'numeric',
			hour: 'numeric',
			minute: 'numeric',
			second: 'numeric',
			era: 'short',
		})
		formatters.set(timeZone, formatter)
	}
	return formatter
}

// The calendar date and time of day of an instant in a time zone.
function wallClock(date: Date, timeZone: string): WallClock {
	const parts: Record<string, string> = {}
	for (const part of formatterFor(timeZone).formatToParts(date)) {
		parts[part.type] = part.value
	}
	let year = Number(parts.year)
	if (parts.era === 'BC' || parts.era === 'B') year = 1 - year
	return {
		year,
		month: Number(parts.month),
		day: Number(parts.day),
		hour: Number(parts.hour),
		minute: Number(parts.minute),
		second: Number(parts.second),
		millisecond: ((date.getTime() % SECOND) + SECOND) % SECOND,
	}
}

function utcOf(c: WallClock): number {
	const d = new Date(0)
	d.setUTCFullYear(c.year, c.month - 1, c.day)
	d.setUTCHours(c.hour, c.minute, c.second, c.millisecond)
	return d.getTime()
}

function offsetAt(instant: number, timeZone: string): number {
	return utcOf(wallClock(new Date(instant), timeZone)) - instant
}

// The instant a wall clock time in a time zone names. Like Go's time.Date, values out of
// range roll over (day 32 is the 1st of the next month) and a time a DST change skips or
// repeats resolves to one of the two offsets involved.
function fromWallClock(c: WallClock, timeZone: string): Date {
	const local = utcOf(c)
	const offset = offsetAt(local, timeZone)
	let instant = local - offset
	const actual = offsetAt(instant, timeZone)
	if (actual !== offset) instant = local - actual
	return new Date(instant)
}

// The number of days between 1970-01-01 and the date's calendar day in the time zone.
function civilDay(date: Date, timeZone: string): number {
	const c = wallClock(date, timeZone)
	return Math.floor(utcOf({...c, hour: 0, minute: 0, second: 0, millisecond: 0}) / DAY_MS)
}

// 1970-01-01 was a Thursday.
function weekdayOf(civil: number): number {
	return ((civil + 4) % 7 + 7) % 7
}

// Weeks start on Monday.
function weekIndex(civil: number): number {
	return Math.floor((civil + 3) / 7)
}

function monthIndex(date: Date, timeZone: string): number {
	const c = wallClock(date, timeZone)
	return c.year * 12 + c.month - 1
}

function addCivilDays(date: Date, days: number, timeZone: string): Date {
	const c = wallClock(date, timeZone)
	return fromWallClock({...c, day: c.day + days}, timeZone)
}

function daysInMonth(year: number, month: number): number {
	return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

// Moves the date by months to the given day, or to the month's last day if it is shorter.
function addMonthsClamped(date: Date, months: number, day: number, timeZone: string): Date {
	const c = wallClock(date, timeZone)
	const total = c.year * 12 + c.month - 1 + months
	const year = Math.floor(total / 12)
	const month = total - year * 12 + 1
	return fromWallClock({...c, year, month, day: Math.min(day, daysInMonth(year, month))}, timeZone)
}

// The calendar day of day at the time of day of clock, both in the time zone.
function atTimeOf(day: Date, clock: Date, timeZone: string): Date {
	const d = wallClock(day, timeZone)
	const t = wallClock(clock, timeZone)
	return fromWallClock({...d, hour: t.hour, minute: t.minute, second: t.second, millisecond: t.millisecond}, timeZone)
}

/**
 * The days of a weekday mask, in the order of a week starting on weekStart (0 = Sunday).
 */
export function weekdaysInOrder(mask: number, weekStart = 1): number[] {
	const days: number[] = []
	for (let i = 0; i < 7; i++) {
		const day = (weekStart + i) % 7
		if (mask & (1 << day)) days.push(day)
	}
	return days
}

/**
 * The date a repeating task's series follows: due date, else start date, else end date,
 * else the earliest reminder. Mirrors repeatReferenceDate in Go.
 */
export function repeatReferenceDate(task: Pick<Task, 'due_date' | 'start_date' | 'end_date' | 'reminders'>): Date | null {
	for (const value of [task.due_date, task.start_date, task.end_date]) {
		const date = parseApiDate(value)
		if (date) return date
	}
	let earliest: Date | null = null
	for (const reminder of task.reminders ?? []) {
		const date = parseApiDate(reminder.reminder)
		if (date && (!earliest || date < earliest)) earliest = date
	}
	return earliest
}

function parseApiDate(value: string | null | undefined): Date | null {
	if (!value) return null
	const date = new Date(value)
	// The API sends the zero time (year 1) for unset dates.
	if (Number.isNaN(date.getTime()) || date.getUTCFullYear() <= 1) return null
	return date
}

/**
 * The closest legacy repeat_after / repeat_mode pair, like repeatToLegacy in Go. The
 * server derives it as well; setting it here keeps a task consistent until it answers.
 */
export function repeatToLegacy(unit: RepeatUnit, interval: number, weekdays: number, fromCompletion: boolean): {repeat_after: number, repeat_mode: number} {
	const mode = fromCompletion
		? TASK_REPEAT_MODES.REPEAT_MODE_FROM_CURRENT_DATE
		: TASK_REPEAT_MODES.REPEAT_MODE_DEFAULT
	const n = Math.max(interval, 1)
	const day = 86400
	switch (unit) {
		case REPEAT_UNITS.None:
			return {repeat_after: 0, repeat_mode: mode}
		case REPEAT_UNITS.Month:
			if (n === 1 && !fromCompletion) return {repeat_after: 0, repeat_mode: TASK_REPEAT_MODES.REPEAT_MODE_MONTH}
			return {repeat_after: n * 30 * day, repeat_mode: mode}
		case REPEAT_UNITS.Weekday: {
			const days = weekdaysInOrder(weekdays & WEEKDAY_MASK_ALL).length
			return {repeat_after: days === 1 ? n * 7 * day : day, repeat_mode: mode}
		}
		case REPEAT_UNITS.Year:
			return {repeat_after: n * 365 * day, repeat_mode: mode}
		case REPEAT_UNITS.Week:
			return {repeat_after: n * 7 * day, repeat_mode: mode}
		case REPEAT_UNITS.Day:
			return {repeat_after: n * day, repeat_mode: mode}
		default:
			return {repeat_after: n * (FIXED_UNIT_MS[unit] ?? 0) / SECOND, repeat_mode: mode}
	}
}

// The first day on or after date, in local time, that is one of days (bit 0 is Sunday); same time of day.
export function firstWeekdayOnOrAfter(date: Date, days: number): Date {
	const result = new Date(date)
	if ((days & WEEKDAY_MASK_ALL) === 0) return result
	while ((days & (1 << result.getDay())) === 0) {
		result.setDate(result.getDate() + 1)
	}
	return result
}
