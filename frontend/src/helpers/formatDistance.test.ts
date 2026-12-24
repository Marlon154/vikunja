import {describe, expect, it} from 'vitest'

import {formatDistance} from './formatDistance'

describe('formatDistance', () => {
	it.each([
		[0, '10 m'],
		[183, '180 m'],
		[994, '990 m'],
		[996, '1 km'],
		[1260, '1.3 km'],
		[12_600, '13 km'],
		[1_234_567, '1,235 km'],
	])('shows %d m as %s', (meters, text) => {
		expect(formatDistance(meters)).toBe(text)
	})
})
