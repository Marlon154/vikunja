import {GERMAN_PHRASES} from './german/phrases'
import {KEYWORD_WORDS} from './keywordParser'
import type {QuickAddLanguage} from './languages'

export interface PhraseCompletion {
	kind: 'date' | 'repeat' | 'duration' | 'keyword',
	phrase: string,
}

interface CountedPhrases {
	kind: PhraseCompletion['kind'],
	/** What the number follows. */
	words: string[],
	/** With the space before it, if any. Without a singular there is nothing to suggest for 1. */
	units: {one?: string, many: string}[],
}

/** What to suggest in a language. Its parsers have to understand every phrase. */
export interface LanguagePhrases {
	dates: string[],
	repeats: string[],
	counted: CountedPhrases[],
	/** Phrases start with these, but they are too common to suggest something for, like "die" for "Dienstag". */
	commonWords: string[],
	/** The words for the priorities 1 to 5. */
	priorities: string[],
	/** What the help shows, the simplest one first. */
	examples: {
		dates: string[],
		repeats: string[],
		durations: string[],
		/** The title of another task, for the relations. */
		task: string,
		/** Titles of places, one of them with a space. */
		places: string[],
	},
}

const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
const UNITS = ['hour', 'day', 'week', 'month', 'year'].map(unit => ({one: ` ${unit}`, many: ` ${unit}s`}))

const ENGLISH_PHRASES: LanguagePhrases = {
	dates: [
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
	],
	repeats: [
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
	],
	counted: [
		{
			kind: 'date',
			words: ['in'],
			units: UNITS,
		},
		{
			kind: 'repeat',
			words: ['every', 'each'],
			units: UNITS,
		},
		{
			kind: 'duration',
			words: ['for'],
			units: [{one: 'h', many: 'h'}, {one: ' min', many: ' min'}],
		},
	],
	commonWords: [],
	priorities: ['low', 'medium', 'high', 'urgent', 'do now'],
	examples: {
		dates: ['tomorrow', 'next monday at 9', 'Feb 17', 'in 3 days'],
		repeats: ['every week', 'every 2 months', 'every workday', 'every mon, wed and fri'],
		durations: ['for 2h', 'for 45 min', 'for 1h30'],
		task: 'Paint walls',
		places: ['Supermarket', 'Post office'],
	},
}

export const PHRASES: Record<QuickAddLanguage, LanguagePhrases> = {
	en: ENGLISH_PHRASES,
	de: GERMAN_PHRASES,
}

export interface Completion {
	/** What was typed of the phrases, in lower case. */
	fragment: string,
	phrases: PhraseCompletion[],
}

// A fragment this short matches too many ordinary words to be worth interrupting for.
const MIN_FRAGMENT = 3

/** How a phrase may be typed: "nächste" and "naechste". */
function spellings(phrase: string): string[] {
	const lower = phrase.toLowerCase()
	const withoutUmlauts = lower.replaceAll('ä', 'ae').replaceAll('ö', 'oe').replaceAll('ü', 'ue')
	return withoutUmlauts === lower ? [lower] : [lower, withoutUmlauts]
}

/** "in 3" and "every 2 w", where the unit is what is missing. */
function completeCounted(before: string, languages: readonly QuickAddLanguage[]): Completion | null {
	const match = before.match(/(?:^| )((\p{L}+) (\d+) ?(\p{L}*))$/u)
	if (match === null) {
		return null
	}
	const [, fragment, word, amount, begun] = match
	const perLanguage = languages.map(language => PHRASES[language].counted
		.filter(({words}) => words.some(candidate => spellings(candidate).includes(word)))
		.flatMap(({kind, words, units}) => {
			const own = words.find(candidate => spellings(candidate).includes(word))
			const phrases = units
				.filter(({many}) => many.trim().toLowerCase().startsWith(begun))
				.map(({one, many}) => amount === '1' ? one : many)
				.filter(unit => unit !== undefined)
				.map(unit => ({kind, phrase: `${own} ${amount}${unit}`}))
			// Two hours, but thirty minutes.
			return kind === 'duration' && Number(amount) >= 10 ? phrases.reverse() : phrases
		}))
		.filter(phrases => phrases.length > 0)
	// Without a unit every language that says "in" has all of its units to offer.
	const phrases = begun === '' ? perLanguage[0] ?? [] : perLanguage.flat()
	return phrases.length > 0 ? {fragment, phrases} : null
}

/** Phrases that start with the last words before the caret, as many of these as possible. */
function completeWords(before: string, languages: readonly QuickAddLanguage[]): Completion | null {
	let best: Completion | null = null
	// Of every language: "und" is the start of "under:", but in a German title it means "and".
	const commonWords = languages.flatMap(language => PHRASES[language].commonWords)
	for (const language of languages) {
		const {dates, repeats} = PHRASES[language]
		const {under, after, blocked, related} = KEYWORD_WORDS[language]
		const candidates: PhraseCompletion[] = [
			...dates.map(phrase => ({kind: 'date' as const, phrase})),
			...repeats.map(phrase => ({kind: 'repeat' as const, phrase})),
			...[under, after, blocked, related].map(word => ({kind: 'keyword' as const, phrase: `${word}:`})),
		]
		for (const candidate of candidates) {
			const fragment = longestFragment(before, candidate.phrase)
			if (fragment === '' || commonWords.some(word => spellings(word).includes(fragment.trimEnd()))) {
				continue
			}
			if (best === null || fragment.length > best.fragment.length) {
				best = {fragment, phrases: [candidate]}
			} else if (fragment.length === best.fragment.length) {
				best.phrases.push(candidate)
			}
		}
	}
	return best
}

function longestFragment(before: string, phrase: string): string {
	for (const spelling of spellings(phrase)) {
		for (let length = Math.min(spelling.length, before.length); length >= MIN_FRAGMENT; length--) {
			const start = before.length - length
			if (before.endsWith(spelling.slice(0, length)) && (start === 0 || before[start - 1] === ' ')) {
				return spelling.slice(0, length)
			}
		}
	}
	return ''
}

/** The phrases of these languages that complete what was typed before the caret. */
export function completePhrases(before: string, languages: readonly QuickAddLanguage[]): Completion | null {
	const lower = before.toLowerCase()
	const completion = completeCounted(lower, languages) ?? completeWords(lower, languages)
	// A phrase that is typed out has nothing left to complete, so it must not hold on to the arrow keys and Tab.
	const isTypedOut = completion?.phrases.some(({phrase}) => spellings(phrase).includes(completion.fragment))
	return isTypedOut ? null : completion
}

