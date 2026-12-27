import {mount} from '@vue/test-utils'
import {createI18n} from 'vue-i18n'
import {nextTick, ref} from 'vue'
import {beforeEach, describe, expect, it, vi} from 'vitest'

import XButton from '@/components/input/Button.vue'
import en from '@/i18n/lang/en.json'

const position = ref<object | null>(null)
const isLoadingPlaces = ref(false)
const arePlacesUnavailable = ref(false)
const placesError = ref<Error | null>(null)
const refreshPlaces = vi.fn()
vi.mock('@/composables/useNearby', () => ({
	useNearby: () => ({
		hasPlacesWithPosition: ref(null),
		isLoadingPlaces,
		arePlacesUnavailable,
		placesError,
		refreshPlaces,
		placesByDistance: ref([]),
		nearbyPlaces: ref([]),
		isLoadingTasks: ref(false),
		areTasksUnavailable: ref(false),
		tasksError: ref(null),
		refreshTasks: vi.fn(),
	}),
}))
vi.mock('@/composables/usePosition', () => ({
	usePosition: () => ({
		isEnabled: ref(true),
		setEnabled: vi.fn(),
		position,
		error: ref(null),
		isLocating: ref(false),
		retry: vi.fn(),
	}),
}))
vi.mock('@/composables/useProjects', () => ({useProjects: () => ({projects: {}})}))
vi.mock('@/components/tasks/partials/SingleTaskInProject.vue', () => ({default: {template: '<div />'}}))
vi.mock('@/message', () => ({getErrorText: (cause: Error) => cause.message}))

import Nearby from './Nearby.vue'

const open = () => mount(Nearby, {
	global: {
		plugins: [createI18n({
			legacy: false,
			locale: 'en',
			messages: {en},
		})],
		components: {XButton},
		stubs: {
			Icon: true,
			RouterLink: true,
		},
	},
})

const retryButton = (wrapper: ReturnType<typeof open>) =>
	wrapper.findAll('button').find(button => button.text() === 'Try again')

describe('Nearby without the places', () => {
	beforeEach(() => {
		position.value = {}
		isLoadingPlaces.value = false
		arePlacesUnavailable.value = false
		placesError.value = null
		refreshPlaces.mockReset()
	})

	it('shows that they load', () => {
		isLoadingPlaces.value = true
		const wrapper = open()
		expect(wrapper.get('[role=status]').text()).toBe('Loading…')
		expect(retryButton(wrapper)).toBeUndefined()
	})

	it('says why they are missing and offers to try again', async () => {
		arePlacesUnavailable.value = true
		const wrapper = open()
		expect(wrapper.get('[role=status]').text()).toBe('Your places could not be loaded.')

		placesError.value = new Error('Bad Gateway')
		await nextTick()
		expect(wrapper.get('[role=status]').text()).toBe('Bad Gateway')
		await retryButton(wrapper)!.trigger('click')
		expect(refreshPlaces).toHaveBeenCalledOnce()
	})
})
