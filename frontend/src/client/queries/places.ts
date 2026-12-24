import {queryOptions, useMutation, type QueryClient} from '@tanstack/vue-query'

import {
	placesCreate,
	placesDelete,
	placesList,
	placesSearch,
	placesUpdate,
} from '@/client/generated'
import type {Place, PlaceSearchResult, PlaceSpot, PlaceWritable} from '@/client/generated'
import {ApiError} from '@/client/problem'
import {queryClient} from '@/client/queryClient'
import {isValidCoordinates} from '@/helpers/geo'
import {DEFAULT_SPOT_RADIUS, sortTaskPlaces} from '@/helpers/places'
import {i18n} from '@/i18n'

import {contextMutationOptions} from './contextMutation'
import {fetchAllPages} from './fetchAllPages'
import {useSecretMutation} from './secretMutation'
import {invalidateTaskMembership, patchPlaceInTasks} from './taskCache'
import {taskKeys} from './tasks'

export type PlaceResponse = Omit<Place,
	'id' |
	'title' |
	'spots'
> & {
	id: number
	title: string
	spots: Required<PlaceSpot>[]
}

export type PlaceInput = {
	title: string
	spots: PlaceSpot[]
}

// Never key anything by a position or an address: keys end up in the saved cache.
export const placeKeys = {
	all: ['places'] as const,
	list: () => [...placeKeys.all, 'list'] as const,
}

export function normalizePlace(place: Place): PlaceResponse {
	if (typeof place.id !== 'number') {
		throw new Error('Place response is missing an id')
	}

	return {
		...place,
		id: place.id,
		title: place.title ?? '',
		spots: (place.spots ?? []).map(spot => ({
			address: spot.address ?? '',
			latitude: spot.latitude,
			longitude: spot.longitude,
			radius: spot.radius || DEFAULT_SPOT_RADIUS,
		})),
	}
}

export function placesQuery() {
	return queryOptions({
		queryKey: placeKeys.list(),
		queryFn: async ({client, signal}): Promise<PlaceResponse[]> => {
			try {
				const places = await fetchAllPages(async page => (await placesList({
					query: {page},
					signal,
				})).data)
				return sortTaskPlaces(places.map(normalizePlace))
			} catch (e) {
				// A server without the places routes. With saved places at hand it is some other failure.
				const isUnsupported = e instanceof ApiError && e.status === 404
				if (isUnsupported && !client.getQueryData<PlaceResponse[]>(placeKeys.list())?.length) return []
				throw e
			}
		},
		staleTime: 5 * 60 * 1000,
	})
}

export function ensurePlaces(): Promise<PlaceResponse[]> {
	return queryClient.ensureQueryData(placesQuery())
}

export function refreshPlaces(): Promise<PlaceResponse[]> {
	return queryClient.fetchQuery({...placesQuery(), staleTime: 0})
}

export function getPlaceById(places: readonly PlaceResponse[], id: number): PlaceResponse | undefined {
	return places.find(place => place.id === id)
}

/** Titles are not unique, so there can be more than one. */
export function getPlacesByExactTitle(places: readonly PlaceResponse[], title: string): PlaceResponse[] {
	const wanted = title.trim().toLowerCase()
	return places.filter(place => place.title.toLowerCase() === wanted)
}

export function filterPlacesByQuery(
	places: readonly PlaceResponse[],
	hidden: readonly {id?: number}[],
	query: string,
): PlaceResponse[] {
	const hiddenIds = new Set(hidden.map(({id}) => id))
	const wanted = query.trim().toLowerCase()
	return places.filter(place => !hiddenIds.has(place.id) && place.title.toLowerCase().includes(wanted))
}

function placeBody({title, spots}: PlaceInput): PlaceWritable {
	return {
		title,
		spots: spots.map(({address, latitude, longitude, radius}) => ({
			address: address ?? '',
			latitude,
			longitude,
			// The API refuses 0 and fills in the default when the radius is missing.
			...(radius ? {radius} : {}),
		})),
	}
}

function replaceCachedPlace(client: QueryClient, place: PlaceResponse) {
	client.setQueryData<PlaceResponse[]>(placeKeys.list(), current => current && sortTaskPlaces([
		...current.filter(({id}) => id !== place.id),
		place,
	]))
}

export function createPlaceMutationOptions() {
	return contextMutationOptions({
		mutationFn: async (input: PlaceInput) => normalizePlace((await placesCreate({body: placeBody(input)})).data),
		onSuccess: (created, _input, client) => replaceCachedPlace(client, created),
		onSettled: (_input, client) => client.invalidateQueries({queryKey: placeKeys.list()}),
		successMessage: () => i18n.global.t('place.create.success'),
	})
}

export function updatePlaceMutationOptions() {
	return contextMutationOptions({
		mutationFn: async ({id, ...input}: PlaceInput & {id: number}) => normalizePlace((await placesUpdate({
			path: {id},
			body: placeBody(input),
		})).data),
		onSuccess: (updated, _input, client) => {
			replaceCachedPlace(client, updated)
			patchPlaceInTasks(client, updated.id, updated.title)
		},
		// A task loaded while the request ran may still carry the old title.
		onSettled: (_input, client) => Promise.all([
			client.invalidateQueries({queryKey: placeKeys.list()}),
			invalidateTaskMembership(client),
			client.invalidateQueries({
				queryKey: taskKeys.details,
				refetchType: 'none',
			}),
		]),
		successMessage: () => i18n.global.t('place.edit.success'),
	})
}

export function deletePlaceMutationOptions() {
	return contextMutationOptions({
		mutationFn: async (id: number) => {
			await placesDelete({path: {id}})
		},
		onSuccess: (_data, id, client) => {
			client.setQueryData<PlaceResponse[]>(placeKeys.list(), current => current?.filter(place => place.id !== id))
			patchPlaceInTasks(client, id, null)
		},
		// Lists filtered by the place lose their tasks.
		onSettled: (_id, client) => Promise.all([
			client.invalidateQueries({queryKey: placeKeys.list()}),
			invalidateTaskMembership(client, undefined, 'active'),
			client.invalidateQueries({
				queryKey: taskKeys.details,
				refetchType: 'none',
			}),
		]),
		successMessage: () => i18n.global.t('place.delete.success'),
	})
}

// A mutation, not a query: the address must not become part of a query key.
export function searchAddressMutationOptions() {
	return contextMutationOptions({
		mutationFn: async (query: string): Promise<Required<PlaceSearchResult>[]> =>
			((await placesSearch({body: {query}})).data.results ?? []).flatMap(({
				address = '',
				latitude = NaN,
				longitude = NaN,
			}) => isValidCoordinates({latitude, longitude})
				? [{
					address,
					latitude,
					longitude,
				}]
				: []),
		// PlaceSpotFields shows the error next to the field.
		toastError: () => false,
	})
}

export function useCreatePlaceMutation() {
	return useMutation(createPlaceMutationOptions())
}

export function useUpdatePlaceMutation() {
	return useMutation(updatePlaceMutationOptions())
}

export function useDeletePlaceMutation() {
	return useMutation(deletePlaceMutationOptions())
}

export function useSearchAddressMutation() {
	return useSecretMutation(searchAddressMutationOptions())
}
