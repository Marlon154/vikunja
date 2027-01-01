import {afterEach, describe, it, expect} from 'vitest'

import {blockKeyAction, type BlockKeyContext} from './blockKeyActions'

function ctx(overrides: Partial<BlockKeyContext> = {}): BlockKeyContext {
	return {
		start: new Date(2026, 0, 7, 9, 0),
		end: new Date(2026, 0, 7, 10, 0),
		slotMinutes: 15,
		day: new Date(2026, 0, 7),
		openDays: [5, 6, 7, 8, 9, 10, 11].map(date => new Date(2026, 0, date)),
		...overrides,
	}
}

function key(k: string, modifiers: Partial<Pick<KeyboardEvent, 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey'>> = {}) {
	return {key: k, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, ...modifiers}
}

describe('blockKeyAction', () => {
	describe('move by slot', () => {
		it('moves one slot earlier on arrow up', () => {
			expect(blockKeyAction(key('ArrowUp'), ctx())).toEqual({
				type: 'update',
				start: new Date(2026, 0, 7, 8, 45),
				end: new Date(2026, 0, 7, 9, 45),
			})
		})

		it('moves one slot later on arrow down', () => {
			expect(blockKeyAction(key('ArrowDown'), ctx())).toEqual({
				type: 'update',
				start: new Date(2026, 0, 7, 9, 15),
				end: new Date(2026, 0, 7, 10, 15),
			})
		})

		it('clamps a partial step against midnight', () => {
			const action = blockKeyAction(key('ArrowUp'), ctx({
				start: new Date(2026, 0, 7, 0, 5),
				end: new Date(2026, 0, 7, 1, 5),
			}))
			expect(action).toEqual({
				type: 'update',
				start: new Date(2026, 0, 7, 0, 0),
				end: new Date(2026, 0, 7, 1, 0),
			})
		})

		it('does nothing at the start of the day', () => {
			const action = blockKeyAction(key('ArrowUp'), ctx({
				start: new Date(2026, 0, 7, 0, 0),
				end: new Date(2026, 0, 7, 1, 0),
			}))
			expect(action).toEqual({type: 'none'})
		})

		it('never moves against the arrow when clamped at the day end', () => {
			const action = blockKeyAction(key('ArrowDown'), ctx({
				start: new Date(2026, 0, 7, 23, 50),
				end: new Date(2026, 0, 7, 23, 55),
			}))
			expect(action).toEqual({type: 'none'})
		})

		it('preserves a multi-day duration', () => {
			const action = blockKeyAction(key('ArrowDown'), ctx({
				start: new Date(2026, 0, 7, 23, 0),
				end: new Date(2026, 0, 8, 2, 0),
			}))
			expect(action).toEqual({
				type: 'update',
				start: new Date(2026, 0, 7, 23, 15),
				end: new Date(2026, 0, 8, 2, 15),
			})
		})
	})

	describe('move by day', () => {
		it('moves a day earlier on arrow left', () => {
			expect(blockKeyAction(key('ArrowLeft'), ctx())).toEqual({
				type: 'update',
				start: new Date(2026, 0, 6, 9, 0),
				end: new Date(2026, 0, 6, 10, 0),
			})
		})

		it('moves a day later on arrow right', () => {
			expect(blockKeyAction(key('ArrowRight'), ctx())).toEqual({
				type: 'update',
				start: new Date(2026, 0, 8, 9, 0),
				end: new Date(2026, 0, 8, 10, 0),
			})
		})

		it('stops at the first visible day', () => {
			const action = blockKeyAction(key('ArrowLeft'), ctx({day: new Date(2026, 0, 5)}))
			expect(action).toEqual({type: 'none'})
		})

		it('stops at the last visible day', () => {
			const action = blockKeyAction(key('ArrowRight'), ctx({day: new Date(2026, 0, 11)}))
			expect(action).toEqual({type: 'none'})
		})

		it('clamps by the rendered segment day, not the occurrence start', () => {
			// Multi-day block starting before the visible range, focused on a
			// mid-range segment: moving left is still fine.
			const action = blockKeyAction(key('ArrowLeft'), ctx({
				start: new Date(2026, 0, 4, 22, 0),
				end: new Date(2026, 0, 6, 10, 0),
				day: new Date(2026, 0, 6),
			}))
			expect(action).toEqual({
				type: 'update',
				start: new Date(2026, 0, 3, 22, 0),
				end: new Date(2026, 0, 5, 10, 0),
			})
		})

		it('steps over folded days', () => {
			// Friday to the Monday after it: the weekend between them has no columns.
			const action = blockKeyAction(key('ArrowRight'), ctx({
				start: new Date(2026, 0, 9, 9, 0),
				end: new Date(2026, 0, 9, 10, 0),
				day: new Date(2026, 0, 9),
				openDays: [8, 9, 12, 13].map(date => new Date(2026, 0, date)),
			}))
			expect(action).toEqual({
				type: 'update',
				start: new Date(2026, 0, 12, 9, 0),
				end: new Date(2026, 0, 12, 10, 0),
			})
		})

		describe('in a right-to-left language', () => {
			afterEach(() => document.dir = '')

			it('moves to the day the arrow points at', () => {
				document.dir = 'rtl'
				expect(blockKeyAction(key('ArrowLeft'), ctx())).toEqual({
					type: 'update',
					start: new Date(2026, 0, 8, 9, 0),
					end: new Date(2026, 0, 8, 10, 0),
				})
			})
		})

		it('moves freely without visible days', () => {
			const action = blockKeyAction(key('ArrowLeft'), ctx({
				day: new Date(2026, 0, 5),
				openDays: undefined,
			}))
			expect(action).toEqual({
				type: 'update',
				start: new Date(2026, 0, 6, 9, 0),
				end: new Date(2026, 0, 6, 10, 0),
			})
		})
	})

	describe('grow with shift', () => {
		it('extends the end later on shift+down', () => {
			expect(blockKeyAction(key('ArrowDown', {shiftKey: true}), ctx())).toEqual({
				type: 'update',
				start: new Date(2026, 0, 7, 9, 0),
				end: new Date(2026, 0, 7, 10, 15),
			})
		})

		it('extends the end past midnight on shift+down', () => {
			const action = blockKeyAction(key('ArrowDown', {shiftKey: true}), ctx({
				start: new Date(2026, 0, 7, 23, 0),
				end: new Date(2026, 0, 7, 23, 55),
			}))
			expect(action).toEqual({
				type: 'update',
				start: new Date(2026, 0, 7, 23, 0),
				end: new Date(2026, 0, 8, 0, 10),
			})
		})

		it('extends the start earlier on shift+up', () => {
			expect(blockKeyAction(key('ArrowUp', {shiftKey: true}), ctx())).toEqual({
				type: 'update',
				start: new Date(2026, 0, 7, 8, 45),
				end: new Date(2026, 0, 7, 10, 0),
			})
		})

		it('stops growing the start at midnight', () => {
			const clamped = blockKeyAction(key('ArrowUp', {shiftKey: true}), ctx({
				start: new Date(2026, 0, 7, 0, 10),
				end: new Date(2026, 0, 7, 1, 0),
			}))
			expect(clamped).toEqual({
				type: 'update',
				start: new Date(2026, 0, 7, 0, 0),
				end: new Date(2026, 0, 7, 1, 0),
			})

			const blocked = blockKeyAction(key('ArrowUp', {shiftKey: true}), ctx({
				start: new Date(2026, 0, 7, 0, 0),
				end: new Date(2026, 0, 7, 1, 0),
			}))
			expect(blocked).toEqual({type: 'none'})
		})
	})

	describe('shrink with ctrl/cmd', () => {
		it('shrinks from the start on ctrl+up', () => {
			expect(blockKeyAction(key('ArrowUp', {ctrlKey: true}), ctx())).toEqual({
				type: 'update',
				start: new Date(2026, 0, 7, 9, 15),
				end: new Date(2026, 0, 7, 10, 0),
			})
		})

		it('treats cmd like ctrl', () => {
			expect(blockKeyAction(key('ArrowUp', {metaKey: true}), ctx())).toEqual({
				type: 'update',
				start: new Date(2026, 0, 7, 9, 15),
				end: new Date(2026, 0, 7, 10, 0),
			})
		})

		it('shrinks from the end on ctrl+down', () => {
			expect(blockKeyAction(key('ArrowDown', {ctrlKey: true}), ctx())).toEqual({
				type: 'update',
				start: new Date(2026, 0, 7, 9, 0),
				end: new Date(2026, 0, 7, 9, 45),
			})
		})

		it('keeps at least one slot when shrinking', () => {
			const partial = blockKeyAction(key('ArrowDown', {ctrlKey: true}), ctx({
				start: new Date(2026, 0, 7, 9, 0),
				end: new Date(2026, 0, 7, 9, 20),
			}))
			expect(partial).toEqual({
				type: 'update',
				start: new Date(2026, 0, 7, 9, 0),
				end: new Date(2026, 0, 7, 9, 15),
			})

			const atMinimum = blockKeyAction(key('ArrowDown', {ctrlKey: true}), ctx({
				start: new Date(2026, 0, 7, 9, 0),
				end: new Date(2026, 0, 7, 9, 15),
			}))
			expect(atMinimum).toEqual({type: 'none'})

			const atMinimumFromStart = blockKeyAction(key('ArrowUp', {ctrlKey: true}), ctx({
				start: new Date(2026, 0, 7, 9, 0),
				end: new Date(2026, 0, 7, 9, 15),
			}))
			expect(atMinimumFromStart).toEqual({type: 'none'})
		})
	})

	describe('unschedule', () => {
		it('unschedules on delete and backspace', () => {
			expect(blockKeyAction(key('Delete'), ctx())).toEqual({type: 'unschedule'})
			expect(blockKeyAction(key('Backspace'), ctx())).toEqual({type: 'unschedule'})
		})

		it('ignores modified delete keys', () => {
			expect(blockKeyAction(key('Delete', {ctrlKey: true}), ctx())).toBeNull()
			expect(blockKeyAction(key('Backspace', {shiftKey: true}), ctx())).toBeNull()
		})
	})

	describe('unhandled keys', () => {
		it('returns null for keys outside the scheme', () => {
			expect(blockKeyAction(key('a'), ctx())).toBeNull()
			expect(blockKeyAction(key('ArrowUp', {altKey: true}), ctx())).toBeNull()
			expect(blockKeyAction(key('ArrowDown', {shiftKey: true, ctrlKey: true}), ctx())).toBeNull()
			expect(blockKeyAction(key('ArrowLeft', {shiftKey: true}), ctx())).toBeNull()
			expect(blockKeyAction(key('ArrowRight', {ctrlKey: true}), ctx())).toBeNull()
		})
	})
})
