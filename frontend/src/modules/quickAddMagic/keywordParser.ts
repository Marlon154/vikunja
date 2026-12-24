export type RelationKeyword = 'under' | 'after' | 'blocked' | 'related'
export type Keyword = RelationKeyword | 'place'

// Not localized, like the phrases for dates.
const KEYWORDS: readonly Keyword[] = ['under', 'after', 'blocked', 'related', 'place']

// One pass for all keywords, so a quoted name can hold another keyword without it being picked up.
const PREFIX = `((?:${KEYWORDS.join('|')}):)`
const ITEM_REGEX = new RegExp(`(^| )${PREFIX}("[^"]+"|'[^']+'|[^ "'][^ ]*)(?=$| )`, 'gi')
const QUOTED_AT_CARET = new RegExp(`(?:^| )${PREFIX}(["'])((?:(?!\\2).)*)$`, 'i')
const PLAIN_AT_CARET = new RegExp(`(?:^| )${PREFIX}((?:[^ "'][^ ]*)?)$`, 'i')

export interface KeywordItem {
	keyword: Keyword,
	name: string,
	/** As typed, to put it back when nothing has that name. */
	raw: string,
	from: number,
	to: number,
}

const keywordOf = (prefix: string) => prefix.slice(0, -1).toLowerCase() as Keyword

export function findKeywordItems(text: string): KeywordItem[] {
	return [...text.matchAll(ITEM_REGEX)].map(match => {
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

export function withoutKeywordItems(text: string): string {
	return text.replace(ITEM_REGEX, '').trimStart()
}

export interface KeywordAtCaret {
	keyword: Keyword,
	prefix: string,
	quote: '"' | '\'' | '',
	query: string,
}

/** The keyword item being typed right before the caret. */
export function keywordItemAtCaret(before: string): KeywordAtCaret | null {
	const quoted = before.match(QUOTED_AT_CARET)
	if (quoted) {
		return {
			keyword: keywordOf(quoted[1]),
			prefix: quoted[1],
			quote: quoted[2] as '"' | '\'',
			query: quoted[3],
		}
	}
	const plain = before.match(PLAIN_AT_CARET)
	return plain && {
		keyword: keywordOf(plain[1]),
		prefix: plain[1],
		quote: '',
		query: plain[2],
	}
}
