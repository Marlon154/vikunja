import {mount} from '@vue/test-utils'
import {QueryClient, VueQueryPlugin} from '@tanstack/vue-query'
import {createI18n} from 'vue-i18n'
import {nextTick, ref} from 'vue'
import {beforeEach, describe, expect, it, vi} from 'vitest'

import en from '@/i18n/lang/en.json'
import {createSpotDraft, type SpotDraft} from './placeDraft'
import PlaceSpotFields from './PlaceSpotFields.vue'

const sdk = vi.hoisted(() => ({placesSearch: vi.fn()}))
vi.mock('@/client/generated', () => sdk)
vi.mock('@/client/requestContext', () => ({
	captureClientRequestContext: () => 1,
	assertClientRequestContext: vi.fn(),
	isClientRequestContextCurrent: () => true,
	isRequestContextAbort: () => false,
}))
const getCurrentPosition = vi.hoisted(() => vi.fn())
vi.mock('@/composables/usePosition', () => ({
	getCurrentPosition,
	PositionError: class extends Error {},
}))

function deferred<T>() {
	let resolve!: (value: T) => void
	const promise = new Promise<T>(done => {
		resolve = done
	})
	return {
		promise,
		resolve,
	}
}

function mountFields(initial: Partial<SpotDraft> = {}) {
	const spot = ref<SpotDraft>({
		...createSpotDraft(),
		...initial,
	})
	const wrapper = mount({
		components: {PlaceSpotFields},
		setup: () => ({spot}),
		template: '<PlaceSpotFields v-model="spot" :number="1" can-search />',
	}, {
		global: {
			plugins: [
				[VueQueryPlugin, {queryClient: new QueryClient()}],
				createI18n({
					legacy: false,
					locale: 'en',
					messages: {en},
				}),
			],
			stubs: {
				Icon: true,
				XButton: {template: '<button type="button"><slot /></button>'},
			},
		},
	})
	const [address, position] = wrapper.findAll('input')
	const button = (text: string) => wrapper.findAll('button').find(item => item.text().includes(text))!
	return {
		spot,
		wrapper,
		address,
		position,
		button,
	}
}

const settle = async () => {
	await new Promise(resolve => setTimeout(resolve))
	await nextTick()
}

const device = {
	latitude: 48.1,
	longitude: 11.5,
	accuracy: 20,
}

beforeEach(() => vi.resetAllMocks())

describe('PlaceSpotFields', () => {
	it('fills in the position of the device', async () => {
		getCurrentPosition.mockResolvedValue(device)
		const {spot, button} = mountFields()

		await button('Use my position').trigger('click')
		await settle()

		expect(spot.value.positionText).toBe('48.1, 11.5')
	})

	it('keeps what was typed while the device was still looking', async () => {
		const request = deferred<typeof device>()
		getCurrentPosition.mockReturnValue(request.promise)
		const {spot, position, button} = mountFields()

		await button('Use my position').trigger('click')
		await position.setValue('52.52, 13.405')
		request.resolve(device)
		await settle()

		expect(spot.value.positionText).toBe('52.52, 13.405')
	})

	it('drops the results of a search once the address has changed', async () => {
		const request = deferred<unknown>()
		sdk.placesSearch.mockReturnValue(request.promise)
		const {wrapper, address, button} = mountFields({address: 'Main Street'})

		await button('Search address').trigger('click')
		await address.setValue('Side Street')
		request.resolve({data: {results: [{
			address: 'Main Street 1',
			latitude: 52.52,
			longitude: 13.405,
		}]}})
		await settle()

		expect(sdk.placesSearch).toHaveBeenCalledExactlyOnceWith({body: {query: 'Main Street'}})
		expect(wrapper.text()).not.toContain('Main Street 1')
	})

	it('searches on enter and never while typing', async () => {
		sdk.placesSearch.mockResolvedValue({data: {results: []}})
		const {address, wrapper} = mountFields()

		await address.setValue('Main Street')
		await settle()
		expect(sdk.placesSearch).not.toHaveBeenCalled()

		await address.trigger('keydown', {key: 'Enter'})
		await settle()
		expect(sdk.placesSearch).toHaveBeenCalledOnce()
		expect(wrapper.text()).toContain('No address found')
	})

	it('does not search for less than the server accepts', async () => {
		const {address} = mountFields({address: ' ab '})

		await address.trigger('keydown', {key: 'Enter'})

		expect(sdk.placesSearch).not.toHaveBeenCalled()
	})

	it('replaces a pasted link with its coordinates', async () => {
		const {spot, position} = mountFields()
		const element = position.element as HTMLInputElement
		element.value = 'https://www.openstreetmap.org/#map=17/52.52/13.405'
		element.dispatchEvent(new InputEvent('input', {inputType: 'insertFromPaste'}))
		await nextTick()

		expect(spot.value.positionText).toBe('52.52, 13.405')
		expect(element.value).toBe('52.52, 13.405')
	})
})
