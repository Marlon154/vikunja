import {getPlaceById, getPlacesByExactTitle, type PlaceResponse} from '@/client/queries/places'

/**
 * The places quick add can mean by `name`. More than one share the title, so none of them is meant for sure.
 * An id comes first, which leaves every place a value that leads to it.
 */
export function findNamedPlaces(places: readonly PlaceResponse[], name: string): PlaceResponse[] {
	const byId = /^\d+$/.test(name) ? getPlaceById(places, Number(name)) : undefined
	return byId ? [byId] : getPlacesByExactTitle(places, name)
}

export function findNamedPlace(places: readonly PlaceResponse[], name: string): PlaceResponse | undefined {
	const found = findNamedPlaces(places, name)
	return found.length === 1 ? found[0] : undefined
}
