import {REPEAT_UNITS} from '@/helpers/repeat'
import {GERMAN_REPEATS} from './german/repeats'
import {DEFAULT_LANGUAGES, inParsingOrder, type QuickAddLanguage} from './languages'
import type {ParsedRepeat, RepeatPattern, repeatParsedResult} from './types'
import {numberWordsRegexGroup, parseAmount} from './numberWords'
import {withSeparators} from './textCleanup'

const DAY_NUMBERS: Record<string, number> = {
	sunday: 0,
	sun: 0,
	monday: 1,
	mon: 1,
	tuesday: 2,
	tues: 2,
	tue: 2,
	wednesday: 3,
	wed: 3,
	thursday: 4,
	thurs: 4,
	thu: 4,
	friday: 5,
	fri: 5,
	saturday: 6,
	sat: 6,
}

// Longest names first, so "tuesday" is not read as "tue".
const dayName = `(?:${Object.keys(DAY_NUMBERS).sort((a, b) => b.length - a.length).join('|')})`
// "monday", "mon and thu", "mon, wed and fri", "mon & fri"
const dayList = `${dayName}(?:(?:, and |, | and | & )${dayName})*`
const amount = `(?:([0-9]+|${numberWordsRegexGroup}) )?`
const every = '(?:every|each)'
const workdays = '(?:workdays|weekdays)'
const workday = '(?:workday|weekday|work day|business day)'

// A phrase starts the text or follows a space, and ends the text or is followed by a space.
const phrase = (body: string) => new RegExp(`(^| )(?:${body})(?=$| )`, 'gi')

function parseDays(text: string): number {
	let days = 0
	for (const [name] of text.toLowerCase().matchAll(new RegExp(`\\b${dayName}\\b`, 'g'))) {
		days |= 1 << DAY_NUMBERS[name]
	}
	return days
}

const UNITS: Record<string, ParsedRepeat['unit']> = {
	hour: REPEAT_UNITS.Hour,
	day: REPEAT_UNITS.Day,
	week: REPEAT_UNITS.Week,
	month: REPEAT_UNITS.Month,
	year: REPEAT_UNITS.Year,
}

const WORDS: Record<string, Omit<ParsedRepeat, 'weekdays'>> = {
	hourly: {unit: REPEAT_UNITS.Hour, interval: 1},
	daily: {unit: REPEAT_UNITS.Day, interval: 1},
	weekly: {unit: REPEAT_UNITS.Week, interval: 1},
	monthly: {unit: REPEAT_UNITS.Month, interval: 1},
	yearly: {unit: REPEAT_UNITS.Year, interval: 1},
	annually: {unit: REPEAT_UNITS.Year, interval: 1},
	biennially: {unit: REPEAT_UNITS.Year, interval: 2},
	biannually: {unit: REPEAT_UNITS.Month, interval: 6},
	semiannually: {unit: REPEAT_UNITS.Month, interval: 6},
}

// The first pattern that matches wins, so longer phrases come first:
// "every 2 weeks on monday" must not stop at "every 2 weeks".
const ENGLISH_REPEATS: RepeatPattern[] = [
	{
		// "every 2 weeks on mon and thu", "weekly on workdays"
		regex: phrase(`(?:${every} ${amount}weeks?|weekly) on (${workdays}|${dayList})`),
		repeat: match => ({
			unit: REPEAT_UNITS.Weekday,
			interval: match[2] ? parseAmount(match[2]) : 1,
			weekdays: parseDays(match[3]),
		}),
	},
	{
		// "every monday", "every mon, wed and fri"
		regex: phrase(`${every} (${dayList})`),
		repeat: match => ({unit: REPEAT_UNITS.Weekday, interval: 1, weekdays: parseDays(match[2])}),
	},
	{
		// No days of its own: the task follows its creator's work week.
		regex: phrase(`${every} ${workday}|on ${workdays}`),
		repeat: () => ({unit: REPEAT_UNITS.Weekday, interval: 1, weekdays: 0}),
	},
	{
		regex: phrase(`${every} ${amount}(hour|day|week|month|year)s?`),
		repeat: match => ({
			unit: UNITS[match[3].toLowerCase()],
			interval: match[2] ? parseAmount(match[2]) : 1,
			weekdays: 0,
		}),
	},
	{
		regex: phrase(Object.keys(WORDS).join('|')),
		repeat: match => ({...WORDS[match[0].trim().toLowerCase()], weekdays: 0}),
	},
]

const PATTERNS: Record<QuickAddLanguage, RepeatPattern[]> = {
	en: ENGLISH_REPEATS,
	de: GERMAN_REPEATS,
}

export const getRepeats = (
	text: string,
	languages: readonly QuickAddLanguage[] = DEFAULT_LANGUAGES,
): repeatParsedResult => {
	for (const {regex, repeat} of inParsingOrder(languages).flatMap(language => PATTERNS[language])) {
		for (const match of text.matchAll(regex)) {
			const repeats = repeat(match)
			if (repeats === null) continue

			const range = {
				from: match.index + (match[0].startsWith(' ') ? 1 : 0),
				to: match.index + match[0].length,
			}
			const cut = withSeparators(text, range)
			return {
				textWithoutMatched: text.slice(0, cut.from) + text.slice(cut.to),
				repeats,
				range,
			}
		}
	}

	return {
		textWithoutMatched: text,
		repeats: null,
	}
}
