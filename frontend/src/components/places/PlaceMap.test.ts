import {enableAutoUnmount, mount} from '@vue/test-utils'
import {nextTick} from 'vue'
import {createI18n} from 'vue-i18n'
import {afterEach, describe, expect, it, vi} from 'vitest'

import en from '@/i18n/lang/en.json'
import PlaceMap from './PlaceMap.vue'

enableAutoUnmount(afterEach)

function open(tileUrl = '') {
	return mount(PlaceMap, {
		attachTo: document.body,
		props: {
			tileUrl,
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

describe('a map server which does not answer', () => {
	const MESSAGE = 'The map could not be loaded.'

	async function openWithTiles() {
		// Leaflet asks for no tiles without a size.
		vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600)
		vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300)
		const wrapper = open('/tiles/{z}/{x}/{y}.png?key=secret')
		const tiles = wrapper.findAll<HTMLImageElement>('img.leaflet-tile').map(({element}) => element)
		expect(tiles.length).toBeGreaterThan(1)
		return {
			tiles,
			status: wrapper.get('[role="status"]'),
		}
	}

	afterEach(() => {
		vi.restoreAllMocks()
	})

	it('is named until a tile loads', async () => {
		const {status, tiles} = await openWithTiles()
		expect(status.text()).toBe('')

		tiles[0].dispatchEvent(new Event('error'))
		await nextTick()
		expect(status.text()).toContain(MESSAGE)
		expect(status.text()).not.toContain('secret')

		tiles[1].dispatchEvent(new Event('load'))
		await nextTick()
		expect(status.text()).toBe('')
	})

	it('is not blamed for a tile which is missing next to others', async () => {
		const {status, tiles} = await openWithTiles()
		tiles[0].dispatchEvent(new Event('load'))
		tiles[1].dispatchEvent(new Event('error'))
		await nextTick()
		expect(status.text()).toBe('')
	})
})
