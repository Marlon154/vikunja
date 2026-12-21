import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {effectScope, type EffectScope} from 'vue'

import {useTaskRelationHold, type TaskRelationHold} from './useTaskRelationHold'

const frontendSettings = vi.hoisted(() => ({task_drag: undefined as Record<string, unknown> | undefined}))
vi.mock('@/stores/auth', () => ({
	useAuthStore: () => ({settings: {frontend_settings: frontendSettings}}),
}))

const HEIGHT = 40
let scope: EffectScope
let hold: TaskRelationHold

// Rows 40px high, from the top: task 1 at 0 to 40, task 2 at 40 to 80, ...
function rowAt(y: number) {
	return document.querySelectorAll('[data-relation-target]')[Math.floor(y / HEIGHT)] ?? null
}

function moveTo(y: number, x = 50) {
	document.dispatchEvent(new MouseEvent('pointermove', {
		clientX: x,
		clientY: y,
	}))
}

// The mocked store is not reactive, so changed settings need a new hold.
function startHold() {
	scope?.stop()
	scope = effectScope()
	hold = scope.run(() => useTaskRelationHold((_dragged, target) => target !== 3))!
	hold.start(1)
}

beforeEach(() => {
	vi.useFakeTimers()
	frontendSettings.task_drag = undefined
	document.body.innerHTML = [1, 2, 3].map(id => `<div data-relation-target="${id}"></div>`).join('')
	document.querySelectorAll('[data-relation-target]').forEach((row, index) => {
		row.getBoundingClientRect = () => new DOMRect(0, index * HEIGHT, 200, HEIGHT)
	})
	document.elementFromPoint = (_x, y) => rowAt(y)
	startHold()
})

afterEach(() => {
	scope.stop()
	vi.useRealTimers()
})

describe('useTaskRelationHold', () => {
	it('offers a subtask after 400 ms and the other relations after 800 ms', () => {
		moveTo(60)
		vi.advanceTimersByTime(399)
		expect(hold.target.value?.stage).toBe('waiting')
		vi.advanceTimersByTime(1)
		expect(hold.target.value?.stage).toBe('subtask')
		vi.advanceTimersByTime(400)
		expect(hold.target.value?.stage).toBe('choosing')
		expect(hold.stop()).toMatchObject({
			taskId: 2,
			kind: 'subtask',
		})
	})

	it('takes the times from the settings', () => {
		frontendSettings.task_drag = {
			subtask_ms: 1000,
			relations_ms: 2000,
		}
		startHold()
		moveTo(60)
		vi.advanceTimersByTime(999)
		expect(hold.stop()?.kind).toBeNull()
	})

	it('leaves the edges of a task to sorting', () => {
		moveTo(45)
		vi.advanceTimersByTime(1000)

		expect(hold.target.value).toBeNull()
		expect(hold.allowMove()).toBe(true)
	})

	it('starts over when the pointer moves too far', () => {
		moveTo(60, 50)
		vi.advanceTimersByTime(300)
		moveTo(60, 60)
		vi.advanceTimersByTime(50)
		moveTo(60, 90)
		vi.advanceTimersByTime(300)

		expect(hold.target.value?.stage).toBe('waiting')
	})

	it('never relates a task the caller rules out, but still reports the drop', () => {
		moveTo(105)
		vi.advanceTimersByTime(2000)

		expect(hold.stop()).toEqual({
			taskId: 3,
			kind: null,
			lowerHalf: true,
		})
	})

	it('does nothing when it is switched off', () => {
		frontendSettings.task_drag = {relate: false}
		startHold()
		moveTo(60)
		vi.advanceTimersByTime(1000)

		expect(hold.target.value).toBeNull()
		expect(hold.sortableOptions.value).toEqual({})
	})

	it('drops nothing when the drag is cancelled with Escape', () => {
		moveTo(60)
		vi.advanceTimersByTime(500)

		expect(hold.stop(new Event('dragend'))).toBeNull()
	})
})
