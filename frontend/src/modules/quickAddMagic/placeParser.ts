import {findKeywordItems} from './keywordParser'
import type {ParsedPlace} from './types'

export const PLACE_PREFIX = 'place:'

export function findPlaces(text: string): ParsedPlace[] {
	return findKeywordItems(text)
		.filter(({keyword}) => keyword === 'place')
		.map(({name, raw}) => ({
			name,
			raw,
		}))
}
