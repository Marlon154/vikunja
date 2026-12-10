process.env.TZ = 'Europe/Berlin'

import {describe, it, expect} from 'vitest'

import {moveEndWithStart} from './moveEndWithStart'

describe('moveEndWithStart', () => {
	it('runs in a time zone with daylight saving', () => {
		expect(new Date('2026-03-28T12:00:00').getTimezoneOffset()).toBe(-60)
		expect(new Date('2026-03-29T12:00:00').getTimezoneOffset()).toBe(-120)
	})

	it('keeps the duration when the start moves by days and hours', () => {
		expect(moveEndWithStart(
			new Date('2026-07-01T12:00:00'),
			new Date('2026-07-01T10:00:00'),
			new Date('2026-07-03T09:30:00'),
		)).toEqual(new Date('2026-07-03T11:30:00'))
	})

	it('keeps the end at its time of day when the move crosses a clock change', () => {
		// Clocks go forward on 2026-03-29.
		expect(moveEndWithStart(
			new Date('2026-03-28T17:00:00'),
			new Date('2026-03-27T09:00:00'),
			new Date('2026-03-28T09:00:00'),
		)).toEqual(new Date('2026-03-29T17:00:00'))
	})

	it('moves the end back when the start moves back', () => {
		expect(moveEndWithStart(
			new Date('2026-07-05T17:00:00'),
			new Date('2026-07-03T09:00:00'),
			new Date('2026-07-01T08:00:00'),
		)).toEqual(new Date('2026-07-03T16:00:00'))
	})

	it('does not move the end by the seconds the picker drops from the start', () => {
		expect(moveEndWithStart(
			new Date('2026-07-01T17:00:00'),
			new Date('2026-07-01T09:00:42'),
			new Date('2026-07-02T09:00:00'),
		)).toEqual(new Date('2026-07-02T17:00:00'))
	})
})
