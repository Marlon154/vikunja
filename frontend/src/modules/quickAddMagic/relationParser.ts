import {RELATION_KIND, type IRelationKind} from '@/types/IRelationKind'
import {findKeywordItems, type RelationKeyword} from './keywordParser'
import type {ParsedRelation} from './types'

/** What the other task is to the new one. */
export const RELATION_KEYWORDS: Record<RelationKeyword, IRelationKind> = {
	under: RELATION_KIND.PARENTTASK,
	after: RELATION_KIND.FOLLOWS,
	blocked: RELATION_KIND.BLOCKED,
	related: RELATION_KIND.RELATED,
}

export function findRelations(text: string): ParsedRelation[] {
	return findKeywordItems(text).flatMap(({keyword, name, raw}) => keyword === 'place'
		? []
		: [{
			kind: RELATION_KEYWORDS[keyword],
			name,
			raw,
		}])
}
