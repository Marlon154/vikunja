import {RELATION_KIND, type IRelationKind} from '@/types/IRelationKind'
import {findKeywordItems, type RelationKeyword} from './keywordParser'
import {DEFAULT_LANGUAGES, type QuickAddLanguage} from './languages'
import type {ParsedRelation} from './types'

/** What the other task is to the new one. */
export const RELATION_KEYWORDS: Record<RelationKeyword, IRelationKind> = {
	under: RELATION_KIND.PARENTTASK,
	after: RELATION_KIND.FOLLOWS,
	blocked: RELATION_KIND.BLOCKED,
	related: RELATION_KIND.RELATED,
}

export function findRelations(
	text: string,
	languages: readonly QuickAddLanguage[] = DEFAULT_LANGUAGES,
): ParsedRelation[] {
	return findKeywordItems(text, languages).flatMap(({keyword, name, raw}) => keyword === 'place'
		? []
		: [{
			kind: RELATION_KEYWORDS[keyword],
			name,
			raw,
		}])
}
