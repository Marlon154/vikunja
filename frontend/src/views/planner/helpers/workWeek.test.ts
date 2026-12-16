process.env.TZ = 'Europe/Berlin'

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {effectScope} from 'vue'

import {dayKey} from './dayLayout'
import {HOVER_OPEN_MS, useHoverOpen} from './useHoverOpen'
import {
	addWorkDays,
	isWorkDay,
	monthColumns,
	nextWorkDay,
	weekColumns,
	workDayMask,
	workDayWindow,
} from './workWeek'

const MON_FRI = 0b0111110
const SUN_THU = 0b0011111
const ALL_DAYS = 0b1111111

// 2026-12-14 is a Monday.
function day(date: string): Date {
	return new Date(`${date}T00:00:00`)
}

function keys(days: Date[]): string[] {
	return days.map(d => dayKey(d))
}

function week(from: string): Date[] {
	const start = day(from)
	return Array.from({length: 7}, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i))
}

describe('workDayMask', () => {
	it('falls back to Monday to Friday for an empty mask', () => {
		expect(workDayMask(0)).toBe(MON_FRI)
		expect(workDayMask(undefined)).toBe(MON_FRI)
		expect(workDayMask(null)).toBe(MON_FRI)
	})

	it('keeps a mask and drops bits past Saturday', () => {
		expect(workDayMask(SUN_THU)).toBe(SUN_THU)
		expect(workDayMask(0b10000001)).toBe(0b0000001)
	})
})

describe('isWorkDay', () => {
	it('reads bit d as weekday d', () => {
		expect(isWorkDay(day('2026-12-14'), MON_FRI)).toBe(true)
		expect(isWorkDay(day('2026-12-19'), MON_FRI)).toBe(false)
		expect(isWorkDay(day('2026-12-20'), MON_FRI)).toBe(false)
		expect(isWorkDay(day('2026-12-20'), SUN_THU)).toBe(true)
		expect(isWorkDay(day('2026-12-18'), SUN_THU)).toBe(false)
	})
})

describe('weekColumns', () => {
	it('folds the days off of a Monday week', () => {
		const columns = weekColumns(week('2026-12-14'), MON_FRI, new Set())
		expect(columns.map(c => c.folded)).toEqual([false, false, false, false, false, true, true])
		expect(columns.map(c => c.nonWork)).toEqual([false, false, false, false, false, true, true])
		expect(columns[5].key).toBe('2026-12-19')
	})

	it('folds the weekend wherever the week starts', () => {
		const columns = weekColumns(week('2026-12-13'), MON_FRI, new Set())
		expect(columns.map(c => c.folded)).toEqual([true, false, false, false, false, false, true])
	})

	it('draws an opened day off as a shaded column', () => {
		const columns = weekColumns(week('2026-12-14'), MON_FRI, new Set(['2026-12-19']))
		expect(columns[5]).toMatchObject({
			key: '2026-12-19',
			nonWork: true,
			folded: false,
		})
		expect(columns[6]).toMatchObject({
			key: '2026-12-20',
			nonWork: true,
			folded: true,
		})
	})

	it('folds nothing outside a work week', () => {
		const columns = weekColumns(week('2026-12-14'), null, new Set())
		expect(columns.every(c => !c.folded && !c.nonWork)).toBe(true)
	})

	it('folds nothing when every day is a work day', () => {
		const columns = weekColumns(week('2026-12-14'), ALL_DAYS, new Set())
		expect(columns.every(c => !c.folded && !c.nonWork)).toBe(true)
	})
})

describe('monthColumns', () => {
	it('folds the weekdays off in the order of the week', () => {
		expect(monthColumns(1, MON_FRI, new Set()).map(c => [c.weekday, c.folded]))
			.toEqual([[1, false], [2, false], [3, false], [4, false], [5, false], [6, true], [0, true]])
		expect(monthColumns(0, MON_FRI, new Set()).map(c => c.folded))
			.toEqual([true, false, false, false, false, false, true])
	})

	it('opens a weekday', () => {
		const columns = monthColumns(1, MON_FRI, new Set([6]))
		expect(columns[5]).toEqual({
			weekday: 6,
			nonWork: true,
			folded: false,
		})
		expect(columns[6]).toEqual({
			weekday: 0,
			nonWork: true,
			folded: true,
		})
	})

	it('folds nothing outside a work week', () => {
		expect(monthColumns(1, null, new Set()).some(c => c.folded || c.nonWork)).toBe(false)
	})
})

describe('nextWorkDay', () => {
	it('keeps a work day', () => {
		expect(dayKey(nextWorkDay(day('2026-12-16'), MON_FRI))).toBe('2026-12-16')
	})

	it('moves a day off to the next work day', () => {
		expect(dayKey(nextWorkDay(day('2026-12-19'), MON_FRI))).toBe('2026-12-21')
		expect(dayKey(nextWorkDay(new Date('2026-12-20T15:30:00'), MON_FRI))).toBe('2026-12-21')
	})
})

describe('workDayWindow', () => {
	it('takes three work days within a week', () => {
		expect(keys(workDayWindow(day('2026-12-14'), 3, MON_FRI))).toEqual(['2026-12-14', '2026-12-15', '2026-12-16'])
	})

	it('keeps the days off between the work days', () => {
		expect(keys(workDayWindow(day('2026-12-17'), 3, MON_FRI)))
			.toEqual(['2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21'])
	})

	it('does not end on a day off', () => {
		expect(keys(workDayWindow(day('2026-12-16'), 3, MON_FRI))).toEqual(['2026-12-16', '2026-12-17', '2026-12-18'])
	})

	it('starts at the next work day when the anchor is a day off', () => {
		expect(keys(workDayWindow(day('2026-12-19'), 3, MON_FRI))).toEqual(['2026-12-21', '2026-12-22', '2026-12-23'])
	})

	it('follows another work week', () => {
		expect(keys(workDayWindow(day('2026-12-17'), 3, SUN_THU)))
			.toEqual(['2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21'])
	})

	it('is a plain run of days when every day is a work day', () => {
		expect(keys(workDayWindow(day('2026-12-19'), 3, ALL_DAYS))).toEqual(['2026-12-19', '2026-12-20', '2026-12-21'])
	})

	it('steps over a clock change', () => {
		// The clocks go back on Sunday 2026-10-25 in Europe/Berlin.
		expect(keys(workDayWindow(day('2026-10-23'), 2, MON_FRI)))
			.toEqual(['2026-10-23', '2026-10-24', '2026-10-25', '2026-10-26'])
	})
})

describe('addWorkDays', () => {
	it('moves by one work day', () => {
		expect(dayKey(addWorkDays(day('2026-12-14'), 1, MON_FRI))).toBe('2026-12-15')
		expect(dayKey(addWorkDays(day('2026-12-15'), -1, MON_FRI))).toBe('2026-12-14')
	})

	it('skips the weekend both ways', () => {
		expect(dayKey(addWorkDays(day('2026-12-18'), 1, MON_FRI))).toBe('2026-12-21')
		expect(dayKey(addWorkDays(day('2026-12-21'), -1, MON_FRI))).toBe('2026-12-18')
	})

	it('moves from the next work day when starting on a day off', () => {
		expect(dayKey(addWorkDays(day('2026-12-19'), 1, MON_FRI))).toBe('2026-12-22')
		expect(dayKey(addWorkDays(day('2026-12-19'), -1, MON_FRI))).toBe('2026-12-18')
		expect(dayKey(addWorkDays(day('2026-12-19'), 0, MON_FRI))).toBe('2026-12-21')
	})

	it('moves by several work days', () => {
		expect(dayKey(addWorkDays(day('2026-12-17'), 3, MON_FRI))).toBe('2026-12-22')
	})
})

describe('useHoverOpen', () => {
	beforeEach(() => {
		vi.useFakeTimers()
	})

	afterEach(() => {
		vi.useRealTimers()
	})

	function setup() {
		const open = vi.fn()
		const scope = effectScope()
		const hoverOpen = scope.run(() => useHoverOpen(open))!
		return {open, scope, ...hoverOpen}
	}

	it('opens what is held over long enough', () => {
		const {open, hover, hovered} = setup()
		hover('2026-12-19')
		expect(hovered.value).toBe('2026-12-19')
		vi.advanceTimersByTime(HOVER_OPEN_MS - 1)
		expect(open).not.toHaveBeenCalled()
		vi.advanceTimersByTime(1)
		expect(open).toHaveBeenCalledWith('2026-12-19')
		expect(hovered.value).toBeNull()
	})

	it('keeps the timer running while the same key is reported again', () => {
		const {open, hover} = setup()
		hover('2026-12-19')
		vi.advanceTimersByTime(300)
		hover('2026-12-19')
		vi.advanceTimersByTime(200)
		expect(open).toHaveBeenCalledTimes(1)
	})

	it('starts over on another key and stops on leaving', () => {
		const {open, hover} = setup()
		hover('2026-12-19')
		vi.advanceTimersByTime(300)
		hover('2026-12-20')
		vi.advanceTimersByTime(300)
		expect(open).not.toHaveBeenCalled()
		hover(null)
		vi.advanceTimersByTime(HOVER_OPEN_MS)
		expect(open).not.toHaveBeenCalled()
	})

	it('stops with its scope', () => {
		const {open, hover, scope} = setup()
		hover('2026-12-19')
		scope.stop()
		vi.advanceTimersByTime(HOVER_OPEN_MS)
		expect(open).not.toHaveBeenCalled()
	})
})
