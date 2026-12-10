import {describe, expect, it} from 'vitest'

import {durationToKeep, slotSecondsFor} from './plannerDuration'

const slot = {
	start_date: new Date(2026, 11, 10, 10, 0).toISOString(),
	end_date: new Date(2026, 11, 10, 11, 30).toISOString(),
}
const allDay = {
	start_date: new Date(2026, 11, 10).toISOString(),
	end_date: new Date(2026, 11, 10).toISOString(),
}

describe('slotSecondsFor', () => {
	it('takes the duration of the task', () => {
		expect(slotSecondsFor({duration: 7200}, 60)).toBe(7200)
		expect(slotSecondsFor({duration: 7200, ...slot}, 60)).toBe(7200)
	})

	it('falls back to the slot the task has, then to the default', () => {
		expect(slotSecondsFor({duration: 0, ...slot}, 60)).toBe(5400)
		expect(slotSecondsFor({duration: 0, ...allDay}, 60)).toBe(3600)
		expect(slotSecondsFor({duration: 0}, 45)).toBe(2700)
		expect(slotSecondsFor(undefined, 30)).toBe(1800)
	})
})

describe('durationToKeep', () => {
	it('keeps the length of the slot a task without a duration is about to lose', () => {
		expect(durationToKeep({duration: 0, ...slot})).toBe(5400)
	})

	it('changes nothing for a task with a duration or without a slot', () => {
		expect(durationToKeep({duration: 3600, ...slot})).toBeUndefined()
		expect(durationToKeep({duration: 0, ...allDay})).toBeUndefined()
		expect(durationToKeep({duration: 0})).toBeUndefined()
		expect(durationToKeep(undefined)).toBeUndefined()
	})
})
