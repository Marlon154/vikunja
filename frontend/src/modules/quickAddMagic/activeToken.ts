import {keywordItemAtCaret, type RelationKeyword} from './keywordParser'
import {PREFIX_KINDS, toPrefixes, type PrefixesInput} from './prefixes'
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
	/** Dates, repeats and durations only: the phrases that complete what was typed. */
	phrases: PhraseCompletion[],
	/** Relations only. */
	keyword?: RelationKeyword,
}

export interface PhraseCompletion {
	kind: 'date' | 'repeat' | 'duration',
	phrase: string,
}

const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']

// Only phrases the English-only date parser understands.
export const DATE_PHRASES = [
	'today',
	'tonight',
	'tomorrow',
	'this weekend',
	'later this week',
	'next week',
	'later next week',
	'next month',
	'end of month',
	...WEEKDAYS,
	...WEEKDAYS.map(day => `next ${day}`),
]

export const REPEAT_PHRASES = [
	'every day',
	'every week',
	'every 2 weeks',
	'every month',
	'every year',
	'every workday',
	'daily',
	'weekly',
	'monthly',
	'yearly',
]

const DATE_UNITS = ['hours', 'days', 'weeks', 'months', 'years']

// A fragment this short matches too many ordinary words to be worth interrupting for.
const MIN_PHRASE_FRAGMENT = 3

function completePhrases(before: string): {fragment: string, phrases: PhraseCompletion[]} | null {
	const lower = before.toLowerCase()

	const counted = lower.match(/(?:^| )((every|each|in) (\d+) ?([a-z]*))$/)
	if (counted) {
		const [, fragment, word, amount, unit] = counted
		const kind = word === 'in' ? 'date' : 'repeat'
		const phrases = DATE_UNITS
			.filter(candidate => candidate.startsWith(unit))
			.map(candidate => ({kind, phrase: `${word} ${amount} ${amount === '1' ? candidate.slice(0, -1) : candidate}`}) as const)
		return withoutTyped(fragment, phrases)
	}

	// "for 2" could become two hours or two minutes; a bare "for" is too common a word to act on.
	const lasting = lower.match(/(?:^| )(for (\d+) ?([a-z]*))$/)
	if (lasting) {
		const [, fragment, amount, unit] = lasting
		const phrases = [`for ${amount}h`, `for ${amount} min`]
			.filter(phrase => phrase.replace(' min', 'min').startsWith(`for ${amount}${unit}`))
			.map(phrase => ({kind: 'duration', phrase}) as const)
		if (phrases.length > 0) {
			return withoutTyped(fragment, Number(amount) >= 10 ? phrases.reverse() : phrases)
		}
	}

	let best: {fragment: string, phrases: PhraseCompletion[]} | null = null
	const candidates: PhraseCompletion[] = [
		...DATE_PHRASES.map(phrase => ({kind: 'date' as const, phrase})),
		...REPEAT_PHRASES.map(phrase => ({kind: 'repeat' as const, phrase})),
	]
	for (const candidate of candidates) {
		const {phrase} = candidate
		for (let length = Math.min(phrase.length, lower.length); length >= MIN_PHRASE_FRAGMENT; length--) {
			const fragment = phrase.slice(0, length)
			const start = lower.length - length
			if (!lower.endsWith(fragment) || (start > 0 && lower[start - 1] !== ' ')) {
				continue
			}
			if (best === null || length > best.fragment.length) {
				best = {fragment, phrases: [candidate]}
			} else if (length === best.fragment.length && !best.phrases.some(found => found.phrase === phrase)) {
				best.phrases.push(candidate)
			}
			break
		}
	}
	return best === null ? null : withoutTyped(best.fragment, best.phrases)
}

/** A phrase that is typed out has nothing left to complete, so it must not hold on to the arrow keys and Tab. */
function withoutTyped(fragment: string, phrases: PhraseCompletion[]) {
	const open = phrases.filter(({phrase}) => phrase !== fragment)
	return open.length > 0 ? {fragment, phrases: open} : null
}

/** Without a closing quote only the word at the caret is replaced, never the rest of the line. */
function restOfItem(after: string, quote: string): string {
	const closing = quote === '' ? -1 : after.indexOf(quote)
	return closing === -1 ? after.match(/^[^ ]*/)?.[0] ?? '' : after.slice(0, closing + 1)
}

/**
 * The quick add token the caret is in, if suggestions make sense there: a prefix item being typed,
 * or the start of a date, repeat or duration phrase.
 */
export function getActiveToken(text: string, caret: number, prefixesInput: PrefixesInput): ActiveToken | null {
	const prefixes = toPrefixes(prefixesInput)
	if (prefixes === undefined) {
		return null
	}

	const lineStart = text.lastIndexOf('\n', caret - 1) + 1
	const lineEnd = text.indexOf('\n', caret)
	const before = text.slice(lineStart, caret)
	const after = text.slice(caret, lineEnd === -1 ? text.length : lineEnd)

	const keywordItem = keywordItemAtCaret(before)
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
	const completion = completePhrases(before)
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
