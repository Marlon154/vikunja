import {enableAutoUnmount, mount} from '@vue/test-utils'
import {createI18n} from 'vue-i18n'
import {afterEach, describe, expect, it} from 'vitest'

import en from '@/i18n/lang/en.json'
import PlaceMap from './PlaceMap.vue'

enableAutoUnmount(afterEach)

function open() {
	return mount(PlaceMap, {
		attachTo: document.body,
		props: {
			tileUrl: '',
			attribution: '© Test map',
			editable: true,
			spots: [1, 2].map(number => ({
				key: number * 10,
				number,
				latitude: 52,
				longitude: number,
				radius: 200,
			})),
		},
		global: {
			plugins: [createI18n({
				legacy: false,
				locale: 'en',
				messages: {en},
			})],
		},
	})
}

describe('PlaceMap', () => {
	it.each([
		['Enter'],
		[' '],
	])('selects a spot with the key "%s", because its marker is a button', async key => {
		const wrapper = open()
		const marker = wrapper.get('[aria-label="Spot 2"]')
		expect(marker.attributes()).toMatchObject({
			role: 'button',
			tabindex: '0',
		})

		const press = new KeyboardEvent('keypress', {
			key,
			bubbles: true,
			cancelable: true,
		})
		marker.element.dispatchEvent(press)

		expect(wrapper.emitted('select')).toEqual([[20]])
		// The space bar would scroll the page.
		expect(press.defaultPrevented).toBe(true)
	})

	it('leaves other keys alone', () => {
		const wrapper = open()
		wrapper.get('[aria-label="Spot 2"]').element.dispatchEvent(new KeyboardEvent('keypress', {
			key: 'a',
			bubbles: true,
		}))
		expect(wrapper.emitted('select')).toBeUndefined()
	})
})
