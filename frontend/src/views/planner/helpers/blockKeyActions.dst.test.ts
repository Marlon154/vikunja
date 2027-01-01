process.env.TZ = 'Europe/Berlin'

import {describe, expect, it} from 'vitest'

import {blockKeyAction} from './blockKeyActions'

const at = (month: number, day: number, hour: number, minute = 0) => new Date(2026, month - 1, day, hour, minute)

function press(key: 'ArrowUp' | 'ArrowDown', start: Date, shiftKey = false) {
	return blockKeyAction({key, shiftKey, ctrlKey: false, metaKey: false, altKey: false}, {
		start,
		end: new Date(start.getTime() + 60 * 60_000),
		slotMinutes: 30,
		day: start,
	})
}

describe('blockKeyAction on a day the clocks change', () => {
	// On 2026-03-29 the clock goes from 01:59 to 03:00.
	it('moves up over the hour that does not exist', () => {
		expect(press('ArrowUp', at(3, 29, 3))).toEqual({type: 'update', start: at(3, 29, 1, 30), end: at(3, 29, 3, 30)})
	})

	it('moves down over the hour that does not exist', () => {
		expect(press('ArrowDown', at(3, 29, 1, 30))).toMatchObject({start: at(3, 29, 3)})
	})

	it('grows up over the hour that does not exist', () => {
		expect(press('ArrowUp', at(3, 29, 3), true)).toEqual({type: 'update', start: at(3, 29, 1, 30), end: at(3, 29, 4)})
	})

	// On 2026-10-25 the clock goes from 02:59 back to 02:00.
	it('moves down past the hour that comes twice', () => {
		const second = new Date('2026-10-25T02:00:00+01:00')
		expect(press('ArrowDown', second)).toMatchObject({start: at(10, 25, 3)})
	})
})
