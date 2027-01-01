import {describe, it, expect} from 'vitest'

import {getDraggedTaskId, setDraggedTask} from './dragData'

// Just enough of a DragEvent: the helpers only touch its dataTransfer.
function dragEvent(data: Record<string, string> = {}): DragEvent {
	const store = new Map(Object.entries(data))
	return {
		dataTransfer: {
			effectAllowed: 'uninitialized',
			setData: (type: string, value: string) => store.set(type, value),
			getData: (type: string) => store.get(type) ?? '',
		},
	} as unknown as DragEvent
}

describe('planner drag data', () => {
	it('reads back the task a drag started on', () => {
		const event = dragEvent()

		setDraggedTask(event, 42)

		expect(getDraggedTaskId(event)).toBe(42)
		expect(event.dataTransfer?.effectAllowed).toBe('move')
	})

	it('reads back a task created offline, which has a negative id', () => {
		const event = dragEvent()

		setDraggedTask(event, -1781234567890)

		expect(getDraggedTaskId(event)).toBe(-1781234567890)
	})

	it('does not take dragged text for a task id', () => {
		expect(getDraggedTaskId(dragEvent({'text/plain': '42'}))).toBeNull()
	})

	it('does not put the id where other drop targets read text', () => {
		const event = dragEvent()

		setDraggedTask(event, 42)

		expect(event.dataTransfer?.getData('text/plain')).toBe('')
	})

	it('rejects anything that is not a task id', () => {
		for (const value of ['', 'abc', '0', '1.5']) {
			expect(getDraggedTaskId(dragEvent({'application/x-vikunja-planner-task': value}))).toBeNull()
		}
	})

	it('copes with an event that carries no data', () => {
		const event = {dataTransfer: null} as unknown as DragEvent

		expect(() => setDraggedTask(event, 42)).not.toThrow()
		expect(getDraggedTaskId(event)).toBeNull()
	})
})
