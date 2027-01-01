import {describe, expect, it} from 'vitest'

import {endFromDuration, formatDuration, parseDuration, plannedBlockSeconds} from './taskDuration'

describe('parseDuration', () => {
	it.each([
		['2h', 7200],
		['2 h', 7200],
		['2 hours', 7200],
		['1 hour', 3600],
		['3hrs', 10800],
		['1.5h', 5400],
		['1,5 h', 5400],
		['90m', 5400],
		['90 min', 5400],
		['45 minutes', 2700],
		['1h30', 5400],
		['1h30m', 5400],
		['1h 30m', 5400],
		['1 hour 30 minutes', 5400],
		['1 hour and 30 minutes', 5400],
		['1:30', 5400],
		['0:45', 2700],
		['30', 1800],
		['  2H  ', 7200],
		['0', 0],
	])('reads %s', (text, seconds) => {
		expect(parseDuration(text)).toBe(seconds)
	})

	it.each(['', 'soon', '2 days', '1:75', '2h 30', '5 m', '-1h'])('does not read "%s"', text => {
		expect(parseDuration(text)).toBeNull()
	})

	it('wants a unit when asked to', () => {
		expect(parseDuration('30', {needsUnit: true})).toBeNull()
		expect(parseDuration('1:30', {needsUnit: true})).toBeNull()
		expect(parseDuration('30m', {needsUnit: true})).toBe(1800)
	})
})

describe('formatDuration', () => {
	it.each([
		[0, ''],
		[null, ''],
		[1800, '30m'],
		[3600, '1h'],
		[5400, '1h 30m'],
		[180000, '50h'],
	])('formats %s', (seconds, text) => {
		expect(formatDuration(seconds)).toBe(text)
	})

	it('reads back what it wrote', () => {
		for (const seconds of [900, 2700, 3600, 5400, 9000]) {
			expect(parseDuration(formatDuration(seconds))).toBe(seconds)
		}
	})
})

describe('plannedBlockSeconds', () => {
	it('is the length of a timed block', () => {
		expect(plannedBlockSeconds({
			start_date: new Date(2026, 11, 10, 10, 0),
			end_date: new Date(2026, 11, 10, 12, 30),
		})).toBe(9000)
	})

	it('is null for an all-day task, also over several days', () => {
		expect(plannedBlockSeconds({
			start_date: new Date(2026, 11, 10),
			end_date: new Date(2026, 11, 10),
		})).toBeNull()
		expect(plannedBlockSeconds({
			start_date: new Date(2026, 11, 10),
			end_date: new Date(2026, 11, 12),
		})).toBeNull()
	})

	it('is null without both dates or with an end before the start', () => {
		expect(plannedBlockSeconds({start_date: new Date(2026, 11, 10, 10, 0)})).toBeNull()
		expect(plannedBlockSeconds({end_date: new Date(2026, 11, 10, 10, 0), start_date: ''})).toBeNull()
		expect(plannedBlockSeconds({
			start_date: new Date(2026, 11, 10, 12, 0),
			end_date: new Date(2026, 11, 10, 10, 0),
		})).toBeNull()
	})
})

describe('endFromDuration', () => {
	const duration = 90 * 60

	it('ends a start time after the duration', () => {
		expect(endFromDuration({start_date: new Date(2026, 11, 10, 10, 0), duration})).toEqual(new Date(2026, 11, 10, 11, 30))
	})

	it('moves the end of an existing slot', () => {
		expect(endFromDuration({
			start_date: new Date(2026, 11, 10, 10, 0),
			end_date: new Date(2026, 11, 10, 18, 0),
			duration,
		})).toEqual(new Date(2026, 11, 10, 11, 30))
	})

	it('gives no end without a duration, a start or a time of day', () => {
		expect(endFromDuration({start_date: new Date(2026, 11, 10, 10, 0), duration: 0})).toBeNull()
		expect(endFromDuration({duration})).toBeNull()
		expect(endFromDuration({start_date: new Date(2026, 11, 10), duration})).toBeNull()
		expect(endFromDuration({
			start_date: new Date(2026, 11, 10),
			end_date: new Date(2026, 11, 12),
			duration,
		})).toBeNull()
	})
})
