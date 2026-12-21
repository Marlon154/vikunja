process.env.TZ = 'Europe/Berlin'

import {describe, it, expect} from 'vitest'
import dayjs from 'dayjs'

import {monthItemsByDay, timedBlocksByDay} from './dayLayout'
import {moveTaskToDay} from './moveToDay'
import {TASK_REPEAT_MODES} from '@/types/IRepeatMode'
import type {TaskResponse} from '@/client/queries/tasks'

function makeTask(overrides: Partial<TaskResponse>): TaskResponse {
	return {
		id: 1,
		done: false,
		repeat_after: 0,
		repeat_mode: TASK_REPEAT_MODES.REPEAT_MODE_DEFAULT,
		...overrides,
	} as TaskResponse
}

function daysFrom(start: string, count: number): Date[] {
	return Array.from({length: count}, (_, i) => dayjs(start).add(i, 'day').toDate())
}

// Europe/Berlin leaves summer time on Sunday Oct 25 2026, a 25 hour day.
describe('month layout across a DST change', () => {
	const days = daysFrom('2026-10-19', 28)

	it('runs in a timezone that changes its offset in the range', () => {
		expect(dayjs('2026-10-19').utcOffset()).toBe(120)
		expect(dayjs('2026-10-26').utcOffset()).toBe(60)
	})

	// The backend repeats by a fixed number of seconds, so the wall time of a
	// weekly task shifts by an hour — but it stays on its weekday.
	it('keeps a weekly timed task on its weekday', () => {
		const task = makeTask({
			start_date: new Date('2026-10-19T09:00:00').toISOString(),
			end_date: new Date('2026-10-19T10:00:00').toISOString(),
			repeat_after: 7 * 24 * 60 * 60,
		})

		const month = monthItemsByDay([task], days)
		const mondays = ['2026-10-19', '2026-10-26', '2026-11-02', '2026-11-09']

		expect([...month].filter(([, items]) => items.length > 0).map(([key]) => key)).toEqual(mondays)
		// The month grid agrees with the week grid's blocks.
		const week = timedBlocksByDay([task], days)
		expect([...week].filter(([, blocks]) => blocks.length > 0).map(([key]) => key)).toEqual(mondays)
	})

	it('keeps the wall time of a task moved across the change', () => {
		const task = makeTask({
			start_date: new Date('2026-10-23T14:00:00').toISOString(),
			end_date: new Date('2026-10-23T15:00:00').toISOString(),
		})

		const moved = moveTaskToDay(task, new Date('2026-10-27T00:00:00'))

		expect(dayjs(moved?.start_date).format('YYYY-MM-DD HH:mm')).toBe('2026-10-27 14:00')
		expect(dayjs(moved?.end_date).format('YYYY-MM-DD HH:mm')).toBe('2026-10-27 15:00')
	})
})
