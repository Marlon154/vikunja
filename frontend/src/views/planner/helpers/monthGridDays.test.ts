import {describe, it, expect} from 'vitest'
import dayjs from 'dayjs'

import {monthGridDays, startOfWeek} from './monthGridDays'

function keys(days: Date[]): string[] {
	return days.map(day => dayjs(day).format('YYYY-MM-DD'))
}

describe('startOfWeek', () => {
	it('snaps back to the configured first weekday', () => {
		// Wed Nov 11 2026
		const date = new Date('2026-11-11T15:30:00')

		expect(startOfWeek(date, 1).format('YYYY-MM-DD HH:mm')).toBe('2026-11-09 00:00')
		expect(startOfWeek(date, 0).format('YYYY-MM-DD HH:mm')).toBe('2026-11-08 00:00')
	})

	it('keeps a date that already is the first weekday', () => {
		expect(startOfWeek(new Date('2026-11-09T08:00:00'), 1).format('YYYY-MM-DD')).toBe('2026-11-09')
	})
})

describe('monthGridDays', () => {
	it('runs from the week holding the 1st to the week holding the last day', () => {
		// December 2026 starts on a Tuesday and ends on a Thursday.
		const days = keys(monthGridDays(new Date('2026-12-15T12:00:00'), 1))

		expect(days).toHaveLength(35)
		expect(days[0]).toBe('2026-11-30')
		expect(days[days.length - 1]).toBe('2027-01-03')
	})

	// The last day opens a row of its own here, which an exclusive day count drops.
	it('includes a last day that falls on the first weekday', () => {
		// Nov 30 2026 is a Monday.
		const monday = keys(monthGridDays(new Date('2026-11-15T12:00:00'), 1))
		expect(monday).toContain('2026-11-30')
		expect(monday).toHaveLength(42)
		expect(monday[monday.length - 1]).toBe('2026-12-06')

		// May 31 2026 is a Sunday.
		const sunday = keys(monthGridDays(new Date('2026-05-15T12:00:00'), 0))
		expect(sunday).toContain('2026-05-31')
		expect(sunday).toHaveLength(42)
	})

	it('needs only four rows for a February that fills whole weeks', () => {
		// February 2026 runs Sunday the 1st to Saturday the 28th.
		const days = keys(monthGridDays(new Date('2026-02-10T12:00:00'), 0))

		expect(days).toHaveLength(28)
		expect(days[0]).toBe('2026-02-01')
		expect(days[days.length - 1]).toBe('2026-02-28')
	})

	it('shows every day of every month, whatever the first weekday', () => {
		for (let weekStart = 0; weekStart < 7; weekStart++) {
			for (let month = 0; month < 24; month++) {
				const monthStart = dayjs(new Date(2026, month, 1))
				const days = keys(monthGridDays(monthStart.toDate(), weekStart))

				expect(days.length % 7).toBe(0)
				expect(days).toContain(monthStart.format('YYYY-MM-DD'))
				expect(days).toContain(monthStart.endOf('month').format('YYYY-MM-DD'))
				// No row made up entirely of the neighbouring months.
				expect(dayjs(days[6]).isBefore(monthStart, 'day')).toBe(false)
				expect(dayjs(days[days.length - 7]).isAfter(monthStart.endOf('month'), 'day')).toBe(false)
			}
		}
	})
})
