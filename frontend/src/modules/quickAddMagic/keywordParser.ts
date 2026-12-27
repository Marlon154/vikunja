import {QUICK_ADD_LANGUAGES, type QuickAddLanguage} from './languages'

export type RelationKeyword = 'under' | 'after' | 'blocked' | 'related'
export type Keyword = RelationKeyword | 'place'

/** What is typed before the colon. A word must mean the same in every language that has it. */
export const KEYWORD_WORDS: Record<QuickAddLanguage, Record<Keyword, string>> = {
	en: {
		under: 'under',
		after: 'after',
		blocked: 'blocked',
		related: 'related',
		place: 'place',
	},
	de: {
		under: 'unter',
		after: 'nach',
		// "blockiert:" would read as this task blocking the other one.
		blocked: 'blockiert-von',
		related: 'verwandt',
		place: 'ort',
	},
}

const KEYWORDS = new Map(QUICK_ADD_LANGUAGES.flatMap(language =>
	(Object.entries(KEYWORD_WORDS[language]) as [Keyword, string][])
		.map(([keyword, word]) => [word, keyword] as const)))

export interface KeywordItem {
	keyword: Keyword,
	name: string,
	/** As typed, to put it back when nothing has that name. */
	raw: string,
	from: number,
	to: number,
}

/** Any keyword of these languages with its colon, in a group. Without a language that is nothing. */
function anyPrefix(languages: readonly QuickAddLanguage[]): string {
	const words = languages.flatMap(language => Object.values(KEYWORD_WORDS[language]))
	return `((?:${words.join('|') || '(?!)'}):)`
}

// One pass for all keywords, so a quoted name can hold another keyword without it being picked up.
function itemRegex(languages: readonly QuickAddLanguage[]): RegExp {
	return new RegExp(`(^| )${anyPrefix(languages)}("[^"]+"|'[^']+'|[^ "'][^ ]*)(?=$| )`, 'gi')
}

export function keywordOf(prefix: string): Keyword {
	return KEYWORDS.get(prefix.slice(0, -1).toLowerCase())!
}

export function findKeywordItems(text: string, languages: readonly QuickAddLanguage[]): KeywordItem[] {
	return [...text.matchAll(itemRegex(languages))].map(match => {
		const [, space, prefix, value] = match
		const from = match.index + space.length
		const raw = prefix + value
		return {
			keyword: keywordOf(prefix),
			name: /^["']/.test(value) ? value.slice(1, -1) : value,
			raw,
			from,
			to: from + raw.length,
		}
	})
}

export function withoutKeywordItems(text: string, languages: readonly QuickAddLanguage[]): string {
	return text.replace(itemRegex(languages), '').trimStart()
}

export interface KeywordAtCaret {
	keyword: Keyword,
	prefix: string,
	quote: '"' | '\'' | '',
	query: string,
}

/** The keyword item being typed right before the caret. */
export function keywordItemAtCaret(
	before: string,
	languages: readonly QuickAddLanguage[],
): KeywordAtCaret | null {
	const quoted = before.match(new RegExp(`(?:^| )${anyPrefix(languages)}(["'])((?:(?!\\2).)*)$`, 'i'))
	if (quoted) {
		return {
			keyword: keywordOf(quoted[1]),
			prefix: quoted[1],
			quote: quoted[2] as '"' | '\'',
			query: quoted[3],
		}
	}
	const plain = before.match(new RegExp(`(?:^| )${anyPrefix(languages)}((?:[^ "'][^ ]*)?)$`, 'i'))
	return plain && {
		keyword: keywordOf(plain[1]),
		prefix: plain[1],
		quote: '',
		query: plain[2],
	}
}

/** Like keywordItemAtCaret, but the name may follow a space and hold some: "after: buy", "after:Buy pa". */
export function looseKeywordItemAtCaret(
	before: string,
	languages: readonly QuickAddLanguage[],
): KeywordAtCaret & {from: number} | null {
	const name = '(?:(["\'])((?:(?!\\3).)*)|([^ "\'].*)?)'
	const match = before.match(new RegExp(`^((?:.* )?)${anyPrefix(languages)} ?${name}$`, 'i'))
	return match && {
		keyword: keywordOf(match[2]),
		prefix: match[2],
		quote: (match[3] ?? '') as KeywordAtCaret['quote'],
		query: match[4] ?? match[5] ?? '',
		from: match[1].length,
	}
}
