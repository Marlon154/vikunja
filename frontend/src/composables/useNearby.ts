import {computed, nextTick, shallowRef, watch} from 'vue'
import {useQuery, useQueryClient} from '@tanstack/vue-query'
import {createSharedComposable} from '@vueuse/core'

import type {PlaceResponse} from '@/client/queries/places'
import {allTasksQuery, taskKeys, type TaskFilterParams, type TaskResponse} from '@/client/queries/tasks'
import {usePlaces} from '@/composables/usePlaces'
import {usePosition} from '@/composables/usePosition'
import {distanceInMeters, isNearSpot, type DevicePosition} from '@/helpers/geo'
import {useAuthStore} from '@/stores/auth'

export type PlaceWithDistance = {
	place: PlaceResponse
	/** Metres to its closest spot */
	distance: number
}

export type NearbyPlace = PlaceWithDistance & {
	/** Tasks at the place. Those ticked off meanwhile stay until the next load. */
	tasks: TaskResponse[]
}

// Has to be more than the 100 m the accuracy can add when arriving, or a better fix alone would mean leaving.
const LEAVE_MARGIN = 150
// A rough fix from the wifi does not show that the user has left.
const MAX_LEAVE_ACCURACY = 1000
// Places keep their order while the position only jitters.
const SORT_AGAIN_AFTER = 50

const FILTER_START = 'places in '

// Only ids: the position must never become part of a query key or a request.
function tasksAtPlaces(placeIds: readonly number[]): TaskFilterParams {
	return {
		sort_by: ['due_date', 'priority', 'id'],
		order_by: ['asc', 'desc', 'desc'],
		filter: `${FILTER_START}${placeIds.join(', ')} && done = false`,
		expand: ['comment_count', 'is_unread'],
	}
}

function hasLeft(position: DevicePosition, {spots}: PlaceResponse): boolean {
	const margin = LEAVE_MARGIN + Math.min(Math.max(position.accuracy || 0, 0), MAX_LEAVE_ACCURACY)
	return spots.every(spot => distanceInMeters(position, spot) > spot.radius + margin)
}

const isAtPlace = (task: TaskResponse, placeId: number) => task.places.some(({id}) => id === placeId)

/**
 * The places near the user and the open tasks there. The comparison happens on this device, and
 * there is no request unless a place is near.
 */
export const useNearby = createSharedComposable(() => {
	const authStore = useAuthStore()
	const client = useQueryClient()
	const {isEnabled, position} = usePosition()
	const {
		places,
		isLoaded: hasPlaces,
		isPending: arePlacesPending,
		isPaused: arePlacesPaused,
		isFetching: arePlacesFetching,
		error: placesError,
		refetch: refetchPlaces,
	} = usePlaces()

	const placesWithPosition = computed(() => places.value.filter(({spots}) => spots.length > 0))
	const placesByDistance = computed<PlaceWithDistance[]>(() => {
		const from = position.value
		if (!from) return []
		return placesWithPosition.value
			.map(place => ({
				place,
				distance: Math.min(...place.spots.map(spot => distanceInMeters(from, spot))),
			}))
			.sort((a, b) => a.distance - b.distance)
	})

	// Both outlive a lost position: it does not mean that the user has left.
	const nearIds = shallowRef<readonly number[]>([])
	const dismissedIds = shallowRef<ReadonlySet<number>>(new Set())
	let sortedAt: DevicePosition | null = null

	watch([position, placesWithPosition, hasPlaces], () => {
		const current = position.value
		if (!current || !hasPlaces.value) return
		const ids = placesByDistance.value
			.filter(({place}) => nearIds.value.includes(place.id)
				? !hasLeft(current, place)
				: place.spots.some(spot => isNearSpot(current, spot)))
			.map(({place}) => place.id)

		const isSameSet = ids.length === nearIds.value.length && ids.every(id => nearIds.value.includes(id))
		if (!isSameSet || !sortedAt || distanceInMeters(sortedAt, current) > SORT_AGAIN_AFTER) {
			nearIds.value = ids
			sortedAt = current
		}
		if ([...dismissedIds.value].some(id => !ids.includes(id))) {
			dismissedIds.value = new Set([...dismissedIds.value].filter(id => ids.includes(id)))
		}
	}, {
		immediate: true,
		flush: 'sync',
	})

	const isActive = computed(() => isEnabled.value && position.value !== null && nearIds.value.length > 0)
	const query = useQuery(computed(() => ({
		// Sorted, so another order of the same places is not another query.
		...allTasksQuery({params: tasksAtPlaces([...nearIds.value].sort((a, b) => a - b))}),
		enabled: isActive.value,
		// Not with the week that saved queries stay in memory.
		gcTime: 5 * 60 * 1000,
		meta: {
			// The page shows the error. The banner has nothing to show without tasks.
			handlesError: true,
			// The filter names the places the user is near, so the saved cache would record where the user was.
			persist: false,
		},
	})))

	// Keeps the tasks of the places which stay near while another one is loaded.
	const tasks = shallowRef<TaskResponse[]>([])
	watch(() => isActive.value ? query.data.value : null, loaded => {
		if (loaded !== undefined) tasks.value = loaded ?? []
	}, {
		immediate: true,
		flush: 'sync',
	})

	const nearbyPlaces = computed<NearbyPlace[]>(() => isActive.value
		? nearIds.value.flatMap(id => {
			const near = placesByDistance.value.find(({place}) => place.id === id)
			return near
				? [{
					...near,
					tasks: tasks.value.filter(task => isAtPlace(task, id)),
				}]
				: []
		})
		: [])

	const hintPlaces = computed(() => nearbyPlaces.value
		.filter(({place, tasks}) => !dismissedIds.value.has(place.id) && tasks.some(({done}) => !done)))
	// From the flat list, so a task at two of the places counts once.
	const hintTasks = computed(() => tasks.value
		.filter(task => !task.done && hintPlaces.value.some(({place}) => isAtPlace(task, place.id))))

	/** Hides the hint for the places it shows until the user has left them. */
	function dismissHint() {
		dismissedIds.value = new Set([
			...dismissedIds.value,
			...hintPlaces.value.map(({place}) => place.id),
		])
	}

	/** Mutations only mark task lists as stale, so whoever shows the tasks asks for the current ones. */
	function refreshTasks() {
		if (isActive.value && query.isStale.value) void query.refetch()
	}

	watch(() => isEnabled.value ? authStore.info?.id : null, async (_user, previousUser) => {
		if (previousUser === null) return
		nearIds.value = []
		dismissedIds.value = new Set()
		sortedAt = null
		// The filters still tell at which places the user was.
		await nextTick()
		client.removeQueries({
			queryKey: taskKeys.allLists,
			type: 'inactive',
			predicate: ({queryKey}) => taskKeys.paramsOf(queryKey)?.filter?.startsWith(FILTER_START) ?? false,
		})
	}, {flush: 'sync'})

	return {
		/** Whether any place could ever be near. Null while the places load. */
		hasPlacesWithPosition: computed(() => hasPlaces.value ? placesWithPosition.value.length > 0 : null),
		isLoadingPlaces: computed(() => arePlacesPending.value && !arePlacesPaused.value),
		/** There are no places to compare with, because loading failed or there is no connection. */
		arePlacesUnavailable: computed(() => authStore.authUser && !hasPlaces.value && !arePlacesFetching.value),
		placesError,
		refreshPlaces: () => void refetchPlaces(),
		placesByDistance,
		nearbyPlaces,
		isLoadingTasks: computed(() => isActive.value && query.isPending.value && !query.isPaused.value),
		/** Loading failed or there is no connection. */
		areTasksUnavailable: computed(() => isActive.value && !query.data.value && !query.isFetching.value),
		tasksError: query.error,
		refreshTasks,
		hintPlaces,
		hintTasks,
		dismissHint,
	}
})
