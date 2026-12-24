import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {defineComponent, h, reactive} from 'vue'
import {enableAutoUnmount, flushPromises, mount} from '@vue/test-utils'
import {QueryClient, VueQueryPlugin} from '@tanstack/vue-query'

import type {Place, Task} from '@/client/generated'

const auth = reactive({
	authUser: false,
	info: null as {id: number} | null,
})
vi.mock('@/stores/auth', () => ({useAuthStore: () => auth}))

type TasksRequest = {query: {filter: string, page: number}}
const sdk = vi.hoisted(() => ({
	placesList: vi.fn(),
	tasksList: vi.fn(),
}))
vi.mock('@/client/generated', () => sdk)
vi.mock('@/message', () => ({
	error: vi.fn(),
	success: vi.fn(),
}))

import {shouldPersistQuery} from '@/client/offline/persistQueryCache'
import {placeKeys} from '@/client/queries/places'
import {mapTaskEverywhere} from '@/client/queries/taskCache'
import {taskKeys} from '@/client/queries/tasks'
import {useNearby} from './useNearby'
import {usePosition} from './usePosition'

const LATITUDE = 52
const LONGITUDE = 13
const METERS_PER_DEGREE = 111_195
const north = (meters: number) => LATITUDE + meters / METERS_PER_DEGREE

type Success = (position: {coords: {latitude: number, longitude: number, accuracy: number}}) => void
let updatePosition: Success = () => {}
let failPosition: (error: {code: number}) => void = () => {}
/** Moves the device to a point north of the origin. */
function moveTo(meters: number, accuracy = 0) {
	updatePosition({
		coords: {
			latitude: north(meters),
			longitude: LONGITUDE,
			accuracy,
		},
	})
}

const spot = (meters: number, radius = 200) => ({
	address: '',
	latitude: north(meters),
	longitude: LONGITUDE,
	radius,
})
const supermarket: Place = {
	id: 1,
	title: 'Supermarket',
	spots: [spot(0)],
}
const pharmacy: Place = {
	id: 2,
	title: 'Pharmacy',
	spots: [spot(300)],
}
const office: Place = {
	id: 3,
	title: 'Office',
	spots: [spot(5000), spot(90_000)],
}
const someday: Place = {
	id: 4,
	title: 'Someday',
	spots: [],
}

const reference = ({id, title}: Place) => ({
	id,
	title,
})
const milk: Task = {
	id: 11,
	title: 'Milk',
	places: [reference(supermarket)],
}
const plasters: Task = {
	id: 12,
	title: 'Plasters',
	places: [reference(pharmacy), reference(supermarket)],
}

const page = (items: unknown[]) => ({
	data: {
		items,
		total_pages: 1,
	},
})

function deferred<T>() {
	let resolve!: (value: T) => void
	let reject!: (reason: unknown) => void
	const promise = new Promise<T>((onResolve, onReject) => {
		resolve = onResolve
		reject = onReject
	})
	return {
		promise,
		resolve,
		reject,
	}
}

let queryClient: QueryClient

async function mountNearby({places = [supermarket, pharmacy, office, someday]} = {}) {
	sdk.placesList.mockResolvedValue(page(places))
	let nearby!: ReturnType<typeof useNearby>
	const wrapper = mount(defineComponent({
		setup() {
			nearby = useNearby()
			return () => h('div')
		},
	}), {
		global: {
			plugins: [[VueQueryPlugin, {queryClient}]],
		},
	})
	usePosition().setEnabled(true)
	await flushPromises()
	return {
		...nearby,
		wrapper,
		nearIds: () => nearby.nearbyPlaces.value.map(({place}) => place.id),
		hintIds: () => nearby.hintPlaces.value.map(({place}) => place.id),
	}
}

const filters = () => sdk.tasksList.mock.calls.map(([request]) => (request as TasksRequest).query.filter)

enableAutoUnmount(afterEach)

beforeEach(() => {
	queryClient = new QueryClient({
		defaultOptions: {
			queries: {
				retry: false,
				staleTime: 60_000,
			},
		},
	})
	sdk.placesList.mockReset()
	sdk.tasksList.mockReset().mockImplementation(async ({query}: TasksRequest) => {
		const ids = query.filter.match(/^places in ([\d, ]+) &&/)![1].split(', ').map(Number)
		return page([milk, plasters].filter(({places}) => places!.some(({id}) => ids.includes(id!))))
	})
	vi.stubGlobal('isSecureContext', true)
	vi.spyOn(navigator, 'geolocation', 'get').mockReturnValue({
		watchPosition: (success: Success, failure: typeof failPosition) => {
			updatePosition = success
			failPosition = failure
			return 1
		},
		clearWatch: () => {},
	} as unknown as Geolocation)
	auth.info = {id: 5}
	auth.authUser = true
})

afterEach(() => {
	auth.authUser = false
	auth.info = null
	localStorage.clear()
	vi.restoreAllMocks()
	vi.unstubAllGlobals()
})

describe('what is near', () => {
	it('asks for nothing but the ids of the near places', async () => {
		const {nearIds} = await mountNearby()
		moveTo(0)
		await flushPromises()

		expect(nearIds()).toEqual([1])
		expect(filters()).toEqual(['places in 1 && done = false'])
		const sentAndSaved = JSON.stringify([
			sdk.tasksList.mock.calls,
			sdk.placesList.mock.calls,
			queryClient.getQueryCache().getAll().map(({queryKey}) => queryKey),
		])
		expect(sentAndSaved).not.toContain(String(LONGITUDE))
		expect(sentAndSaved).not.toContain(String(LATITUDE))
	})

	it('sends no request while no place is near, and still knows the closest', async () => {
		const {nearIds, placesByDistance, hasPlacesWithPosition} = await mountNearby()
		moveTo(2000)
		await flushPromises()

		expect(nearIds()).toEqual([])
		expect(sdk.tasksList).not.toHaveBeenCalled()
		expect(hasPlacesWithPosition.value).toBe(true)
		expect(placesByDistance.value.map(({place, distance}) => [place.id, Math.round(distance / 10) * 10]))
			.toEqual([[2, 1700], [1, 2000], [3, 3000]])
	})

	it('says when no place has a position', async () => {
		const {hasPlacesWithPosition} = await mountNearby({places: [someday]})
		expect(hasPlacesWithPosition.value).toBe(false)
	})

	it('uses the closest spot of a place', async () => {
		const {nearIds} = await mountNearby()
		moveTo(90_050)
		await flushPromises()
		expect(nearIds()).toEqual([3])
	})

	it('waits for the places when the position is first', async () => {
		const places = deferred<unknown>()
		const {nearIds} = await mountNearby()
		await queryClient.cancelQueries()
		queryClient.removeQueries()
		sdk.placesList.mockReturnValue(places.promise)
		void queryClient.resetQueries({queryKey: placeKeys.all})
		moveTo(0)
		await flushPromises()
		places.resolve(page([supermarket]))
		await flushPromises()
		expect(nearIds()).toEqual([1])
	})

	it('does not flicker while the position jitters at the edge', async () => {
		const {nearIds} = await mountNearby({places: [supermarket]})
		const seen: number[] = []
		for (const [meters, accuracy] of [[290, 100], [310, 5], [280, 100], [330, 20], [345, 0], [800, 2000]]) {
			moveTo(meters, accuracy)
			seen.push(nearIds().length)
		}
		await flushPromises()

		expect(seen).toEqual([1, 1, 1, 1, 1, 1])
		expect(sdk.tasksList).toHaveBeenCalledOnce()

		moveTo(360, 0)
		expect(nearIds()).toEqual([])
		// Coming back takes the radius itself.
		moveTo(300, 0)
		expect(nearIds()).toEqual([])
		moveTo(190, 0)
		expect(nearIds()).toEqual([1])
	})

	it('sorts by distance, but not again for every jitter', async () => {
		const {nearIds} = await mountNearby()
		moveTo(145)
		expect(nearIds()).toEqual([1, 2])
		moveTo(155)
		moveTo(140)
		moveTo(160)
		expect(nearIds()).toEqual([1, 2])
		moveTo(200)
		expect(nearIds()).toEqual([2, 1])
		await flushPromises()
		// The order is not part of the query.
		expect(filters()).toEqual(['places in 1, 2 && done = false'])
	})

	it('keeps working with the saved places when loading them again fails', async () => {
		const {nearIds, hasPlacesWithPosition, arePlacesUnavailable} = await mountNearby({places: [supermarket]})
		moveTo(5000)
		sdk.placesList.mockRejectedValue(new Error('Bad Gateway'))
		await queryClient.refetchQueries({queryKey: placeKeys.list()})
		expect(queryClient.getQueryState(placeKeys.list())?.status).toBe('error')

		expect(hasPlacesWithPosition.value).toBe(true)
		expect(arePlacesUnavailable.value).toBe(false)
		moveTo(0)
		expect(nearIds()).toEqual([1])
		moveTo(5000)
		expect(nearIds()).toEqual([])
	})

	it('says when the places could not be loaded and recovers', async () => {
		const {nearIds, hasPlacesWithPosition, isLoadingPlaces, arePlacesUnavailable, placesError, refreshPlaces} =
			await mountNearby()
		await queryClient.cancelQueries()
		sdk.placesList.mockRejectedValue(new Error('Bad Gateway'))
		moveTo(0)
		void queryClient.resetQueries({queryKey: placeKeys.all})
		await flushPromises()
		expect(hasPlacesWithPosition.value).toBeNull()
		expect(isLoadingPlaces.value).toBe(false)
		expect(arePlacesUnavailable.value).toBe(true)
		expect(placesError.value?.message).toBe('Bad Gateway')

		const places = deferred<unknown>()
		sdk.placesList.mockReturnValue(places.promise)
		refreshPlaces()
		await flushPromises()
		expect(isLoadingPlaces.value).toBe(true)
		expect(arePlacesUnavailable.value).toBe(false)

		places.resolve(page([supermarket]))
		await flushPromises()
		expect(isLoadingPlaces.value).toBe(false)
		expect(nearIds()).toEqual([1])
	})

	it('follows a place which is moved away or deleted', async () => {
		const {nearIds} = await mountNearby()
		moveTo(150)
		await flushPromises()
		expect(nearIds()).toHaveLength(2)

		queryClient.setQueryData(placeKeys.list(), [{
			...supermarket,
			spots: [spot(9000)],
		}])
		await flushPromises()
		expect(nearIds()).toEqual([])
	})
})

describe('tasks', () => {
	it('groups them by place and counts a task at two places once', async () => {
		const {nearbyPlaces, hintPlaces, hintTasks} = await mountNearby()
		moveTo(140)
		await flushPromises()

		expect(nearbyPlaces.value.map(({place, tasks}) => [place.id, tasks.map(({id}) => id)]))
			.toEqual([[1, [11, 12]], [2, [12]]])
		expect(hintPlaces.value).toHaveLength(2)
		expect(hintTasks.value.map(({id}) => id)).toEqual([11, 12])
	})

	it('keeps what is shown while another place comes near', async () => {
		const {hintIds, hintTasks, nearIds, isLoadingTasks} = await mountNearby()
		moveTo(0)
		await flushPromises()
		const second = deferred<unknown>()
		sdk.tasksList.mockReturnValue(second.promise)
		moveTo(190)
		await flushPromises()

		expect(nearIds()).toEqual([2, 1])
		expect(isLoadingTasks.value).toBe(true)
		expect(hintTasks.value.map(({id}) => id)).toEqual([11, 12])

		second.resolve(page([plasters]))
		await flushPromises()
		expect(isLoadingTasks.value).toBe(false)
		expect(hintIds()).toEqual([2, 1])
		expect(hintTasks.value.map(({id}) => id)).toEqual([12])
	})

	it('drops the answer for a place the user has left meanwhile', async () => {
		const first = deferred<unknown>()
		sdk.tasksList.mockReturnValueOnce(first.promise)
		const {nearIds, hintTasks, refreshTasks} = await mountNearby()
		moveTo(0)
		await flushPromises()
		refreshTasks()
		expect(sdk.tasksList).toHaveBeenCalledOnce()
		moveTo(5000)
		await flushPromises()
		first.resolve(page([milk]))
		await flushPromises()

		expect(nearIds()).toEqual([3])
		expect(hintTasks.value).toEqual([])
	})

	it('keeps a finished task in the group, but not in the hint', async () => {
		const {nearbyPlaces, hintTasks, hintIds} = await mountNearby()
		moveTo(0)
		await flushPromises()
		mapTaskEverywhere(queryClient, 11, task => ({
			...task,
			done: true,
		}))
		await flushPromises()
		expect(hintTasks.value.map(({id}) => id)).toEqual([12])

		mapTaskEverywhere(queryClient, 12, task => ({
			...task,
			done: true,
		}))
		await flushPromises()

		expect(nearbyPlaces.value[0].tasks).toHaveLength(2)
		expect(hintTasks.value).toEqual([])
		expect(hintIds()).toEqual([])
	})

	it('loads again only what a mutation has marked as stale', async () => {
		const {refreshTasks, hintTasks} = await mountNearby()
		moveTo(0)
		await flushPromises()
		refreshTasks()
		await flushPromises()
		expect(sdk.tasksList).toHaveBeenCalledOnce()

		sdk.tasksList.mockResolvedValue(page([milk]))
		await queryClient.invalidateQueries({
			queryKey: taskKeys.allLists,
			refetchType: 'none',
		})
		refreshTasks()
		await flushPromises()
		expect(sdk.tasksList).toHaveBeenCalledTimes(2)
		expect(hintTasks.value).toHaveLength(1)
	})

	it('reports a failed request and recovers', async () => {
		sdk.tasksList.mockRejectedValueOnce(new Error('Bad Gateway'))
		const {areTasksUnavailable, tasksError, refreshTasks, hintIds} = await mountNearby()
		moveTo(0)
		await flushPromises()
		expect(areTasksUnavailable.value).toBe(true)
		expect(tasksError.value?.message).toBe('Bad Gateway')
		expect(hintIds()).toEqual([])

		refreshTasks()
		await flushPromises()
		expect(areTasksUnavailable.value).toBe(false)
		expect(hintIds()).toEqual([1])
	})
})

describe('the hint', () => {
	it('stays away for a dismissed place until the user has left it', async () => {
		const {hintIds, dismissHint, nearIds} = await mountNearby({places: [supermarket]})
		moveTo(0)
		await flushPromises()
		expect(hintIds()).toEqual([1])
		dismissHint()
		expect(hintIds()).toEqual([])

		// The edge, a rough fix and a lost position are not leaving.
		moveTo(250)
		moveTo(0)
		moveTo(900, 3000)
		moveTo(0)
		failPosition({code: 1})
		expect(nearIds()).toEqual([])
		moveTo(0)
		await flushPromises()
		expect(nearIds()).toEqual([1])
		expect(hintIds()).toEqual([])

		moveTo(1000)
		moveTo(0)
		await flushPromises()
		expect(hintIds()).toEqual([1])
	})

	it('comes back for another place', async () => {
		const {hintIds, hintTasks, dismissHint} = await mountNearby()
		moveTo(0)
		await flushPromises()
		dismissHint()
		moveTo(150)
		await flushPromises()

		expect(hintIds()).toEqual([2])
		expect(hintTasks.value.map(({id}) => id)).toEqual([12])
	})
})

describe('clearing', () => {
	it('never puts the places the user is near into the saved cache', async () => {
		const {hintIds} = await mountNearby()
		moveTo(0)
		await flushPromises()
		expect(hintIds()).toEqual([1])

		const saved = queryClient.getQueryCache().getAll()
			.filter(shouldPersistQuery)
			.map(({queryKey}) => queryKey)
		expect(saved).toEqual([placeKeys.list()])
	})

	it('forgets everything when the position is turned off', async () => {
		const {nearIds, placesByDistance, hintTasks, hintIds, dismissHint} = await mountNearby()
		moveTo(0)
		await flushPromises()
		dismissHint()
		const cached = () => queryClient.getQueriesData({queryKey: taskKeys.allLists}).filter(([, data]) => data)
		expect(cached()).toHaveLength(1)

		usePosition().setEnabled(false)
		expect(nearIds()).toEqual([])
		expect(placesByDistance.value).toEqual([])
		expect(hintTasks.value).toEqual([])
		await flushPromises()
		expect(cached()).toEqual([])

		usePosition().setEnabled(true)
		moveTo(0)
		await flushPromises()
		expect(hintIds()).toEqual([1])
	})

	it('drops an answer which arrives after turning it off', async () => {
		const answer = deferred<unknown>()
		sdk.tasksList.mockReturnValue(answer.promise)
		const {hintTasks, hintIds} = await mountNearby()
		moveTo(0)
		await flushPromises()
		usePosition().setEnabled(false)
		answer.resolve(page([milk]))
		await flushPromises()

		expect(hintTasks.value).toEqual([])
		expect(hintIds()).toEqual([])
		expect(queryClient.getQueriesData({queryKey: taskKeys.allLists}).filter(([, data]) => data)).toEqual([])
	})

	it.each([
		['logging out', () => {
			auth.authUser = false
			auth.info = null
		}],
		['another user', () => auth.info = {id: 6}],
	])('forgets everything on %s', async (_name, change) => {
		const {nearIds, hintTasks, hintIds, dismissHint} = await mountNearby()
		moveTo(0)
		await flushPromises()
		dismissHint()

		change()
		expect(nearIds()).toEqual([])
		expect(hintTasks.value).toEqual([])
		// A fix that was already on its way
		moveTo(0)
		await flushPromises()
		expect(nearIds()).toEqual([])

		auth.info = {id: 6}
		auth.authUser = true
		usePosition().setEnabled(true)
		expect(nearIds()).toEqual([])
		moveTo(0)
		await flushPromises()
		// Neither the dismissal nor the order of the other session is left.
		expect(hintIds()).toEqual([1])
	})
})
