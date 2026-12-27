import {mount} from '@vue/test-utils'
import {createI18n} from 'vue-i18n'
import {beforeEach, describe, expect, it, vi} from 'vitest'

import {normalizePlace} from '@/client/queries/places'
import XButton from '@/components/input/Button.vue'
import en from '@/i18n/lang/en.json'

const places = vi.hoisted(() => ({
	search_enabled: false,
	map_tile_url: '',
	map_attribution: '© Test map',
}))
vi.mock('@/stores/config', () => ({useConfigStore: () => ({places})}))
vi.mock('./AsyncPlaceMap', () => ({
	default: {
		name: 'PlaceMap',
		props: ['spots'],
		template: '<div class="map" />',
	},
}))

import PlaceForm from './PlaceForm.vue'

const supermarket = normalizePlace({
	id: 1,
	title: 'Supermarket',
	spots: [{
		latitude: 52.5,
		longitude: 13.4,
	}],
})

const open = () => mount(PlaceForm, {
	props: {place: supermarket},
	global: {
		plugins: [createI18n({
			legacy: false,
			locale: 'en',
			messages: {en},
		})],
		components: {XButton},
		stubs: {
			Icon: true,
			PlaceSpotFields: true,
		},
	},
})

const mapButton = (wrapper: ReturnType<typeof open>) =>
	wrapper.findAll('button').find(button => /(Show|Hide) map/.test(button.text()))

describe('the map in PlaceForm', () => {
	beforeEach(() => {
		places.map_tile_url = 'https://{s}.tiles.example.org/{z}/{x}/{y}.png'
	})

	it('loads only when asked for, because its host learns where the spots are', async () => {
		const wrapper = open()
		const button = mapButton(wrapper)!
		expect(wrapper.find('.map').exists()).toBe(false)
		// The user knows who is asked before the click.
		expect(wrapper.find(`[id="${button.attributes('aria-describedby')}"]`).text())
			.toContain('The map comes from tiles.example.org')

		await button.trigger('click')
		expect(wrapper.getComponent({name: 'PlaceMap'}).props('spots')).toMatchObject([{
			latitude: 52.5,
			longitude: 13.4,
		}])
		expect(button.text()).toBe('Hide map')

		await button.trigger('click')
		expect(wrapper.find('.map').exists()).toBe(false)
	})

	it.each([
		['https://tiles-{s}.example.org/{z}/{x}/{y}.png', 'tiles-a.example.org'],
		['http://maps.example.org:8080/styles/basic/{z}/{x}/{y}{r}.png', 'maps.example.org'],
	])('names the host of %s', (tileUrl, host) => {
		places.map_tile_url = tileUrl
		expect(open().text()).toContain(`The map comes from ${host},`)
	})

	it('is not offered without tiles', () => {
		places.map_tile_url = ''
		expect(mapButton(open())).toBeUndefined()
	})
})
