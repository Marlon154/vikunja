import type {PlaceSpot} from '@/client/generated'
import type {PlaceInput, PlaceResponse} from '@/client/queries/places'
import {formatCoordinates, parseCoordinates, type CoordinatesProblem} from '@/helpers/geo'
import {DEFAULT_SPOT_RADIUS, MAX_SPOT_RADIUS, MIN_SPOT_RADIUS} from '@/helpers/places'

export type SpotDraft = {
	/** Stable while spots are added and removed. */
	key: number
	address: string
	/** What the user typed or pasted. The coordinates are read from it, so both can't disagree. */
	positionText: string
	radius: number | ''
}

export type SpotErrors = {
	position: CoordinatesProblem | null
	radius: boolean
}

export type PlaceValidation = {
	/** null as long as something is wrong */
	input: PlaceInput | null
	isTitleMissing: boolean
	spotErrors: Map<number, SpotErrors>
}

let lastKey = 0

export function createSpotDraft(spot?: PlaceSpot): SpotDraft {
	return {
		key: ++lastKey,
		address: spot?.address ?? '',
		positionText: spot ? formatCoordinates(spot) : '',
		radius: spot?.radius || DEFAULT_SPOT_RADIUS,
	}
}

export function createSpotDrafts(place?: Pick<PlaceResponse, 'spots'> | null): SpotDraft[] {
	return place ? place.spots.map(createSpotDraft) : [createSpotDraft()]
}

function isRadiusValid(radius: SpotDraft['radius']): boolean {
	// Empty means the default.
	return radius === ''
		|| (Number.isInteger(radius) && radius >= MIN_SPOT_RADIUS && radius <= MAX_SPOT_RADIUS)
}

export function validatePlaceDraft(draftTitle: string, drafts: readonly SpotDraft[]): PlaceValidation {
	const title = draftTitle.trim()
	const spots: PlaceSpot[] = []
	const spotErrors: PlaceValidation['spotErrors'] = new Map()

	for (const {key, positionText, radius, ...draft} of drafts) {
		const address = draft.address.trim()
		// Left empty on purpose: a place does not need a spot.
		if (address === '' && positionText.trim() === '') continue

		const {coordinates, problem} = parseCoordinates(positionText)
		if (coordinates && isRadiusValid(radius)) {
			spots.push({
				...coordinates,
				address,
				...(radius === '' ? {} : {radius}),
			})
		} else {
			spotErrors.set(key, {
				position: problem,
				radius: !isRadiusValid(radius),
			})
		}
	}

	const isTitleMissing = title === ''
	return {
		input: isTitleMissing || spotErrors.size > 0
			? null
			: {
				title,
				spots,
			},
		isTitleMissing,
		spotErrors,
	}
}
