process.env.TZ = 'Europe/Berlin'

import {describe, it, expect} from 'vitest'
import dayjs from 'dayjs'

import {atMinutesOfDay, daysBetween, minutesOfDay, monthGridDays, moveTaskByDays} from './plannerDates'
import {dayKey, timedBlocksByDay} from './dayLayout'
import type {TaskResponse} from '@/client/queries/tasks'

function makeTask(overrides: Partial<TaskResponse>): TaskResponse {
	return {
		id: 1,
		done: false,
		...overrides,
	} as TaskResponse
}

// Clocks go forward on 2026-03-29 and back on 2026-10-25 in Europe/Berlin.
const springForward = new Date('2026-03-29T00:00:00')
const fallBack = new Date('2026-10-25T00:00:00')

describe('minutesOfDay / atMinutesOfDay', () => {
	it('runs in a time zone with daylight saving', () => {
		expect(new Date('2026-03-28T12:00:00').getTimezoneOffset()).toBe(-60)
		expect(new Date('2026-03-29T12:00:00').getTimezoneOffset()).toBe(-120)
	})

	it.each([springForward, fallBack, new Date('2026-07-02T00:00:00')])('puts 10:00 at minute 600 on %s', day => {
		const ten = atMinutesOfDay(day, 600)
		expect(ten.format('YYYY-MM-DD HH:mm')).toBe(`${dayKey(day)} 10:00`)
		expect(minutesOfDay(ten)).toBe(600)
	})

	it('reads 24 hours as midnight of the next day', () => {
		expect(atMinutesOfDay(springForward, 24 * 60).format('YYYY-MM-DD HH:mm')).toBe('2026-03-30 00:00')
	})
})

describe('timedBlocksByDay', () => {
	it.each([springForward, fallBack])('draws a 10:00 to 11:30 task at its clock time on %s', day => {
		const task = makeTask({
			start_date: atMinutesOfDay(day, 600).toISOString(),
			end_date: atMinutesOfDay(day, 690).toISOString(),
		})
		const [block] = timedBlocksByDay([task], [day]).get(dayKey(day)) ?? []
		expect(block.topMinutes).toBe(600)
		expect(block.durationMinutes).toBe(90)
	})

	it('fills the whole column for the middle day of a task spanning the clock change', () => {
		const task = makeTask({
			start_date: new Date('2026-03-28T08:00:00').toISOString(),
			end_date: new Date('2026-03-30T08:00:00').toISOString(),
		})
		const [block] = timedBlocksByDay([task], [springForward]).get(dayKey(springForward)) ?? []
		expect(block.topMinutes).toBe(0)
		expect(block.durationMinutes).toBe(24 * 60)
	})
})

describe('daysBetween', () => {
	it('counts calendar days across a clock change', () => {
		expect(daysBetween(new Date('2026-03-28T23:00:00'), new Date('2026-03-30T01:00:00'))).toBe(2)
		expect(daysBetween(new Date('2026-10-26T01:00:00'), new Date('2026-10-24T23:00:00'))).toBe(-2)
	})
})

describe('monthGridDays', () => {
	function keys(month: string, weekStart: number): string[] {
		return monthGridDays(new Date(`${month}-15T12:00:00`), weekStart).map(day => dayKey(day))
	}

	it('includes the last day of the month when it falls on the first day of a week', () => {
		const days = keys('2026-08', 1)
		expect(days[0]).toBe('2026-07-27')
		expect(days).toContain('2026-08-31')
		expect(days).toHaveLength(42)
	})

	it('renders four rows for a month that fills four whole weeks', () => {
		const days = keys('2026-02', 0)
		expect(days[0]).toBe('2026-02-01')
		expect(days[days.length - 1]).toBe('2026-02-28')
		expect(days).toHaveLength(28)
	})

	it('holds every day of every month, in whole weeks, for each first day of the week', () => {
		for (let weekStart = 0; weekStart < 7; weekStart++) {
			for (let month = dayjs('2026-01-01'); month.year() < 2028; month = month.add(1, 'month')) {
				const days = monthGridDays(month, weekStart).map(day => dayKey(day))
				expect(days.length % 7).toBe(0)
				expect(dayjs(days[0]).day()).toBe(weekStart)
				expect(days).toContain(dayKey(month.startOf('month')))
				expect(days).toContain(dayKey(month.endOf('month')))
				// No row without a day of the month.
				expect(dayjs(days[6]).isBefore(month.startOf('month'), 'day')).toBe(false)
				expect(dayjs(days[days.length - 7]).isAfter(month.endOf('month'), 'day')).toBe(false)
			}
		}
	})
})

describe('moveTaskByDays', () => {
	it('keeps the time of day and the length of a timed task', () => {
		const moved = moveTaskByDays(makeTask({
			start_date: new Date('2026-07-05T10:00:00').toISOString(),
			end_date: new Date('2026-07-05T11:00:00').toISOString(),
		}), 1)
		expect(moved).toEqual({
			start_date: new Date('2026-07-06T10:00:00'),
			end_date: new Date('2026-07-06T11:00:00'),
		})
	})

	it('keeps the span of a task covering several days', () => {
		const moved = moveTaskByDays(makeTask({
			start_date: new Date('2026-07-06T00:00:00').toISOString(),
			end_date: new Date('2026-07-08T00:00:00').toISOString(),
		}), -3)
		expect(moved).toEqual({
			start_date: new Date('2026-07-03T00:00:00'),
			end_date: new Date('2026-07-05T00:00:00'),
		})
	})

	it('keeps the clock time when the move crosses a clock change', () => {
		const moved = moveTaskByDays(makeTask({
			start_date: new Date('2026-03-28T10:00:00').toISOString(),
			end_date: new Date('2026-03-28T11:00:00').toISOString(),
		}), 1)
		expect(moved).toEqual({
			start_date: new Date('2026-03-29T10:00:00'),
			end_date: new Date('2026-03-29T11:00:00'),
		})
	})

	it('moves the due date of a task that only has a due date, keeping its time', () => {
		const moved = moveTaskByDays(makeTask({due_date: new Date('2026-07-05T17:30:00').toISOString()}), 2)
		expect(moved).toEqual({due_date: new Date('2026-07-07T17:30:00')})
	})

	it('leaves the due date of a scheduled task alone', () => {
		const moved = moveTaskByDays(makeTask({
			start_date: new Date('2026-07-05T10:00:00').toISOString(),
			end_date: new Date('2026-07-05T11:00:00').toISOString(),
			due_date: new Date('2026-07-20T17:00:00').toISOString(),
		}), 1)
		expect(moved.due_date).toBeUndefined()
	})

	it('moves only the date a start-only task has', () => {
		const moved = moveTaskByDays(makeTask({start_date: new Date('2026-07-05T10:00:00').toISOString()}), 1)
		expect(moved).toEqual({start_date: new Date('2026-07-06T10:00:00')})
	})
})
