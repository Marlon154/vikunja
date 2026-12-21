import {describe, it, expect} from 'vitest'
import dayjs from 'dayjs'

import {moveTaskToDay} from './moveToDay'
import type {TaskResponse} from '@/client/queries/tasks'

// The api sends this year instead of `null` for "no date set".
const NO_DATE = '0001-01-01T00:00:00Z'

function makeTask(overrides: Partial<TaskResponse>): TaskResponse {
	return {
		id: 1,
		start_date: NO_DATE,
		end_date: NO_DATE,
		due_date: NO_DATE,
		...overrides,
	} as TaskResponse
}

function iso(local: string): string {
	return new Date(local).toISOString()
}

function fmt(date: Date | undefined): string | undefined {
	return date && dayjs(date).format('YYYY-MM-DD HH:mm')
}

describe('moveTaskToDay', () => {
	it('keeps the time of day and the length of a timed task', () => {
		const task = makeTask({start_date: iso('2026-11-09T14:00:00'), end_date: iso('2026-11-09T15:30:00')})

		const moved = moveTaskToDay(task, new Date('2026-11-12T00:00:00'))

		expect(fmt(moved?.start_date)).toBe('2026-11-12 14:00')
		expect(fmt(moved?.end_date)).toBe('2026-11-12 15:30')
		expect(moved).not.toHaveProperty('due_date')
	})

	it('moves backwards as well', () => {
		const task = makeTask({start_date: iso('2026-11-09T14:00:00'), end_date: iso('2026-11-09T15:00:00')})

		expect(fmt(moveTaskToDay(task, new Date('2026-11-02T00:00:00'))?.start_date)).toBe('2026-11-02 14:00')
	})

	it('keeps the span of a multi-day task', () => {
		const task = makeTask({start_date: iso('2026-11-09T09:00:00'), end_date: iso('2026-11-11T17:00:00')})

		const moved = moveTaskToDay(task, new Date('2026-11-16T00:00:00'))

		expect(fmt(moved?.start_date)).toBe('2026-11-16 09:00')
		expect(fmt(moved?.end_date)).toBe('2026-11-18 17:00')
	})

	// Grabbing the middle chip of a three-day task and dropping it one cell to
	// the right moves the task one day, not to wherever its start would land.
	it('measures the move from the day the drag started on', () => {
		const task = makeTask({start_date: iso('2026-11-09T09:00:00'), end_date: iso('2026-11-11T17:00:00')})

		const moved = moveTaskToDay(task, new Date('2026-11-11T00:00:00'), new Date('2026-11-10T00:00:00'))

		expect(fmt(moved?.start_date)).toBe('2026-11-10 09:00')
		expect(fmt(moved?.end_date)).toBe('2026-11-12 17:00')
	})

	it('moves an all-day task to midnight of the new day', () => {
		const task = makeTask({start_date: iso('2026-11-09T00:00:00'), end_date: iso('2026-11-09T00:00:00')})

		const moved = moveTaskToDay(task, new Date('2026-11-13T00:00:00'))

		expect(fmt(moved?.start_date)).toBe('2026-11-13 00:00')
		expect(fmt(moved?.end_date)).toBe('2026-11-13 00:00')
	})

	it('moves the due date of a due-only task, keeping its time', () => {
		const task = makeTask({due_date: iso('2026-11-09T17:00:00')})

		const moved = moveTaskToDay(task, new Date('2026-11-10T00:00:00'))

		expect(moved).toEqual({due_date: new Date('2026-11-10T17:00:00')})
	})

	it('moves only the date a start-only or end-only task has', () => {
		const startOnly = makeTask({start_date: iso('2026-11-09T08:00:00')})
		const endOnly = makeTask({end_date: iso('2026-11-09T18:00:00')})
		const target = new Date('2026-11-10T00:00:00')

		expect(moveTaskToDay(startOnly, target)).toEqual({start_date: new Date('2026-11-10T08:00:00')})
		expect(moveTaskToDay(endOnly, target)).toEqual({end_date: new Date('2026-11-10T18:00:00')})
	})

	it('leaves the due date of a scheduled task alone', () => {
		const task = makeTask({
			start_date: iso('2026-11-09T14:00:00'),
			end_date: iso('2026-11-09T15:00:00'),
			due_date: iso('2026-11-20T12:00:00'),
		})

		expect(moveTaskToDay(task, new Date('2026-11-12T00:00:00'))).not.toHaveProperty('due_date')
	})

	it('ignores the time of day of the target', () => {
		const task = makeTask({start_date: iso('2026-11-09T14:00:00'), end_date: iso('2026-11-09T15:00:00')})

		expect(fmt(moveTaskToDay(task, new Date('2026-11-12T23:59:00'))?.start_date)).toBe('2026-11-12 14:00')
	})

	it('has nothing to do for a drop on the day the task is already on', () => {
		const task = makeTask({start_date: iso('2026-11-09T14:00:00'), end_date: iso('2026-11-09T15:00:00')})

		expect(moveTaskToDay(task, new Date('2026-11-09T00:00:00'))).toBeNull()
	})

	it('has nothing to move for a task without dates', () => {
		expect(moveTaskToDay(makeTask({}), new Date('2026-11-09T00:00:00'))).toBeNull()
		expect(moveTaskToDay(makeTask({}), new Date('2026-11-09T00:00:00'), new Date('2026-11-08T00:00:00'))).toBeNull()
	})
})
