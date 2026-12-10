import {describe, expect, it} from 'vitest'

import {edgeScrollStep} from './edgeAutoScroll'

describe('edgeScrollStep', () => {
	it('does not scroll while the pointer is in the middle', () => {
		expect(edgeScrollStep(300, 100, 700)).toBe(0)
	})

	it('scrolls up near the top edge, faster the closer the pointer gets', () => {
		const near = edgeScrollStep(140, 100, 700)
		const nearer = edgeScrollStep(105, 100, 700)
		expect(near).toBeLessThan(0)
		expect(nearer).toBeLessThan(near)
	})

	it('scrolls down near the bottom edge', () => {
		expect(edgeScrollStep(690, 100, 700)).toBeGreaterThan(0)
	})

	it('is capped once the pointer is past an edge', () => {
		expect(edgeScrollStep(900, 100, 700)).toBe(edgeScrollStep(700, 100, 700))
		expect(edgeScrollStep(-50, 100, 700)).toBe(edgeScrollStep(100, 100, 700))
	})

	it('leaves a container alone that is too small to have a middle', () => {
		expect(edgeScrollStep(10, 0, 60)).toBe(0)
	})
})
