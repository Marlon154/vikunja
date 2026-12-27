import {computed} from 'vue'
import {useQuery} from '@tanstack/vue-query'

import {
	filterPlacesByQuery,
	getPlaceById,
	getPlacesByExactTitle,
	placesQuery,
} from '@/client/queries/places'
import {useAuthStore} from '@/stores/auth'

/** The user's own places. Always empty for link shares, which have no access to places. */
export function usePlaces() {
	const authStore = useAuthStore()
	const query = useQuery(computed(() => ({
		...placesQuery(),
		enabled: authStore.authUser,
	})))
	const places = computed(() => query.data.value ?? [])

	return {
		places,
		// A disabled query stays pending forever.
		isPending: computed(() => authStore.authUser && query.isPending.value),
		/** Unlike isSuccess, this stays true when loading the places again fails. */
		isLoaded: computed(() => query.data.value !== undefined),
		isFetching: query.isFetching,
		isPaused: query.isPaused,
		error: query.error,
		refetch: query.refetch,
		getPlaceById: (id: number) => getPlaceById(places.value, id),
		getPlacesByExactTitle: (title: string) => getPlacesByExactTitle(places.value, title),
		filterPlacesByQuery: (hidden: readonly {id?: number}[], value: string) =>
			filterPlacesByQuery(places.value, hidden, value),
	}
}
