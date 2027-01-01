import {describe, it, expect} from 'vitest'
import {allDayCoveredDays, expandOccurrences} from './expandOccurrences'
import {TASK_REPEAT_MODES} from '@/types/IRepeatMode'
import type {TaskResponse} from '@/client/queries/tasks'

function makeTask(overrides: Partial<TaskResponse>): TaskResponse {
	return {
		id: 1,
		repeat_after: 0,
		repeat_mode: TASK_REPEAT_MODES.REPEAT_MODE_DEFAULT,
		...overrides,
	} as TaskResponse
}

describe('expandOccurrences', () => {
	it('returns nothing for a task without start or end', () => {
		const task = makeTask({start_date: new Date('2026-06-22T10:00:00').toISOString()})
		expect(expandOccurrences(task, new Date('2026-06-22'), new Date('2026-06-29'))).toHaveLength(0)
	})

	it('returns a single non-recurring instance, not a ghost', () => {
		const task = makeTask({
			start_date: new Date('2026-06-23T10:00:00').toISOString(),
			end_date: new Date('2026-06-23T11:00:00').toISOString(),
		})
		const out = expandOccurrences(task, new Date('2026-06-22T00:00:00'), new Date('2026-06-29T00:00:00'))
		expect(out).toHaveLength(1)
		expect(out[0].isGhost).toBe(false)
	})

	it('skips an instance entirely outside the range', () => {
		const task = makeTask({
			start_date: new Date('2026-01-01T10:00:00').toISOString(),
			end_date: new Date('2026-01-01T11:00:00').toISOString(),
		})
		const out = expandOccurrences(task, new Date('2026-06-22T00:00:00'), new Date('2026-06-29T00:00:00'))
		expect(out).toHaveLength(0)
	})

	it('projects weekly ghosts across a month, only the first is real', () => {
		const task = makeTask({
			start_date: new Date('2026-06-01T09:00:00').toISOString(),
			end_date: new Date('2026-06-01T10:00:00').toISOString(),
			repeat_after: 604800, // 1 week
		})
		const out = expandOccurrences(task, new Date('2026-06-01T00:00:00'), new Date('2026-06-29T00:00:00'))
		// Jun 1, 8, 15, 22 (29 is excluded by the open upper bound)
		expect(out.map(o => o.start.getDate())).toEqual([1, 8, 15, 22])
		expect(out[0].isGhost).toBe(false)
		expect(out.slice(1).every(o => o.isGhost)).toBe(true)
	})

	it('preserves duration on ghost occurrences', () => {
		const task = makeTask({
			start_date: new Date('2026-06-01T09:00:00').toISOString(),
			end_date: new Date('2026-06-01T10:30:00').toISOString(),
			repeat_after: 86400, // 1 day
		})
		const out = expandOccurrences(task, new Date('2026-06-01T00:00:00'), new Date('2026-06-04T00:00:00'))
		out.forEach(o => expect(o.end.getTime() - o.start.getTime()).toBe(90 * 60 * 1000))
	})

	it('projects into a window far past the cap from a long-untouched daily task', () => {
		// Stored start is well over a year before the window; stepping naively from
		// the start would exhaust the iteration cap before reaching it.
		const task = makeTask({
			start_date: new Date('2024-01-01T09:00:00').toISOString(),
			end_date: new Date('2024-01-01T10:00:00').toISOString(),
			repeat_after: 86400, // 1 day
		})
		const out = expandOccurrences(task, new Date('2026-06-22T00:00:00'), new Date('2026-06-24T00:00:00'))
		expect(out.map(o => o.start.getDate())).toEqual([22, 23])
		expect(out.every(o => o.isGhost)).toBe(true)
	})

	it('honours monthly repeat mode regardless of repeat_after', () => {
		const task = makeTask({
			start_date: new Date('2026-01-15T09:00:00').toISOString(),
			end_date: new Date('2026-01-15T10:00:00').toISOString(),
			repeat_mode: TASK_REPEAT_MODES.REPEAT_MODE_MONTH,
			repeat_after: 0,
		})
		const out = expandOccurrences(task, new Date('2026-01-01T00:00:00'), new Date('2026-04-01T00:00:00'))
		expect(out.map(o => o.start.getMonth())).toEqual([0, 1, 2])
	})

	it('projects a monthly task with a far-past start into the window', () => {
		// A ms-based coarse jump computed from the first (short February) interval
		// used to overshoot the window entirely and drop the occurrence.
		const task = makeTask({
			start_date: new Date('2020-02-15T09:00:00').toISOString(),
			end_date: new Date('2020-02-15T10:00:00').toISOString(),
			repeat_mode: TASK_REPEAT_MODES.REPEAT_MODE_MONTH,
			repeat_after: 0,
		})
		const out = expandOccurrences(task, new Date('2026-06-01T00:00:00'), new Date('2026-07-01T00:00:00'))
		expect(out).toHaveLength(1)
		expect(out[0].start.getDate()).toBe(15)
		expect(out[0].isGhost).toBe(true)
	})

	it('clamps month-end dates like the backend instead of overflowing', () => {
		// Jan 31 + 1 month = Feb 28 (2026 is not a leap year), never Mar 3. Like
		// the backend, the next month returns to the 31st.
		const task = makeTask({
			start_date: new Date('2026-01-31T09:00:00').toISOString(),
			end_date: new Date('2026-01-31T10:00:00').toISOString(),
			repeat_mode: TASK_REPEAT_MODES.REPEAT_MODE_MONTH,
			repeat_after: 0,
		})
		const out = expandOccurrences(task, new Date('2026-02-01T00:00:00'), new Date('2026-04-01T00:00:00'))
		expect(out.map(o => [o.start.getMonth(), o.start.getDate(), o.start.getHours()])).toEqual([
			[1, 28, 9],
			[2, 31, 9],
		])
	})

	// The month grid shows up to six weeks, and a task that is older than them is projected from a
	// little before their start.
	it.each(['2026-06-01', '2024-01-01'])('projects a five-minute repeat from %s to the end of six weeks', start => {
		const task = makeTask({
			start_date: new Date(`${start}T00:00:00`).toISOString(),
			end_date: new Date(`${start}T00:01:00`).toISOString(),
			repeat_after: 5 * 60,
		})
		const rangeEnd = new Date('2026-07-13T00:00:00')

		const out = expandOccurrences(task, new Date('2026-06-01T00:00:00'), rangeEnd)

		expect(rangeEnd.getTime() - out[out.length - 1].start.getTime()).toBeLessThanOrEqual(5 * 60 * 1000)
	})

	it('does not project ghosts for from-current-date repeats', () => {
		// The next occurrence depends on when the user completes the task, so any
		// projection would be fiction; only the real stored instance shows.
		const task = makeTask({
			start_date: new Date('2026-06-23T10:00:00').toISOString(),
			end_date: new Date('2026-06-23T11:00:00').toISOString(),
			repeat_mode: TASK_REPEAT_MODES.REPEAT_MODE_FROM_CURRENT_DATE,
			repeat_after: 86400, // 1 day
		})
		const out = expandOccurrences(task, new Date('2026-06-22T00:00:00'), new Date('2026-06-29T00:00:00'))
		expect(out).toHaveLength(1)
		expect(out[0].isGhost).toBe(false)
	})

	describe('calendar repeats', () => {
		// Monday 2026-06-22 to Monday 2026-06-29, in UTC so no time zone shifts a day.
		const week = [new Date('2026-06-22T00:00:00Z'), new Date('2026-06-29T00:00:00Z')] as const
		const utcDays = (out: ReturnType<typeof expandOccurrences>) => out.map(o => o.start.toISOString().slice(0, 10))

		function calendarTask(overrides: Partial<TaskResponse>): TaskResponse {
			return makeTask({
				start_date: '2026-06-22T09:00:00Z',
				end_date: '2026-06-22T10:00:00Z',
				repeat_interval: 1,
				repeat_time_zone: 'UTC',
				repeat_work_days: 0b0111110,
				...overrides,
			})
		}

		it('skips the weekend for a workday repeat', () => {
			const task = calendarTask({
				start_date: '2026-06-19T09:00:00Z',
				end_date: '2026-06-19T10:00:00Z',
				repeat_unit: 'weekday',
			})
			expect(utcDays(expandOccurrences(task, ...week))).toEqual(['2026-06-22', '2026-06-23', '2026-06-24', '2026-06-25', '2026-06-26'])
		})

		it('follows the work week of the task\'s creator', () => {
			// Sunday to Thursday.
			const task = calendarTask({repeat_unit: 'weekday', repeat_work_days: 0b0011111})
			expect(utcDays(expandOccurrences(task, ...week))).toEqual(['2026-06-22', '2026-06-23', '2026-06-24', '2026-06-25', '2026-06-28'])
		})

		it('lands on the chosen weekdays', () => {
			// Monday, Wednesday and Friday.
			const task = calendarTask({repeat_unit: 'weekday', repeat_weekdays: 0b0101010})
			expect(utcDays(expandOccurrences(task, ...week))).toEqual(['2026-06-22', '2026-06-24', '2026-06-26'])
		})

		it('keeps the day of the month every other month', () => {
			const task = calendarTask({
				start_date: '2026-01-31T09:00:00Z',
				end_date: '2026-01-31T10:00:00Z',
				repeat_unit: 'month',
				repeat_interval: 2,
			})
			const out = expandOccurrences(task, new Date('2026-02-01T00:00:00Z'), new Date('2026-08-01T00:00:00Z'))
			// Not every 60 days.
			expect(utcDays(out)).toEqual(['2026-03-31', '2026-05-31', '2026-07-31'])
		})

		it('repeats yearly on the same day, keeping Feb 29 when there is one', () => {
			const task = calendarTask({
				start_date: '2024-02-29T09:00:00Z',
				end_date: '2024-02-29T10:00:00Z',
				repeat_unit: 'year',
			})
			expect(utcDays(expandOccurrences(task, new Date('2025-02-01T00:00:00Z'), new Date('2025-03-01T00:00:00Z')))).toEqual(['2025-02-28'])
			expect(utcDays(expandOccurrences(task, new Date('2028-02-01T00:00:00Z'), new Date('2028-03-01T00:00:00Z')))).toEqual(['2028-02-29'])
		})

		it('keeps the time of day across a daylight saving change', () => {
			// Berlin moves its clocks forward on Sunday 2026-03-29.
			const task = calendarTask({
				start_date: '2026-03-27T08:00:00Z',
				end_date: '2026-03-27T09:00:00Z',
				repeat_unit: 'day',
				repeat_time_zone: 'Europe/Berlin',
			})
			const out = expandOccurrences(task, new Date('2026-03-28T00:00:00Z'), new Date('2026-03-31T00:00:00Z'))
			// 09:00 in Berlin each day: 08:00 UTC before the change, 07:00 after it.
			expect(out.map(o => o.start.toISOString())).toEqual([
				'2026-03-28T08:00:00.000Z',
				'2026-03-29T07:00:00.000Z',
				'2026-03-30T07:00:00.000Z',
			])
			out.forEach(o => expect(o.end.getTime() - o.start.getTime()).toBe(3_600_000))
		})

		it('follows the due date when the task has one', () => {
			// Worked on Friday morning, due Friday evening: the next one is due Monday.
			const task = calendarTask({
				start_date: '2026-06-19T09:00:00Z',
				end_date: '2026-06-19T10:00:00Z',
				due_date: '2026-06-19T17:00:00Z',
				repeat_unit: 'weekday',
			})
			const out = expandOccurrences(task, ...week)
			expect(out[0].start.toISOString()).toBe('2026-06-22T09:00:00.000Z')
			expect(out).toHaveLength(5)
		})

		it('does not project ghosts for a repeat from the completion date', () => {
			const task = calendarTask({repeat_unit: 'week', repeat_from_completion: true})
			const out = expandOccurrences(task, ...week)
			expect(out).toHaveLength(1)
			expect(out[0].isGhost).toBe(false)
		})

		it('covers only workdays with an all-day workday task', () => {
			// All-day tasks sit at local midnight; the repeat follows the local time zone too.
			const task = calendarTask({
				start_date: new Date(2026, 5, 19).toISOString(),
				end_date: new Date(2026, 5, 19).toISOString(),
				repeat_unit: 'weekday',
				repeat_time_zone: undefined,
			})
			const covered = allDayCoveredDays(task, new Date(2026, 5, 19), new Date(2026, 5, 29))
			expect([...covered]).toEqual([
				['2026-06-19', false],
				['2026-06-22', true],
				['2026-06-23', true],
				['2026-06-24', true],
				['2026-06-25', true],
				['2026-06-26', true],
			])
		})
	})
})
