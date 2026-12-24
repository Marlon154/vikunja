import type {TaskPlaceReference} from '@/client/generated'

export const DEFAULT_SPOT_RADIUS = 200
export const MIN_SPOT_RADIUS = 25
export const MAX_SPOT_RADIUS = 50_000
export const MAX_SPOTS_PER_PLACE = 50
export const MAX_PLACE_TITLE_LENGTH = 250
export const MAX_SPOT_ADDRESS_LENGTH = 500

// The order the API returns them in.
export function sortTaskPlaces<T extends Pick<TaskPlaceReference, 'id' | 'title'>>(places: readonly T[]): T[] {
	return [...places].sort((a, b) =>
		(a.title ?? '').localeCompare(b.title ?? '') || (a.id ?? 0) - (b.id ?? 0))
}
