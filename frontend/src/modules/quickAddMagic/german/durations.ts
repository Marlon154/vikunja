import type {TextRange} from '../types'
import {fold, NUMBER_WORD, phrase, toAmount} from './words'

const HALVES: Record<string, number> = {
	anderthalb: 1.5,
	eineinhalb: 1.5,
	zweieinhalb: 2.5,
	dreieinhalb: 3.5,
	viereinhalb: 4.5,
}

const NUMBER = `(?:\\d+(?:[.,]\\d+)?|${Object.keys(HALVES).join('|')}|${NUMBER_WORD})`
// A lone "m" has to touch its number: "5 m" is more often metres than minutes.
const MINUTES = `(?:${NUMBER} ?(?:Minuten?|Min\\.?)|\\d+m)`

// "für 2h", "für 1 Std. 30 Min.", "für eineinhalb Stunden", "eine halbe Stunde lang"
const DURATION = phrase('(?<for>für )?'
	+ '(?:eine (?<fraction>halbe |viertel|dreiviertel)stunde'
	+ `|(?<hours>${NUMBER}) ?(?:Stunden?|Std\\.?|h)(?:(?: und | )?(?<minutes>${MINUTES})|(?<rest>\\d{1,2}))?`
	+ `|(?<alone>${MINUTES}))`
	+ '(?<long> lang)?')

const FRACTION_MINUTES: Record<string, number> = {
	halbe: 30,
	viertel: 15,
	dreiviertel: 45,
}

function toNumber(text: string): number {
	const [amount] = text.split(' ')
	return HALVES[fold(amount)] ?? toAmount(amount)
}

function toMinutes({fraction, hours, minutes, rest, alone}: Record<string, string | undefined>): number {
	if (fraction !== undefined) {
		return FRACTION_MINUTES[fraction.trim().toLowerCase()]
	}
	return hours === undefined
		? toNumber(alone!)
		: toNumber(hours) * 60 + toNumber(minutes ?? rest ?? '0')
}

export function findGermanDuration(text: string): TextRange & {seconds: number} | null {
	for (const match of text.matchAll(DURATION)) {
		const groups = match.groups!
		const seconds = Math.round(toMinutes(groups)) * 60
		// "2 Stunden Fahrt" is what the task is about.
		if (seconds > 0 && (groups.for !== undefined || groups.long !== undefined)) {
			return {from: match.index, to: match.index + match[0].length, seconds}
		}
	}
	return null
}
