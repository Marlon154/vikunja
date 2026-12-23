import type {FoundTime, TextRange} from '../types'
import {endsWithWord, fold, germanRegex, phrase} from './words'

export type DayPart = 'fruh' | 'morgen' | 'vormittag' | 'mittag' | 'nachmittag' | 'abend' | 'nacht'

/** "heute Abend", "Montag früh", "Montagmorgen" */
export const DAY_PART = '(?<part>früh|morgens?|vormittags?|mittags?|nachmittags?|abends?|nachts?)'

export function toDayPart(word: string | undefined): DayPart | undefined {
	return word === undefined ? undefined : fold(word).replace(/s$/, '') as DayPart
}

export interface PartOfDay extends TextRange {
	part?: DayPart,
}

/** Every number that could be a time; isTime() decides. */
const CLOCK = phrase('(?<lead>(?:(?:um|gegen|bis|spätestens|ca\\.|circa|etwa) ){1,4})?'
	+ '(?<hours>2[0-4]|[01]?\\d)(?:(?<separator>[:.])(?<minutes>[0-5]\\d))?(?<uhr> ?Uhr)?'
	// Not "um 8 morgen", which is tomorrow.
	+ '(?: (?<part>früh|(?:morgen|vormittag|mittag|nachmittag|abend|nacht)s))?')

// "ab 14 Uhr", "14 und 16 Uhr", "halb 9 Uhr", "8 Uhr, 20 Uhr": not the time something is due.
const NOT_DUE = [
	endsWithWord('ab|von|vor|nach|seit|und|oder|zwischen|halb|(?:drei)?viertel|[–—/-]'),
	/(?:[:.]\d\d|Uhr) ?[,/] ?$/i,
]
const RANGE_START = /(?:\d|Uhr)\s*$/i
const RANGE_END = /^ ?(?:bis|[–—-]) ?\d|^ ?(?:und|oder|[,/]) ?(?:um )?\d{1,2}(?:[:.]\d\d| ?Uhr)/i
const QUANTITY = germanRegex('^(?:[.,:]\\d| ?(?:%|€|\\$|°'
	+ '|(?:Prozent|Euro|Cent|Grad|Punkte?|Mal|x|Stunden?|Std|h|Minuten?|min|Tage?|Wochen?|Monate?|Jahre?'
	+ '|k?g|[kcm]?m|m?l|Liter)(?!\\p{L})))', 'iu')

/** Whether the number before this counts something: "um 9 Euro", "für 2.5 Tage". */
export function isQuantity(after: string): boolean {
	return QUANTITY.test(after)
}

function isTime(match: RegExpExecArray, before: string, after: string, isAfterDay: boolean): boolean {
	const {lead, hours, separator, minutes, uhr, part} = match.groups!
	const isRange = RANGE_END.test(after) || /^bis/i.test(lead ?? '') && RANGE_START.test(before)
	const isAfterMidnight = Number(hours) === 24 && Number(minutes ?? 0) > 0
	if (isRange || isAfterMidnight || NOT_DUE.some(regex => regex.test(before))) {
		return false
	}
	if (uhr !== undefined) {
		return true
	}
	if (isQuantity(after)) {
		return false
	}
	if (lead === undefined) {
		return separator !== undefined && isAfterDay
	}
	// "um 9" could be any number, so it has to stand where a time would: "Im Ranking um 9 Plätze steigen".
	return separator === ':'
		|| isAfterDay
		|| /um /i.test(lead) && (part !== undefined || before.trim() === '' || /^[.,;!?]?\s*(?:$|\p{Ll})/u.test(after))
}

/** "8 Uhr abends" and "heute Abend um 8" are both 20:00. */
function toHours(hours: number, part: DayPart | undefined, dayPart: DayPart | undefined): number {
	const half = part ?? dayPart
	if (half === undefined || hours > 12) {
		return hours
	}
	if (half === 'nacht') {
		// "heute Nacht um 2" is after midnight, "um 2 Uhr nachts" names the hour of the day itself.
		return hours < 6 ? hours + (part === undefined ? 24 : 0) : hours + 12
	}
	return hours < 12 && (half === 'nachmittag' || half === 'abend') || hours < 6 && half === 'mittag'
		? hours + 12
		: hours
}

function findTimes(text: string, day?: PartOfDay): (FoundTime & {isAfterDay: boolean})[] {
	return [...text.matchAll(CLOCK)].flatMap(match => {
		const from = match.index
		const to = from + match[0].length
		const isPartOfDay = day !== undefined && from < day.to && to > day.from
		const isAfterDay = day !== undefined && /^,?\s+$/.test(text.slice(day.to, from))
		// The day itself says nothing about the number: "14 Uhr, 7.12." is no list of times.
		const before = text.slice(day !== undefined && day.to <= from ? day.to : 0, from)
		const after = text.slice(to, day !== undefined && day.from >= to ? day.from : undefined)
		if (isPartOfDay || !isTime(match, before, after, isAfterDay)) {
			return []
		}
		const {hours, minutes, part} = match.groups!
		return [{
			from,
			to,
			hours: toHours(Number(hours), toDayPart(part), day?.part),
			minutes: Number(minutes ?? 0),
			isAfterDay,
		}]
	})
}

/** The time a title names, the one right after its day if there are several. */
export function findGermanTime(text: string, day?: PartOfDay): FoundTime | null {
	const times = findTimes(text, day)
	return times.find(({isAfterDay}) => isAfterDay) ?? times[0] ?? null
}

const NUMBER_AS_TIME = '\\d{1,2}(?:[:.]\\d\\d)?'
const TIME_AFTER_DAY = germanRegex('^,?\\s+(?:'
	+ `(?:(?:@|at|um|gegen|ab|von|bis|spätestens|ca\\.|circa|etwa) ){1,4}${NUMBER_AS_TIME}(?![\\d./])`
	+ `|${NUMBER_AS_TIME}(?: ?(?:[–—-]|bis) ?${NUMBER_AS_TIME})? ?Uhr`
	+ '|\\d{1,2}[:.]\\d\\d(?![\\d.])'
	+ ')', 'iu')

/** Whether a time follows, which tells a day from any other number in the middle of a title. */
export function startsWithTime(afterDay: string): boolean {
	return TIME_AFTER_DAY.test(afterDay)
}
