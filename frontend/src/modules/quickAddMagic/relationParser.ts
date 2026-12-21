import {RELATION_KIND, type IRelationKind} from '@/types/IRelationKind'
import type {ParsedRelation} from './types'

export type RelationKeyword = 'under' | 'after' | 'blocked' | 'related'

/** What the other task is to the new one. Not localized, like the phrases for dates. */
export const RELATION_KEYWORDS: Record<RelationKeyword, IRelationKind> = {
	under: RELATION_KIND.PARENTTASK,
	after: RELATION_KIND.FOLLOWS,
	blocked: RELATION_KIND.BLOCKED,
	related: RELATION_KIND.RELATED,
}

const PREFIX = `((?:${Object.keys(RELATION_KEYWORDS).join('|')}):)`
const RELATION_REGEX = new RegExp(`(^| )${PREFIX}("[^"]+"|'[^']+'|[^ "'][^ ]*)(?=$| )`, 'gi')
const QUOTED_AT_CARET = new RegExp(`(?:^| )${PREFIX}(["'])((?:(?!\\2).)*)$`, 'i')
const PLAIN_AT_CARET = new RegExp(`(?:^| )${PREFIX}((?:[^ "'][^ ]*)?)$`, 'i')

export function keywordOf(prefix: string): RelationKeyword {
	return prefix.slice(0, -1).toLowerCase() as RelationKeyword
}

export interface FoundRelation extends ParsedRelation {
	from: number,
	to: number,
}

export function findRelations(text: string): FoundRelation[] {
	return [...text.matchAll(RELATION_REGEX)].map(match => {
		const [, space, prefix, value] = match
		const from = match.index + space.length
		const raw = prefix + value
		return {
			kind: RELATION_KEYWORDS[keywordOf(prefix)],
			name: /^["']/.test(value) ? value.slice(1, -1) : value,
			raw,
			from,
			to: from + raw.length,
		}
	})
}

export function withoutRelations(text: string): string {
	return text.replace(RELATION_REGEX, '').trimStart()
}

/** The relation being typed right before the caret. */
export function relationAtCaret(before: string): {prefix: string, quote: '"' | '\'' | '', query: string} | null {
	const quoted = before.match(QUOTED_AT_CARET)
	if (quoted) {
		return {
			prefix: quoted[1],
			quote: quoted[2] as '"' | '\'',
			query: quoted[3],
		}
	}
	const plain = before.match(PLAIN_AT_CARET)
	return plain && {
		prefix: plain[1],
		quote: '',
		query: plain[2],
	}
}
