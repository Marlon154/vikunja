process.env.TZ = 'America/Santiago'

import {describe, expect, it} from 'vitest'

import {daysBetween, moveTaskTo} from './taskDates'
import {moveEndWithStart} from './time/moveEndWithStart'

// Clocks go forward at midnight, so 2026-09-06 begins at 01:00 and has 23 hours.
const shortDay = (hour: number) => new Date(2026, 8, 6, hour)
const nextDay = (hour: number) => new Date(2026, 8, 7, hour)

describe('where the clocks change at midnight', () => {
	it('runs in such a time zone', () => {
		const midnight = shortDay(0)
		expect(midnight.getHours()).toBe(1)
	})

	it('counts the short day as a day', () => {
		expect(daysBetween(shortDay(17), nextDay(9))).toBe(1)
		expect(daysBetween(nextDay(9), shortDay(17))).toBe(-1)
		expect(daysBetween(shortDay(1), shortDay(23))).toBe(0)
	})

	it('moves the plan along with the deadline', () => {
		expect(moveTaskTo({start_date: shortDay(10), end_date: shortDay(11), due_date: shortDay(17)}, nextDay(17))).toEqual({
			start_date: nextDay(10).toISOString(),
			end_date: nextDay(11).toISOString(),
			due_date: nextDay(17).toISOString(),
		})
	})

	it('moves the end along with the start', () => {
		expect(moveEndWithStart(shortDay(11), shortDay(10), nextDay(10))).toEqual(nextDay(11))
	})
})
