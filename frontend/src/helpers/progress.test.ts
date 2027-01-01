import {describe, it, expect} from 'vitest'

import {percentOf, toPercent} from './progress'

describe('toPercent', () => {
	it.each([
		[0, 0],
		[0.29, 29],
		[0.57, 57],
		[0.333, 33],
		[1, 100],
		[null, 0],
		[undefined, 0],
	])('shows %s as %s%%', (share, percent) => {
		expect(toPercent(share)).toBe(percent)
	})

	it('clamps values an importer left outside of 0 to 1', () => {
		expect(toPercent(-0.5)).toBe(0)
		expect(toPercent(1.5)).toBe(100)
		expect(toPercent(NaN)).toBe(0)
	})

	it('keeps 100% for what is finished', () => {
		expect(toPercent(0.999)).toBe(99)
	})
})

describe('percentOf', () => {
	it('compares done with total', () => {
		expect(percentOf(6, 14)).toBe(43)
		expect(percentOf(299, 300)).toBe(99)
		expect(percentOf(14, 14)).toBe(100)
	})

	it('has no progress without a total', () => {
		expect(percentOf(0, 0)).toBe(0)
	})
})
