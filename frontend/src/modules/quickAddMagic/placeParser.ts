import {findKeywordItems} from './keywordParser'
import {DEFAULT_LANGUAGES, type QuickAddLanguage} from './languages'
import type {ParsedPlace} from './types'

export function findPlaces(
	text: string,
	languages: readonly QuickAddLanguage[] = DEFAULT_LANGUAGES,
): ParsedPlace[] {
	return findKeywordItems(text, languages)
		.filter(({keyword}) => keyword === 'place')
		.map(({name, raw}) => ({
			name,
			raw,
		}))
}
