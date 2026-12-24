import {computed, nextTick, ref} from 'vue'
import {flushPromises, mount} from '@vue/test-utils'
import {createI18n} from 'vue-i18n'
import {beforeEach, describe, expect, it, vi} from 'vitest'

import {
	filterPlacesByQuery,
	getPlaceById,
	normalizePlace,
	type PlaceResponse,
} from '@/client/queries/places'
import {PositionError} from '@/composables/usePosition'
import type {DevicePosition} from '@/helpers/geo'
import en from '@/i18n/lang/en.json'

const places = ref<PlaceResponse[]>([])
const isLoaded = ref(true)
vi.mock('@/composables/usePlaces', () => ({
	usePlaces: () => ({
		places,
		isLoaded,
		isPending: computed(() => !isLoaded.value),
		getPlaceById: (id: number) => getPlaceById(places.value, id),
		filterPlacesByQuery: (hidden: {id?: number}[], query: string) => filterPlacesByQuery(places.value, hidden, query),
	}),
}))

const getCurrentPosition = vi.hoisted(() => vi.fn())
vi.mock('@/composables/usePosition', async importOriginal => ({
	...await importOriginal<typeof import('@/composables/usePosition')>(),
	getCurrentPosition,
}))

import FilterPlaces from './FilterPlaces.vue'

const HERE: DevicePosition = {
	latitude: 52.5,
	longitude: 13.4,
	accuracy: 10,
}

const place = (id: number, title: string, latitude: number) => normalizePlace({
	id,
	title,
	spots: [{
		latitude,
		longitude: 13.4,
	}],
})

function open(modelValue: number[] = []) {
	const wrapper = mount(FilterPlaces, {
		props: {
			modelValue,
			'onUpdate:modelValue': (ids: number[]) => wrapper.setProps({modelValue: ids}),
		},
		global: {
			plugins: [createI18n({
				legacy: false,
				locale: 'en',
				messages: {en},
			})],
			stubs: {
				Icon: true,
				RouterLink: true,
			},
		},
	})
	return wrapper
}

const nearMe = (wrapper: ReturnType<typeof open>) => wrapper.find('.near-me')
const tags = (wrapper: ReturnType<typeof open>) => wrapper.findAll('.tag').map(tag => tag.text())

describe('FilterPlaces', () => {
	beforeEach(() => {
		getCurrentPosition.mockReset()
		isLoaded.value = true
		places.value = [
			place(1, 'Aldi', 52.5),
			place(2, 'Lidl', 52.501),
			place(3, 'Far away', 48),
		]
	})

	it('fills in the places near now, in place of the ones chosen before', async () => {
		getCurrentPosition.mockResolvedValue(HERE)
		const wrapper = open([3])

		await nearMe(wrapper).trigger('click')
		await flushPromises()

		expect(wrapper.emitted('update:modelValue')).toEqual([[[1, 2]]])
		expect(tags(wrapper)).toEqual(['Aldi', 'Lidl'])
		expect(wrapper.find('[role=status]').text()).toBe('')
	})

	it('says so when no place is near and keeps the choice', async () => {
		getCurrentPosition.mockResolvedValue({
			...HERE,
			latitude: 10,
		})
		const wrapper = open([3])

		await nearMe(wrapper).trigger('click')
		await flushPromises()

		expect(wrapper.emitted('update:modelValue')).toBeUndefined()
		expect(wrapper.find('[role=status]').text()).toBe('None of your places is near you right now.')
	})

	it('does not ask for the position without a place to compare it with', async () => {
		places.value = []
		const wrapper = open()

		await nearMe(wrapper).trigger('click')

		expect(getCurrentPosition).not.toHaveBeenCalled()
		expect(wrapper.find('[role=status]').text()).toBe('You have not saved any places yet.')
	})

	it('waits for the places', async () => {
		isLoaded.value = false
		const wrapper = open()

		expect(nearMe(wrapper).attributes('aria-disabled')).toBe('true')
		await nearMe(wrapper).trigger('click')
		expect(getCurrentPosition).not.toHaveBeenCalled()
		expect(wrapper.find('[role=status]').text()).toBe('')
	})

	it('explains why there is no position and lets the user try again', async () => {
		getCurrentPosition.mockRejectedValueOnce(new PositionError('denied'))
		getCurrentPosition.mockResolvedValueOnce(HERE)
		const wrapper = open()

		await nearMe(wrapper).trigger('click')
		await flushPromises()
		expect(wrapper.find('[role=alert]').text()).toContain('Vikunja may not use your position.')

		await nearMe(wrapper).trigger('click')
		await flushPromises()
		expect(wrapper.find('[role=alert]').exists()).toBe(false)
		expect(tags(wrapper)).toEqual(['Aldi', 'Lidl'])
	})

	it('drops the position when places were chosen by hand meanwhile', async () => {
		const position = Promise.withResolvers<DevicePosition>()
		getCurrentPosition.mockReturnValue(position.promise)
		const wrapper = open()

		await nearMe(wrapper).trigger('click')
		await wrapper.setProps({modelValue: [3]})
		position.resolve(HERE)
		await flushPromises()

		expect(wrapper.emitted('update:modelValue')).toBeUndefined()
		expect(tags(wrapper)).toEqual(['Far away'])
	})

	it('names places once they are loaded and keeps ones the user does not have', async () => {
		const loaded = places.value
		places.value = []
		const wrapper = open([1, 99])
		expect(tags(wrapper)).toEqual(['Unknown place #1', 'Unknown place #99'])

		places.value = loaded
		await nextTick()
		expect(tags(wrapper)).toEqual(['Aldi', 'Unknown place #99'])

		await wrapper.findAll('.tag .delete')[0].trigger('click')
		expect(wrapper.emitted('update:modelValue')).toEqual([[[99]]])
	})

	it('offers every place not chosen yet without a search', async () => {
		vi.useFakeTimers()
		const wrapper = open([1])
		await wrapper.find('input').trigger('focus')
		await vi.advanceTimersByTimeAsync(20)
		vi.useRealTimers()

		const options = wrapper.findAll('[role=option]')
		expect(options.map(option => option.find('.search-result').text())).toEqual(['Lidl', 'Far away'])
		await options[0].trigger('click')
		expect(wrapper.emitted('update:modelValue')).toEqual([[[1, 2]]])
	})
})
