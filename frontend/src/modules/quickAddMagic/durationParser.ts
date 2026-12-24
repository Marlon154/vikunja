import {DURATION_BODY, parseDuration} from '@/helpers/time/taskDuration'
import {findGermanDuration} from './german/durations'
import {DEFAULT_LANGUAGES, inParsingOrder, type QuickAddLanguage} from './languages'
import {NUMBER_WORDS, numberWordsRegexGroup} from './numberWords'
import {withSeparators} from './textCleanup'
import type {TextRange} from './types'

export interface durationParsedResult {
	textWithoutMatched: string,
	// Seconds.
	duration: number | null,
	range?: TextRange,
}

const WORDS: Record<string, number> = {
	'half an hour': 30 * 60,
	'an hour': 60 * 60,
	'an hour and a half': 90 * 60,
}
// Longest first, so "an hour and a half" is not read as "an hour".
const words = Object.keys(WORDS).sort((a, b) => b.length - a.length).join('|')
const counted = `${numberWordsRegexGroup} (?:hours?|minutes?)`

// "for 2h", "for 45 min", "for two hours", "for an hour". Like the other phrases, it starts the
// text or follows a space, and ends the text or is followed by a space.
const DURATION_REGEX = new RegExp(`(^| )for (${words}|${counted}|${DURATION_BODY})(?=$| )`, 'i')
const NUMBER_WORD_REGEX = new RegExp(`^${numberWordsRegexGroup}\\b`, 'i')

function toSeconds(body: string): number | null {
	const lower = body.toLowerCase()
	if (WORDS[lower] !== undefined) {
		return WORDS[lower]
	}
	const digits = lower.replace(NUMBER_WORD_REGEX, word => String(NUMBER_WORDS[word]))
	return parseDuration(digits, {needsUnit: true})
}

type FoundDuration = TextRange & {seconds: number}

function findEnglishDuration(text: string): FoundDuration | null {
	const match = DURATION_REGEX.exec(text)
	const seconds = match ? toSeconds(match[2]) : null
	return match === null || !seconds
		? null
		: {from: match.index + match[1].length, to: match.index + match[0].length, seconds}
}

const FINDERS: Record<QuickAddLanguage, (text: string) => FoundDuration | null> = {
	en: findEnglishDuration,
	de: findGermanDuration,
}

export const getDuration = (
	text: string,
	languages: readonly QuickAddLanguage[] = DEFAULT_LANGUAGES,
): durationParsedResult => {
	for (const language of inParsingOrder(languages)) {
		const found = FINDERS[language](text)
		if (found !== null) {
			const cut = withSeparators(text, found)
			return {
				textWithoutMatched: text.slice(0, cut.from) + text.slice(cut.to),
				duration: found.seconds,
				range: found,
			}
		}
	}
	return {
		textWithoutMatched: text,
		duration: null,
	}
}
