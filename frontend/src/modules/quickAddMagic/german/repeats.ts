import {REPEAT_UNITS} from '@/helpers/repeat'
import type {ParsedRepeat, RepeatPattern} from '../types'
import {AMOUNT, fold, germanRegex, phrase, toAmount, toUnit, toWeekday, WEEKDAY, WEEKDAY_NAME} from './words'

const ORDINALS: Record<string, number> = {
	zweit: 2,
	dritt: 3,
	viert: 4,
	funft: 5,
	sechst: 6,
}

const EVERY = '(?:jede[nrs]?|an jedem)'
// "jede zweite Woche", "jeden 2. Tag"
const NTH = '(?:(?<nth>\\d+\\.|(?:zweit|dritt|viert|fünft|sechst)e[nrs]?) )?'
const WORKDAYS = '(?:werktags|wochentags|an (?:Werk|Wochen|Arbeits)tagen)'
const WORKDAY = '(?:Werk|Wochen|Arbeits)tag'
const JOINER = '(?:,? und (?:jeden )?|, (?:jeden )?| & | bis | ?[–—-] ?)'
const list = (day: string) => `${day}(?:${JOINER}${day})*`
// "Montag", "Mo, Mi und Fr", "Mo-Fr"
const DAYS = `(?<days>${list(WEEKDAY)})`
// "montags", "dienstags und donnerstags"
const ON_DAYS = `(?<days>${list(`${WEEKDAY_NAME}s`)})`
const DAY_IN_LIST = germanRegex(`(?<joiner>bis |[–—-] ?)?(?<day>${WEEKDAY_NAME}(?=s?(?!\\p{L}))|${WEEKDAY})`)

const FORTNIGHTLY = '(?:alle (?:14|vierzehn) Tage|zweiwöchentlich|(?:vierzehn|14-)tägig)'

const WORDS: Record<string, Omit<ParsedRepeat, 'weekdays'>> = {
	stundlich: {unit: REPEAT_UNITS.Hour, interval: 1},
	taglich: {unit: REPEAT_UNITS.Day, interval: 1},
	wochentlich: {unit: REPEAT_UNITS.Week, interval: 1},
	monatlich: {unit: REPEAT_UNITS.Month, interval: 1},
	vierteljahrlich: {unit: REPEAT_UNITS.Month, interval: 3},
	quartalsweise: {unit: REPEAT_UNITS.Month, interval: 3},
	halbjahrlich: {unit: REPEAT_UNITS.Month, interval: 6},
	jahrlich: {unit: REPEAT_UNITS.Year, interval: 1},
}

/** The days of a list as a mask, 0 when one of them is just a word, like the "so" in "jeden so". */
function toDays(text: string): number {
	let days = 0
	let previous: number | null = null
	for (const {groups} of text.matchAll(DAY_IN_LIST)) {
		const day = toWeekday(groups!.day)
		if (day === null) {
			return 0
		}
		const isRange = groups!.joiner !== undefined && previous !== null
		const length = isRange ? (day - previous! + 7) % 7 : 0
		for (let offset = 0; offset <= length; offset++) {
			days |= 1 << (day - offset + 7) % 7
		}
		previous = day
	}
	return days
}

function onDays(days: string, interval: number): ParsedRepeat | null {
	const weekdays = toDays(days)
	return weekdays === 0 ? null : {unit: REPEAT_UNITS.Weekday, interval, weekdays}
}

function every({nth}: Record<string, string>): number {
	return nth === undefined ? 1 : ORDINALS[fold(nth).replace(/e[nrs]?$/, '')] ?? parseInt(nth)
}

/** How many weeks are between two of them in "alle 2 Wochen", "jede zweite Woche" and "wöchentlich". */
function weeks(groups: Record<string, string>): number {
	if (groups.fortnightly !== undefined) {
		return 2
	}
	return groups.amount === undefined ? every(groups) : toAmount(groups.amount)
}

const WEEKLY = `(?:(?<fortnightly>${FORTNIGHTLY})|alle (?<amount>${AMOUNT}) Wochen|${EVERY} ${NTH}Woche|wöchentlich)`
	+ ',? (?:(?:immer |jeweils )?am )?'

// The first pattern that matches wins, so longer phrases come first.
export const GERMAN_REPEATS: RepeatPattern[] = [
	{
		regex: phrase(`${WEEKLY}${ON_DAYS}`),
		repeat: ({groups}) => onDays(groups!.days, weeks(groups!)),
	},
	{
		regex: phrase(`${WEEKLY}${DAYS}`),
		repeat: ({groups}) => onDays(groups!.days, weeks(groups!)),
	},
	{
		regex: phrase(`${WEEKLY}${WORKDAYS}`),
		repeat: ({groups}) => ({unit: REPEAT_UNITS.Weekday, interval: weeks(groups!), weekdays: 0}),
	},
	{
		// "jeden zweiten Montag", but "jeden zweiten Montag im Monat" is nothing a task can repeat on.
		regex: phrase(`${EVERY} ${NTH}${DAYS}(?! (?:im|des|eines) )`),
		repeat: ({groups}) => onDays(groups!.days, every(groups!)),
	},
	{
		regex: phrase(ON_DAYS),
		repeat: ({groups}) => onDays(groups!.days, 1),
	},
	{
		// No days of its own: the task follows its creator's work week.
		regex: phrase(`${EVERY} ${WORKDAY}|${WORKDAYS}`),
		repeat: () => ({unit: REPEAT_UNITS.Weekday, interval: 1, weekdays: 0}),
	},
	{
		regex: phrase(FORTNIGHTLY),
		repeat: () => ({unit: REPEAT_UNITS.Week, interval: 2, weekdays: 0}),
	},
	{
		regex: phrase(`alle (?<amount>${AMOUNT}) (?<unit>Stunden|Tage|Wochen|Monate|Jahre)`),
		repeat: ({groups}) => ({
			unit: toUnit(groups!.unit),
			interval: toAmount(groups!.amount),
			weekdays: 0,
		}),
	},
	{
		regex: phrase(`${EVERY} ${NTH}(?<unit>Stunde|Tag|Woche|Monat|Jahr)`),
		repeat: ({groups}) => ({unit: toUnit(groups!.unit), interval: every(groups!), weekdays: 0}),
	},
	{
		// The day itself is a date: "am 1. jedes Monats".
		regex: phrase('(?:eines )?jede[ns] Monats'),
		repeat: () => ({unit: REPEAT_UNITS.Month, interval: 1, weekdays: 0}),
	},
	{
		regex: phrase(`${EVERY} (?:Quartal|halbe Jahr)`),
		repeat: ([text]) => ({
			unit: REPEAT_UNITS.Month,
			interval: /Quartal$/i.test(text) ? 3 : 6,
			weekdays: 0,
		}),
	},
	{
		regex: phrase('stündlich|täglich|wöchentlich|monatlich|vierteljährlich|quartalsweise|halbjährlich|jährlich'),
		repeat: ([text]) => ({...WORDS[fold(text)], weekdays: 0}),
	},
]
