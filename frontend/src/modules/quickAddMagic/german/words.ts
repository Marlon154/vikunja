import {REPEAT_UNITS} from '@/helpers/repeat'
import type {ParsedRepeat} from '../types'

/** Umlauts count however they are typed: "nächste", "naechste" and "nachste". */
function anyUmlaut(source: string): string {
	return source
		.replaceAll('ä', '(?:ä|ae|a)')
		.replaceAll('ö', '(?:ö|oe|o)')
		.replaceAll('ü', '(?:ü|ue|u)')
}

/** How a matched word is spelled in the tables of these parsers. */
export function fold(word: string): string {
	return word.toLowerCase()
		.replace(/ä|ae/g, 'a')
		.replace(/ö|oe/g, 'o')
		.replace(/ü|ue/g, 'u')
}

export function germanRegex(source: string, flags = 'giu'): RegExp {
	return new RegExp(anyUmlaut(source), flags)
}

/** Finds `source` as whole words. \b knows no umlauts, and would find "heute" in "heute-show". */
export function phrase(source: string): RegExp {
	return germanRegex(`(?<=^|\\s)(?:${source})(?![\\p{L}\\p{N}_-])`)
}

/** Tests whether the text before something ends with one of these words. */
export function endsWithWord(source: string): RegExp {
	return germanRegex(`(?<=^|\\s)(?:${source})\\s*$`, 'iu')
}

const NUMBERS: Record<string, number> = {
	ein: 1,
	eine: 1,
	einem: 1,
	einen: 1,
	einer: 1,
	zwei: 2,
	drei: 3,
	vier: 4,
	funf: 5,
	sechs: 6,
	sieben: 7,
	acht: 8,
	neun: 9,
	zehn: 10,
	elf: 11,
	zwolf: 12,
}

export const NUMBER_WORD = '(?:eine[mnr]?|ein|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|elf|zwölf)'
export const AMOUNT = `(?:\\d+|${NUMBER_WORD})`

export function toAmount(amount: string): number {
	return NUMBERS[fold(amount)] ?? parseFloat(amount.replace(',', '.'))
}

// Bit 0 of a weekday repeat and 0 in Date.getDay() are both Sunday.
const WEEKDAYS: Record<string, number> = {
	sonntag: 0,
	so: 0,
	montag: 1,
	mo: 1,
	dienstag: 2,
	di: 2,
	mittwoch: 3,
	mi: 3,
	donnerstag: 4,
	do: 4,
	freitag: 5,
	fr: 5,
	samstag: 6,
	sonnabend: 6,
	sa: 6,
}

export const WEEKDAY_NAME = '(?:montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonnabend|sonntag)'
export const WEEKDAY_SHORT = '(?:(?:mo|di|mi|do|fr|sa|so)(?![\\p{L}\\p{N}_])\\.?)'
export const WEEKDAY = `(?:${WEEKDAY_NAME}|${WEEKDAY_SHORT})`

/** null for a "so" or "do" that is just a word: the short names only count when capitalized. */
export function toWeekday(name: string): number | null {
	const word = name.replace('.', '')
	if (word.length === 2 && !/^[A-Z][a-z]$/.test(word)) {
		return null
	}
	return WEEKDAYS[word.toLowerCase()] ?? null
}

type Unit = Exclude<ParsedRepeat['unit'], 'second' | 'weekday'>

// "in 3 Tagen", "alle 3 Tage": the first two letters tell the unit in every case.
const UNITS: Record<string, Unit> = {
	mi: REPEAT_UNITS.Minute,
	st: REPEAT_UNITS.Hour,
	ta: REPEAT_UNITS.Day,
	wo: REPEAT_UNITS.Week,
	mo: REPEAT_UNITS.Month,
	ja: REPEAT_UNITS.Year,
}

export const DAYS_TO_YEARS = '(?:tag(?:en?)?|wochen?|monat(?:en?)?|jahr(?:en?)?)'

export function toUnit(name: string): Unit {
	return UNITS[name.toLowerCase().slice(0, 2)]
}
