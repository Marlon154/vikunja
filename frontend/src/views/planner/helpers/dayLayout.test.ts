import {describe, it, expect} from 'vitest'
import dayjs from 'dayjs'

import {allDayItemsByDay, monthItemsByDay, timedBlocksByDay, type AllDayItem} from './dayLayout'
import {TASK_REPEAT_MODES} from '@/types/IRepeatMode'
import type {TaskResponse} from '@/client/queries/tasks'

// The api sends this year instead of `null` for "no date set".
const NO_DATE = '0001-01-01T00:00:00Z'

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

// The day keys a task landed on, in grid order.
function daysWithTask(items: Map<string, AllDayItem[]>, taskId: number): string[] {
	return [...items.entries()]
		.filter(([, dayItems]) => dayItems.some(item => item.task.id === taskId))
		.map(([key]) => key)
}

function itemsOn(items: Map<string, AllDayItem[]>, key: string): AllDayItem[] {
	return items.get(key) ?? []
}

describe('monthItemsByDay', () => {
	// A month grid runs over whole weeks, so it always carries days from the
	// neighbouring months. Oct 26 - Nov 8 2026 straddles the November boundary.
	const days = daysFrom('2026-10-26', 14)

	it('seeds every visible day, including the ones with nothing on them', () => {
		const items = monthItemsByDay([], days)
		const keys = [...items.keys()]

		expect(items.size).toBe(14)
		expect(keys[0]).toBe('2026-10-26')
		expect(keys[keys.length - 1]).toBe('2026-11-08')
		expect([...items.values()].every(dayItems => dayItems.length === 0)).toBe(true)
	})

	it('returns an empty map when there are no days to lay out', () => {
		const task = makeTask({due_date: new Date('2026-11-05T12:00:00').toISOString()})

		expect(monthItemsByDay([task], []).size).toBe(0)
	})

	it('spreads a timed task across every day it covers, over a month boundary', () => {
		const task = makeTask({
			start_date: new Date('2026-10-31T14:00:00').toISOString(),
			end_date: new Date('2026-11-02T09:00:00').toISOString(),
		})

		const items = monthItemsByDay([task], days)

		expect(daysWithTask(items, 1)).toEqual(['2026-10-31', '2026-11-01', '2026-11-02'])
		expect(itemsOn(items, '2026-11-01')[0].isGhost).toBe(false)
	})

	// The month grid has no time axis, so it spreads timed tasks that the week
	// grid leaves to the columns. This is the whole difference between the two.
	it('spreads a timed task the all-day row drops', () => {
		const task = makeTask({
			start_date: new Date('2026-10-31T14:00:00').toISOString(),
			end_date: new Date('2026-11-02T09:00:00').toISOString(),
		})

		expect(daysWithTask(monthItemsByDay([task], days), 1)).toHaveLength(3)
		expect(daysWithTask(allDayItemsByDay([task], days), 1)).toHaveLength(0)
	})

	// The end of a timed task is exclusive, as in the week grid: 22:00 to 00:00 is over when the
	// next day begins.
	it.each([
		['one evening', '2026-11-03T22:00:00', ['2026-11-03']],
		['several days', '2026-11-02T18:00:00', ['2026-11-02', '2026-11-03']],
	])('keeps a timed task over %s that ends at midnight off the following day', (_, start, expected) => {
		const task = makeTask({
			start_date: new Date(start).toISOString(),
			end_date: new Date('2026-11-04T00:00:00').toISOString(),
		})

		expect(daysWithTask(monthItemsByDay([task], days), 1)).toEqual(expected)
	})

	it('keeps the repeats of a task that ends at midnight off the following day', () => {
		const task = makeTask({
			start_date: new Date('2026-10-27T22:00:00').toISOString(),
			end_date: new Date('2026-10-28T00:00:00').toISOString(),
			repeat_after: 7 * 24 * 60 * 60,
		})

		expect(daysWithTask(monthItemsByDay([task], days), 1)).toEqual(['2026-10-27', '2026-11-03'])
	})

	it('shows an all-day task on its first and its last day', () => {
		const task = makeTask({
			start_date: new Date('2026-11-03T00:00:00').toISOString(),
			end_date: new Date('2026-11-04T00:00:00').toISOString(),
		})

		expect(daysWithTask(monthItemsByDay([task], days), 1)).toEqual(['2026-11-03', '2026-11-04'])
	})

	it('shows a day planned in the Gantt chart, until 23:59, in the all-day row and not as a block', () => {
		const days = [new Date(2026, 6, 6), new Date(2026, 6, 7)]
		const task = makeTask({
			start_date: new Date(2026, 6, 6).toISOString(),
			end_date: new Date(2026, 6, 6, 23, 59, 59).toISOString(),
		})
		expect([...allDayItemsByDay([task], days).values()].map(items => items.length)).toEqual([1, 0])
		expect([...timedBlocksByDay([task], days).values()].flat()).toEqual([])
	})

	it('shows a zero-length timed task on its day', () => {
		const task = makeTask({
			start_date: new Date('2026-11-03T10:00:00').toISOString(),
			end_date: new Date('2026-11-03T10:00:00').toISOString(),
		})

		expect(daysWithTask(monthItemsByDay([task], days), 1)).toEqual(['2026-11-03'])
	})

	it('clips a span that starts before the visible range', () => {
		const task = makeTask({
			start_date: new Date('2026-10-20T09:00:00').toISOString(),
			end_date: new Date('2026-10-28T17:00:00').toISOString(),
		})

		expect(daysWithTask(monthItemsByDay([task], days), 1))
			.toEqual(['2026-10-26', '2026-10-27', '2026-10-28'])
	})

	it('drops a task that falls entirely outside the visible range', () => {
		const task = makeTask({
			start_date: new Date('2026-09-01T10:00:00').toISOString(),
			end_date: new Date('2026-09-01T11:00:00').toISOString(),
		})

		expect(daysWithTask(monthItemsByDay([task], days), 1)).toEqual([])
	})

	it('anchors a due-only task to its due date', () => {
		const task = makeTask({due_date: new Date('2026-11-05T12:00:00').toISOString()})

		expect(daysWithTask(monthItemsByDay([task], days), 1)).toEqual(['2026-11-05'])
	})

	it('anchors a start-only task to its start date', () => {
		const task = makeTask({start_date: new Date('2026-11-03T08:00:00').toISOString()})

		expect(daysWithTask(monthItemsByDay([task], days), 1)).toEqual(['2026-11-03'])
	})

	it('anchors an end-only task to its end date', () => {
		const task = makeTask({end_date: new Date('2026-11-04T17:00:00').toISOString()})

		expect(daysWithTask(monthItemsByDay([task], days), 1)).toEqual(['2026-11-04'])
	})

	it('ignores a task with no dates at all', () => {
		expect(daysWithTask(monthItemsByDay([makeTask({})], days), 1)).toEqual([])
	})

	it('treats the api zero date as no date rather than a span', () => {
		const task = makeTask({
			start_date: NO_DATE,
			end_date: NO_DATE,
			due_date: new Date('2026-11-06T09:00:00').toISOString(),
		})

		expect(daysWithTask(monthItemsByDay([task], days), 1)).toEqual(['2026-11-06'])
	})

	it('keeps every task that lands on the same day', () => {
		const tasks = [
			makeTask({id: 1, due_date: new Date('2026-11-05T09:00:00').toISOString()}),
			makeTask({id: 2, due_date: new Date('2026-11-05T15:00:00').toISOString()}),
		]

		expect(itemsOn(monthItemsByDay(tasks, days), '2026-11-05')).toHaveLength(2)
	})

	it('marks projected occurrences of a recurring task as ghosts', () => {
		const task = makeTask({
			start_date: new Date('2026-10-27T09:00:00').toISOString(),
			end_date: new Date('2026-10-27T10:00:00').toISOString(),
			repeat_after: 604800, // 1 week
		})

		const items = monthItemsByDay([task], days)

		expect(daysWithTask(items, 1)).toEqual(['2026-10-27', '2026-11-03'])
		expect(itemsOn(items, '2026-10-27')[0].isGhost).toBe(false)
		expect(itemsOn(items, '2026-11-03')[0].isGhost).toBe(true)
	})

	describe('repeating tasks with a single date', () => {
		// The local time zone, which the day keys are in too.
		const local = {repeat_interval: 1, repeat_work_days: 0b0111110}

		it('repeats a due-only task onto the days it falls due', () => {
			const task = makeTask({...local, due_date: new Date('2026-10-27T17:00:00').toISOString(), repeat_unit: 'week'})

			const items = monthItemsByDay([task], days)

			expect(daysWithTask(items, 1)).toEqual(['2026-10-27', '2026-11-03'])
			expect(itemsOn(items, '2026-10-27')[0].isGhost).toBe(false)
			expect(itemsOn(items, '2026-11-03')[0].isGhost).toBe(true)
		})

		it('keeps a due-only workday task off the weekend', () => {
			// Friday.
			const task = makeTask({...local, due_date: new Date('2026-10-30T17:00:00').toISOString(), repeat_unit: 'weekday'})

			expect(daysWithTask(monthItemsByDay([task], days), 1)).toEqual([
				'2026-10-30', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06',
			])
		})

		it('projects a due date from before the grid into it', () => {
			const task = makeTask({...local, due_date: new Date('2026-09-05T09:00:00').toISOString(), repeat_unit: 'month'})

			const items = monthItemsByDay([task], days)

			expect(daysWithTask(items, 1)).toEqual(['2026-11-05'])
			expect(itemsOn(items, '2026-11-05')[0].isGhost).toBe(true)
		})

		it('repeats a start-only task by its due date', () => {
			// Starts Monday, due Wednesday: next week's start is Monday again.
			const task = makeTask({
				...local,
				start_date: new Date('2026-10-26T08:00:00').toISOString(),
				due_date: new Date('2026-10-28T17:00:00').toISOString(),
				repeat_unit: 'week',
			})

			expect(daysWithTask(monthItemsByDay([task], days), 1)).toEqual(['2026-10-26', '2026-11-02'])
		})

		it('shows no ghosts for a repeat from the completion date', () => {
			const task = makeTask({...local, due_date: new Date('2026-10-27T17:00:00').toISOString(), repeat_unit: 'day', repeat_from_completion: true})

			expect(daysWithTask(monthItemsByDay([task], days), 1)).toEqual(['2026-10-27'])
		})
	})
})

describe('timedBlocksByDay', () => {
	const days = daysFrom('2026-11-02', 1)
	const block = (id: number, start: string, end: string) => makeTask({
		id,
		start_date: new Date(`2026-11-02T${start}:00`).toISOString(),
		end_date: new Date(`2026-11-02T${end}:00`).toISOString(),
	})
	const columns = (minRendered?: number) => (timedBlocksByDay([
		block(1, '10:00', '10:15'),
		block(2, '10:15', '10:30'),
	], days, minRendered).get('2026-11-02') ?? []).map(({col, cols}) => [col, cols])

	it('puts short blocks side by side when one would be drawn over the next', () => {
		// With half-hour slots a quarter-hour block is drawn half an hour tall.
		expect(columns(30)).toEqual([[0, 2], [1, 2]])
	})

	it('keeps blocks that do not touch on screen at full width', () => {
		expect(columns(15)).toEqual([[0, 1], [0, 1]])
	})
})
