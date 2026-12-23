import {RELATION_KIND, type IRelationKind} from '@/types/IRelationKind'
import {DEFAULT_LANGUAGES, QUICK_ADD_LANGUAGES, type QuickAddLanguage} from './languages'
import type {ParsedRelation} from './types'

export type RelationKeyword = 'under' | 'after' | 'blocked' | 'related'

/** What the other task is to the new one. */
export const RELATION_KEYWORDS: Record<RelationKeyword, IRelationKind> = {
	under: RELATION_KIND.PARENTTASK,
	after: RELATION_KIND.FOLLOWS,
	blocked: RELATION_KIND.BLOCKED,
	related: RELATION_KIND.RELATED,
}

/** What is typed before the colon. A word must mean the same in every language that has it. */
export const RELATION_WORDS: Record<QuickAddLanguage, Record<RelationKeyword, string>> = {
	en: {
		under: 'under',
		after: 'after',
		blocked: 'blocked',
		related: 'related',
	},
	de: {
		under: 'unter',
		after: 'nach',
		// "blockiert:" would read as this task blocking the other one.
		blocked: 'blockiert-von',
		related: 'verwandt',
	},
}

const KEYWORDS = new Map(QUICK_ADD_LANGUAGES.flatMap(language =>
	(Object.keys(RELATION_KEYWORDS) as RelationKeyword[])
		.map(keyword => [RELATION_WORDS[language][keyword], keyword] as const)))

/** Any keyword of these languages with its colon, in a group. Without a language that is nothing. */
function anyPrefix(languages: readonly QuickAddLanguage[]): string {
	const words = languages.flatMap(language => Object.values(RELATION_WORDS[language]))
	return `((?:${words.join('|') || '(?!)'}):)`
}

function relationRegex(languages: readonly QuickAddLanguage[]): RegExp {
	return new RegExp(`(^| )${anyPrefix(languages)}("[^"]+"|'[^']+'|[^ "'][^ ]*)(?=$| )`, 'gi')
}

export function keywordOf(prefix: string): RelationKeyword {
	return KEYWORDS.get(prefix.slice(0, -1).toLowerCase())!
}

export interface FoundRelation extends ParsedRelation {
	from: number,
	to: number,
}

export function findRelations(
	text: string,
	languages: readonly QuickAddLanguage[] = DEFAULT_LANGUAGES,
): FoundRelation[] {
	return [...text.matchAll(relationRegex(languages))].map(match => {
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

export function withoutRelations(text: string, languages: readonly QuickAddLanguage[]): string {
	return text.replace(relationRegex(languages), '').trimStart()
}

/** The relation being typed right before the caret. */
export function relationAtCaret(
	before: string,
	languages: readonly QuickAddLanguage[],
): {prefix: string, quote: '"' | '\'' | '', query: string} | null {
	const quoted = before.match(new RegExp(`(?:^| )${anyPrefix(languages)}(["'])((?:(?!\\2).)*)$`, 'i'))
	if (quoted) {
		return {
			prefix: quoted[1],
			quote: quoted[2] as '"' | '\'',
			query: quoted[3],
		}
	}
	const plain = before.match(new RegExp(`(?:^| )${anyPrefix(languages)}((?:[^ "'][^ ]*)?)$`, 'i'))
	return plain && {
		prefix: plain[1],
		quote: '',
		query: plain[2],
	}
}
