import {afterEach, describe, expect, it, vi} from 'vitest'
import {effectScope, nextTick, ref} from 'vue'

import {useSettledFocusWithin} from './useSettledFocusWithin'

function setup() {
	const container = document.createElement('div')
	const field = document.createElement('input')
	container.append(field)
	const outside = document.createElement('button')
	document.body.append(container, outside)

	const scope = effectScope()
	const focused = scope.run(() => useSettledFocusWithin(ref(container)))!
	return {field, outside, focused, scope}
}

function press(type: 'pointerdown' | 'pointerup', target: Element) {
	target.dispatchEvent(new Event(type, {bubbles: true}))
}

describe('useSettledFocusWithin', () => {
	afterEach(() => {
		vi.useRealTimers()
		document.body.innerHTML = ''
	})

	it('follows the focus moved by the keyboard', async () => {
		const {field, outside, focused, scope} = setup()

		field.focus()
		await nextTick()
		expect(focused.value).toBe(true)

		outside.focus()
		await nextTick()
		expect(focused.value).toBe(false)
		scope.stop()
	})

	it('waits for a press that takes the focus away to end', async () => {
		vi.useFakeTimers()
		const {field, outside, focused, scope} = setup()
		field.focus()
		await nextTick()

		press('pointerdown', outside)
		outside.focus()
		await nextTick()
		expect(focused.value).toBe(true)

		press('pointerup', outside)
		expect(focused.value).toBe(true)
		vi.runAllTimers()
		expect(focused.value).toBe(false)
		scope.stop()
	})

	it('shows the focus gained by a press at once', async () => {
		const {field, focused, scope} = setup()

		press('pointerdown', field)
		field.focus()
		await nextTick()

		expect(focused.value).toBe(true)
		scope.stop()
	})
})
