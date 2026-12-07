import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {describe, expect, it} from 'vitest'

import {
	DEFAULT_WORK_DAYS,
	REPEAT_UNITS,
	isRepeatingTask,
	nextOccurrence,
	repeatFromLegacy,
	repeatReferenceDate,
	repeatRuleFor,
	shiftDate,
	taskRepeat,
	taskRepeatContext,
	weekdaysInOrder,
	type RepeatUnit,
} from './repeat'
import {TASK_REPEAT_MODES} from '@/types/IRepeatMode'

interface RepeatVector {
	name: string
	unit: RepeatUnit
	interval: number
	weekdays?: number
	anchor_day?: number
	from_completion?: boolean
	tz: string
	ref: string
	now: string
	expected: string
}

// The backend runs the same cases in pkg/models/task_repeat_test.go.
const vectors: RepeatVector[] = JSON.parse(readFileSync(
	resolve(__dirname, '../../../pkg/models/testdata/repeat_vectors.json'),
	'utf8',
))

describe('nextOccurrence', () => {
	it('has the shared vectors', () => {
		expect(vectors.length).toBeGreaterThan(0)
	})

	it.each(vectors.map(v => [v.name, v] as const))('%s', (_name, v) => {
		const rule = repeatRuleFor({
			repeat_unit: v.unit,
			repeat_interval: v.interval,
			repeat_weekdays: v.weekdays ?? 0,
			repeat_anchor_day: v.anchor_day ?? 0,
			repeat_from_completion: v.from_completion ?? false,
		}, {timeZone: v.tz, workDays: DEFAULT_WORK_DAYS})
		expect(rule).not.toBeNull()

		const got = nextOccurrence(rule!, new Date(v.ref), new Date(v.now))
		expect(got.toISOString()).toBe(new Date(v.expected).toISOString())
	})

	it('does not walk an ancient series one step at a time', () => {
		const ref = new Date('1900-01-01T09:00:00+01:00')
		const now = new Date('2026-12-07T10:00:00+01:00')
		for (const unit of [REPEAT_UNITS.Second, REPEAT_UNITS.Day, REPEAT_UNITS.Week, REPEAT_UNITS.Month, REPEAT_UNITS.Year, REPEAT_UNITS.Weekday]) {
			const rule = repeatRuleFor({repeat_unit: unit}, {timeZone: 'Europe/Berlin', workDays: 0})!
			const started = performance.now()
			const got = nextOccurrence(rule, ref, now)
			expect(performance.now() - started, unit).toBeLessThan(100)
			expect(got.getTime(), unit).toBeGreaterThan(now.getTime())
		}
	})
})

describe('repeatRuleFor', () => {
	const context = {timeZone: 'Europe/Berlin', workDays: 0b0011111}

	it('does not repeat without a unit or legacy interval', () => {
		expect(repeatRuleFor({}, context)).toBeNull()
	})

	it('treats interval 0 as 1', () => {
		expect(repeatRuleFor({repeat_unit: 'day'}, context)?.interval).toBe(1)
	})

	it('follows the work week when a weekday repeat has no days', () => {
		expect(repeatRuleFor({repeat_unit: 'weekday'}, context)?.weekdays).toBe(0b0011111)
		expect(repeatRuleFor({repeat_unit: 'weekday'}, {...context, workDays: 0})?.weekdays).toBe(DEFAULT_WORK_DAYS)
	})

	it('reads the legacy fields when no unit is set', () => {
		const rule = repeatRuleFor({repeat_after: 2 * 86400, repeat_mode: TASK_REPEAT_MODES.REPEAT_MODE_FROM_CURRENT_DATE}, context)
		expect(rule).toMatchObject({unit: 'day', interval: 2, fromCompletion: true})
	})
})

describe('repeatFromLegacy', () => {
	it.each([
		[0, 0, '', 0, false],
		[0, 1, 'month', 1, false],
		[86400, 1, 'month', 1, false],
		[2 * 604800, 0, 'week', 2, false],
		[3 * 86400, 2, 'day', 3, true],
		[90 * 60, 0, 'minute', 90, false],
		[8600, 0, 'second', 8600, false],
	])('%i seconds in mode %i', (after, mode, unit, interval, fromCompletion) => {
		expect(repeatFromLegacy(after, mode)).toEqual({unit, interval, fromCompletion})
	})
})

describe('isRepeatingTask', () => {
	it('knows calendar units', () => {
		expect(isRepeatingTask({repeat_unit: 'weekday'})).toBe(true)
		expect(isRepeatingTask({repeat_unit: 'year', repeat_after: 365 * 86400})).toBe(true)
	})

	it('falls back to the legacy fields', () => {
		expect(isRepeatingTask({repeat_after: 3600})).toBe(true)
		expect(isRepeatingTask({repeat_mode: TASK_REPEAT_MODES.REPEAT_MODE_MONTH})).toBe(true)
		expect(isRepeatingTask({repeat_after: 0, repeat_mode: 0})).toBe(false)
	})

	it('treats an unknown unit like the legacy fields', () => {
		expect(taskRepeat({repeat_unit: 'fortnight', repeat_after: 0}).unit).toBe('')
	})
})

describe('shiftDate', () => {
	it('keeps the time of day across DST for calendar units', () => {
		const rule = repeatRuleFor({repeat_unit: 'day'}, {timeZone: 'Europe/Berlin', workDays: 0})!
		const ref = new Date('2026-03-28T09:00:00+01:00')
		const newRef = new Date('2026-03-29T09:00:00+02:00')
		const start = new Date('2026-03-27T18:00:00+01:00')
		expect(shiftDate(rule, start, ref, newRef).toISOString()).toBe(new Date('2026-03-28T18:00:00+01:00').toISOString())
	})

	it('moves fixed units by the same duration', () => {
		const rule = repeatRuleFor({repeat_unit: 'hour', repeat_interval: 2}, {timeZone: 'Europe/Berlin', workDays: 0})!
		const ref = new Date('2026-12-07T09:00:00Z')
		const newRef = new Date('2026-12-07T13:00:00Z')
		expect(shiftDate(rule, new Date('2026-12-07T08:30:00Z'), ref, newRef).toISOString()).toBe('2026-12-07T12:30:00.000Z')
	})
})

describe('repeatReferenceDate', () => {
	it('prefers the due date and skips unset dates', () => {
		expect(repeatReferenceDate({
			due_date: '0001-01-01T00:00:00Z',
			start_date: '2026-12-07T09:00:00Z',
			end_date: '2026-12-08T09:00:00Z',
		})?.toISOString()).toBe('2026-12-07T09:00:00.000Z')
	})

	it('falls back to the earliest reminder', () => {
		expect(repeatReferenceDate({
			reminders: [{reminder: '2026-12-09T09:00:00Z'}, {reminder: '2026-12-08T09:00:00Z'}],
		})?.toISOString()).toBe('2026-12-08T09:00:00.000Z')
	})

	it('is null without dates', () => {
		expect(repeatReferenceDate({})).toBeNull()
	})
})

describe('weekdaysInOrder', () => {
	it('starts the week on the given day', () => {
		expect(weekdaysInOrder(0b1000011, 1)).toEqual([1, 6, 0])
		expect(weekdaysInOrder(0b1000011, 0)).toEqual([0, 1, 6])
	})
})

describe('taskRepeatContext', () => {
	const own = {timeZone: 'Europe/Berlin', workDays: 0b1111110}

	it('follows what the server says about the creator', () => {
		expect(taskRepeatContext({repeat_time_zone: 'Asia/Tokyo', repeat_work_days: 0b0011111}, own))
			.toEqual({timeZone: 'Asia/Tokyo', workDays: 0b0011111})
	})

	it('uses the user\'s own for a task the server has not sent', () => {
		expect(taskRepeatContext({}, own)).toEqual(own)
	})

	it('skips a time zone the browser does not know', () => {
		expect(taskRepeatContext({repeat_time_zone: 'Mars/Olympus'}, own).timeZone).toBe('Europe/Berlin')
	})

	it('falls back to Monday to Friday', () => {
		expect(taskRepeatContext({}, {}).workDays).toBe(DEFAULT_WORK_DAYS)
	})
})
