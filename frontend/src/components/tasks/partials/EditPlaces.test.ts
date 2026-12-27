import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {enableAutoUnmount, flushPromises, mount} from '@vue/test-utils'
import {QueryClient, VueQueryPlugin} from '@tanstack/vue-query'
import {createPinia, setActivePinia} from 'pinia'

const sdk = vi.hoisted(() => ({
	placesList: vi.fn(),
	taskPlacesCreate: vi.fn(),
	taskPlacesDelete: vi.fn(),
}))
vi.mock('@/client/generated', () => sdk)
const message = vi.hoisted(() => ({
	error: vi.fn(),
	success: vi.fn(),
}))
vi.mock('@/message', () => message)
vi.mock('@/stores/auth', () => ({useAuthStore: () => ({authUser: true})}))
vi.mock('vue-i18n', async importOriginal => ({
	...await importOriginal<typeof import('vue-i18n')>(),
	useI18n: () => ({t: (key: string) => key}),
}))

import type {TaskPlaceReference} from '@/client/generated'
import {OfflineError} from '@/client/offline/network'
import {placeKeys, type PlaceResponse} from '@/client/queries/places'
import Multiselect from '@/components/input/Multiselect.vue'
import PlaceFormModal from '@/components/places/PlaceFormModal.vue'

import EditPlaces from './EditPlaces.vue'

enableAutoUnmount(afterEach)

function place(id: number, title: string): PlaceResponse {
	return {
		id,
		title,
		spots: [{
			address: 'Secret Street 1',
			latitude: 52.5,
			longitude: 13.4,
			radius: 200,
		}],
	}
}

const ownPlaces = [place(1, 'Bakery'), place(2, 'Library'), place(3, 'Supermarket')]

function mountField(props: Record<string, unknown> = {}) {
	const queryClient = new QueryClient({defaultOptions: {queries: {retry: false}}})
	queryClient.setQueryData(placeKeys.list(), ownPlaces)
	return mount(EditPlaces, {
		attachTo: document.body,
		props: {
			modelValue: [],
			taskId: 7,
			...props,
		},
		global: {
			plugins: [
				createPinia(),
				[VueQueryPlugin, {queryClient}],
			],
			mocks: {$t: (key: string, named?: {place?: string}) => named?.place ? `${key} ${named.place}` : key},
			directives: {cy: () => {}},
			stubs: {
				Icon: true,
				PlaceFormModal: true,
				CustomTransition: false,
				transition: false,
			},
		},
	})
}
type Field = ReturnType<typeof mountField>

const chips = (wrapper: Field) => wrapper.findAll('.edit-places__chip').map(chip => chip.text())
const removeButton = (wrapper: Field, title: string) => wrapper.get(`[aria-label="task.place.remove ${title}"]`)
const options = (wrapper: Field) => wrapper.findAll('[role="option"]')

async function openList(wrapper: Field) {
	await wrapper.get('input').trigger('focus')
	await vi.waitFor(() => expect(wrapper.find('[role="listbox"]').exists()).toBe(true))
}

function deferred() {
	let resolve!: (value: unknown) => void
	let reject!: (cause: unknown) => void
	const promise = new Promise((done, fail) => {
		resolve = done
		reject = fail
	})
	return {
		promise,
		resolve,
		reject,
	}
}

describe('EditPlaces', () => {
	beforeEach(() => {
		setActivePinia(createPinia())
		vi.clearAllMocks()
		sdk.taskPlacesCreate.mockReset().mockResolvedValue({data: {}})
		sdk.taskPlacesDelete.mockReset().mockResolvedValue({data: undefined})
		sdk.placesList.mockReset().mockResolvedValue({
			data: {
				items: ownPlaces,
				total_pages: 1,
			},
		})
	})

	it('lists every own place that is not on the task without a query', async () => {
		const wrapper = mountField({modelValue: [{
			id: 2,
			title: 'Library',
		}]})
		await openList(wrapper)

		expect(options(wrapper).map(option => option.text())).toEqual([
			expect.stringContaining('Bakery'),
			expect.stringContaining('Supermarket'),
		])
	})

	it('attaches a place without its coordinates and leaves the bound array alone', async () => {
		const modelValue = Object.freeze([{
			id: 9,
			title: 'Workshop',
		}])
		const wrapper = mountField({modelValue})
		await openList(wrapper)
		await options(wrapper)[0].trigger('click')
		await flushPromises()

		expect(sdk.taskPlacesCreate).toHaveBeenCalledExactlyOnceWith({
			path: {task: 7},
			body: {place_id: 1},
		})
		expect(wrapper.emitted('update:modelValue')).toEqual([[[
			{
				id: 1,
				title: 'Bakery',
			},
			{
				id: 9,
				title: 'Workshop',
			},
		]]])
		expect(message.success).toHaveBeenCalledExactlyOnceWith({message: 'task.place.addSuccess'})
	})

	it('shows a place at once and takes it back when attaching fails offline', async () => {
		const request = deferred()
		sdk.taskPlacesCreate.mockReturnValue(request.promise)
		const wrapper = mountField()
		await openList(wrapper)
		await options(wrapper)[2].trigger('click')
		await flushPromises()
		expect(chips(wrapper)).toEqual(['Supermarket'])
		// Removing it now could overtake the request that adds it.
		await removeButton(wrapper, 'Supermarket').trigger('click')
		expect(sdk.taskPlacesDelete).not.toHaveBeenCalled()

		const offline = new OfflineError()
		request.reject(offline)
		await flushPromises()

		expect(chips(wrapper)).toEqual([])
		expect(options(wrapper)).toHaveLength(3)
		expect(message.error).toHaveBeenCalledExactlyOnceWith(offline)
		expect(message.success).not.toHaveBeenCalled()
		expect(wrapper.emitted('update:modelValue')).toBeUndefined()
	})

	it('keeps both places when two are attached at the same time', async () => {
		const first = deferred()
		const second = deferred()
		sdk.taskPlacesCreate.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
		const wrapper = mountField({'onUpdate:modelValue': (modelValue: TaskPlaceReference[]) => wrapper.setProps({modelValue})})
		await openList(wrapper)
		await options(wrapper)[0].trigger('click')
		await options(wrapper)[0].trigger('click')

		second.resolve({data: {}})
		await flushPromises()
		expect(chips(wrapper)).toEqual(['Bakery', 'Library'])
		first.resolve({data: {}})
		await flushPromises()

		expect(chips(wrapper)).toEqual(['Bakery', 'Library'])
		expect(wrapper.props('modelValue')).toHaveLength(2)
	})

	it('detaches a place of someone else and moves the focus to the next one', async () => {
		const wrapper = mountField({
			modelValue: [
				{
					id: 9,
					title: 'Workshop',
				},
				{
					id: 10,
					title: 'Yard',
				},
			],
			'onUpdate:modelValue': (modelValue: TaskPlaceReference[]) => wrapper.setProps({modelValue}),
		})
		const button = removeButton(wrapper, 'Workshop')
		;(button.element as HTMLElement).focus()
		await button.trigger('click')
		await flushPromises()

		expect(sdk.taskPlacesDelete).toHaveBeenCalledExactlyOnceWith({
			path: {
				task: 7,
				place: 9,
			},
		})
		expect(wrapper.emitted('update:modelValue')).toEqual([[[{
			id: 10,
			title: 'Yard',
		}]]])
		expect(document.activeElement?.getAttribute('aria-label')).toBe('task.place.remove Yard')
	})

	it('does not put a place on the task that is shown when the request ends', async () => {
		const request = deferred()
		sdk.taskPlacesCreate.mockReturnValue(request.promise)
		const wrapper = mountField()
		await openList(wrapper)
		await options(wrapper)[0].trigger('click')

		await wrapper.setProps({
			taskId: 8,
			modelValue: [],
		})
		expect(chips(wrapper)).toEqual([])
		request.resolve({data: {}})
		await flushPromises()

		expect(sdk.taskPlacesCreate.mock.calls[0][0].path).toEqual({task: 7})
		expect(wrapper.emitted('update:modelValue')).toBeUndefined()
	})

	it('keeps the text being typed when the task is refetched unchanged', async () => {
		const wrapper = mountField({modelValue: [{
			id: 1,
			title: 'Bakery',
		}]})
		await wrapper.get('input').setValue('Libr')

		await wrapper.setProps({modelValue: [{
			id: 1,
			title: 'Bakery',
		}]})

		expect(wrapper.get('input').element.value).toBe('Libr')
	})

	it('opens the form with the typed title and attaches the created place', async () => {
		const wrapper = mountField()
		wrapper.getComponent(Multiselect).vm.$emit('create', ' Garden centre ')
		await flushPromises()

		const form = wrapper.getComponent(PlaceFormModal)
		expect(form.props('initialTitle')).toBe('Garden centre')
		form.vm.$emit('saved', place(4, 'Garden centre'))
		await flushPromises()

		expect(wrapper.findComponent(PlaceFormModal).exists()).toBe(false)
		expect(sdk.taskPlacesCreate).toHaveBeenCalledExactlyOnceWith({
			path: {task: 7},
			body: {place_id: 4},
		})
		expect(wrapper.emitted('update:modelValue')).toEqual([[[{
			id: 4,
			title: 'Garden centre',
		}]]])
	})
})
