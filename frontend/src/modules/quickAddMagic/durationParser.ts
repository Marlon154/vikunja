import {DURATION_BODY, parseDuration} from '@/helpers/time/taskDuration'
import {NUMBER_WORDS, numberWordsRegexGroup} from './numberWords'

export interface durationParsedResult {
	textWithoutMatched: string,
	// Seconds.
	duration: number | null,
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

export const getDuration = (text: string): durationParsedResult => {
	const match = DURATION_REGEX.exec(text)
	const duration = match ? toSeconds(match[2]) : null
	if (match === null || !duration) {
		return {
			textWithoutMatched: text,
			duration: null,
		}
	}

	return {
		textWithoutMatched: text.slice(0, match.index) + text.slice(match.index + match[0].length),
		duration,
	}
}
