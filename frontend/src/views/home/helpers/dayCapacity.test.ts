import {describe, it, expect} from 'vitest'

import {clipSpans, coveredMs, dayLoad, freeSpans, mergeSpans, suggestGapFill} from './dayCapacity'

const MIN = 60_000

function span(startMinute: number, endMinute: number) {
	return {start: startMinute * MIN, end: endMinute * MIN}
}

describe('mergeSpans', () => {
	it('joins overlapping and touching spans and drops empty ones', () => {
		expect(mergeSpans([span(60, 90), span(0, 30), span(30, 45), span(80, 120), span(200, 200)]))
			.toEqual([span(0, 45), span(60, 120)])
	})
})

describe('coveredMs', () => {
	it('counts overlapping time once', () => {
		expect(coveredMs([span(0, 60), span(30, 90)])).toBe(90 * MIN)
	})
})

describe('clipSpans', () => {
	it('cuts spans to the window and drops the ones outside it', () => {
		expect(clipSpans([span(0, 60), span(100, 200), span(300, 400)], 30 * MIN, 150 * MIN))
			.toEqual([span(30, 60), span(100, 150)])
	})
})

describe('dayLoad', () => {
	const hours = span(0, 480)

	it('compares what is planned with the working hours', () => {
		expect(dayLoad([span(0, 60), span(30, 75)], hours)).toEqual({
			workdaySeconds: 480 * 60,
			plannedSeconds: 75 * 60,
			freeSeconds: 405 * 60,
			overSeconds: 0,
			level: 'light',
		})
	})

	it('keeps the working hours free when something is planned outside of them', () => {
		const load = dayLoad([span(500, 620)], hours)
		expect(load.plannedSeconds).toBe(120 * 60)
		expect(load.freeSeconds).toBe(480 * 60)
	})

	it.each([
		[[], 'empty'],
		[[span(0, 240)], 'light'],
		[[span(0, 241)], 'busy'],
		[[span(0, 431)], 'busy'],
		[[span(0, 432)], 'full'],
		[[span(0, 480)], 'full'],
		[[span(0, 481)], 'over'],
	])('calls a day with %j %s', (planned, level) => {
		expect(dayLoad(planned, hours).level).toBe(level)
	})

	it('is over without working hours', () => {
		expect(dayLoad([span(0, 30)], span(0, 0)).level).toBe('over')
	})
})

describe('freeSpans', () => {
	it('returns the gaps between busy spans inside the window', () => {
		expect(freeSpans([span(60, 120), span(100, 180), span(300, 360)], 0, 400 * MIN))
			.toEqual([span(0, 60), span(180, 300), span(360, 400)])
	})

	it('returns the whole window when nothing is busy', () => {
		expect(freeSpans([], 0, 60 * MIN)).toEqual([span(0, 60)])
	})
})

describe('suggestGapFill', () => {
	it('fills the earliest gap something fits into, in the given order', () => {
		const free = [span(0, 10), span(120, 180)]
		const result = suggestGapFill(free, [
			{item: 'two hours', seconds: 120 * 60},
			{item: 'twenty minutes', seconds: 20 * 60},
			{item: 'fifteen minutes', seconds: 15 * 60},
		])

		expect(result).toEqual({
			start: 120 * MIN,
			end: 180 * MIN,
			items: [
				{item: 'twenty minutes', seconds: 20 * 60, start: 120 * MIN},
				{item: 'fifteen minutes', seconds: 15 * 60, start: 140 * MIN},
			],
		})
	})

	it('stops at the most items it may suggest', () => {
		const result = suggestGapFill([span(0, 600)], [
			{item: 'a', seconds: 600},
			{item: 'b', seconds: 600},
			{item: 'c', seconds: 600},
		], {maxItems: 2})
		expect(result?.items.map(entry => entry.item)).toEqual(['a', 'b'])
	})

	it('suggests nothing when no candidate fits', () => {
		expect(suggestGapFill([span(0, 30)], [{item: 'long', seconds: 3600}])).toBeNull()
		expect(suggestGapFill([span(0, 10)], [{item: 'short', seconds: 300}])).toBeNull()
	})
})
