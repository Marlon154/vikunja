import {keywordItemAtCaret, looseKeywordItemAtCaret, type RelationKeyword} from './keywordParser'
import {completePhrases, type PhraseCompletion} from './phrases'
import {PREFIX_KINDS, toSyntax, type PrefixesInput} from './prefixes'
import {escapeRegExp} from './textCleanup'
import type {QuickAddTokenKind} from './types'

export interface ActiveToken {
	kind: QuickAddTokenKind,
	/** What was typed after the prefix and any opening quote, up to the caret. */
	query: string,
	/** The range a picked suggestion replaces: prefix, quotes and the rest of the word after the caret. */
	from: number,
	to: number,
	prefix: string,
	quote: '"' | '\'' | '',
	/** Dates, repeats, durations and keywords only: the phrases that complete what was typed. */
	phrases: PhraseCompletion[],
	/** Relations only. */
	keyword?: RelationKeyword,
}

/** Without a closing quote only the word at the caret is replaced, never the rest of the line. */
function restOfItem(after: string, quote: string): string {
	const closing = quote === '' ? -1 : after.indexOf(quote)
	return closing === -1 ? after.match(/^[^ ]*/)?.[0] ?? '' : after.slice(0, closing + 1)
}

function lineAt(text: string, caret: number) {
	const start = text.lastIndexOf('\n', caret - 1) + 1
	const end = text.indexOf('\n', caret)
	return {
		start,
		before: text.slice(start, caret),
		after: text.slice(caret, end === -1 ? text.length : end),
	}
}

/**
 * The quick add token the caret is in, if suggestions make sense there: a prefix item being typed,
 * or the start of a date, repeat or duration phrase or of a relation's keyword.
 */
export function getActiveToken(text: string, caret: number, prefixesInput: PrefixesInput): ActiveToken | null {
	const prefixes = toSyntax(prefixesInput)
	if (prefixes === undefined) {
		return null
	}

	const {before, after} = lineAt(text, caret)

	const keywordItem = keywordItemAtCaret(before, prefixes.languages)
	if (keywordItem) {
		const {keyword, prefix, quote, query} = keywordItem
		return {
			...(keyword === 'place' ? {kind: 'place'} : {kind: 'relation', keyword}),
			query,
			from: caret - query.length - quote.length - prefix.length,
			to: caret + restOfItem(after, quote).length,
			prefix,
			quote,
			phrases: [],
		}
	}

	const characters = PREFIX_KINDS.map(kind => escapeRegExp(prefixes[kind])).join('|')
	const kindOf = (prefix: string) => PREFIX_KINDS.find(kind => prefixes[kind] === prefix)!

	const quoted = before.match(new RegExp(`(?:^| )(${characters})(["'])([^"']*)$`))
	if (quoted) {
		const [, prefix, quote, query] = quoted
		return {
			kind: kindOf(prefix),
			query,
			from: caret - query.length - quote.length - prefix.length,
			to: caret + restOfItem(after, quote).length,
			prefix,
			quote: quote as '"' | '\'',
			phrases: [],
		}
	}

	const plain = before.match(new RegExp(`(?:^| )(${characters})([^ "']*)$`))
	if (plain) {
		const [, prefix, query] = plain
		const rest = after.match(/^[^ ]*/)?.[0] ?? ''
		return {
			kind: kindOf(prefix),
			query,
			from: caret - query.length - prefix.length,
			to: caret + rest.length,
			prefix,
			quote: '',
			phrases: [],
		}
	}

	const rest = after.match(/^[^ ]*/)?.[0] ?? ''
	// Mid-word, the fragment is not where the word ends: "tom|orrow" should not suggest.
	if (rest !== '') {
		return null
	}
	const completion = completePhrases(before, prefixes.languages)
	if (completion === null) {
		return null
	}
	return {
		kind: completion.phrases[0].kind,
		query: completion.fragment,
		from: caret - completion.fragment.length,
		to: caret,
		prefix: '',
		quote: '',
		phrases: completion.phrases,
	}
}

/**
 * The relation the caret may be in if its name goes on past a space, like "after:Buy pa" or "after: buy".
 * Quick add ends an unquoted name at the space, so this only is one if a task has such a name.
 */
export function getLooseRelationToken(text: string, caret: number, prefixesInput: PrefixesInput): ActiveToken | null {
	const prefixes = toSyntax(prefixesInput)
	if (prefixes === undefined) {
		return null
	}
	const {start, before, after} = lineAt(text, caret)
	const item = looseKeywordItemAtCaret(before, prefixes.languages)
	if (item === null || item.keyword === 'place') {
		return null
	}
	const {keyword, prefix, quote, query, from} = item
	return {
		kind: 'relation',
		keyword,
		query,
		from: start + from,
		to: caret + restOfItem(after, quote).length,
		prefix,
		quote,
		phrases: [],
	}
}

/** The text that replaces a token when a suggestion is picked. Names with spaces get quoted. */
export function formatTokenValue(token: Pick<ActiveToken, 'prefix' | 'quote'>, value: string): string {
	if (token.prefix === '') {
		return value
	}
	const quote = token.quote !== ''
		? token.quote
		: /\s/.test(value) ? (value.includes('"') ? '\'' : '"') : ''
	return `${token.prefix}${quote}${value}${quote}`
}
