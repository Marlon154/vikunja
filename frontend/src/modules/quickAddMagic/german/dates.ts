import dayjs from 'dayjs'

import {calculateDayInterval} from '@/helpers/time/calculateDayInterval'
import {getDateWithTime, getUserDefaultTimeParts} from '@/helpers/time/getDateWithTime'
import type {DateOrder} from '../dateOrder'
import type {dateParseResult} from '../dateParser'
import {withoutRanges} from '../textCleanup'
import {findAtTime} from '../timeParser'
import type {TextRange} from '../types'
import {
	DAY_PART,
	findGermanTime,
	isQuantity,
	startsWithTime,
	toDayPart,
	type DayPart,
	type PartOfDay,
} from './times'
import {
	AMOUNT,
	DAYS_TO_YEARS,
	endsWithWord,
	fold,
	germanRegex,
	phrase,
	toAmount,
	toUnit,
	toWeekday,
	WEEKDAY,
	WEEKDAY_NAME,
} from './words'

interface GermanDay extends PartOfDay {
	date: Date,
}

interface Match {
	groups: Record<string, string | undefined>,
	/** The text around the words, which include "am" and the like. */
	before: string,
	after: string,
	now: Date,
	dateOrder: DateOrder,
}

interface Rule {
	regex: RegExp,
	/** null when the words mean something else where they stand. */
	read: (match: Match) => Date | null,
}

const PART_HOURS: Record<DayPart, number> = {
	fruh: 9,
	morgen: 9,
	vormittag: 9,
	mittag: 12,
	nachmittag: 15,
	// What "tonight" is.
	abend: 21,
	nacht: 21,
}

const MONTHS: Record<string, number> = {
	januar: 0,
	janner: 0,
	jan: 0,
	februar: 1,
	feber: 1,
	feb: 1,
	marz: 2,
	mar: 2,
	mrz: 2,
	april: 3,
	apr: 3,
	mai: 4,
	juni: 5,
	jun: 5,
	juli: 6,
	jul: 6,
	august: 7,
	aug: 7,
	september: 8,
	sept: 8,
	sep: 8,
	oktober: 9,
	okt: 9,
	november: 10,
	nov: 10,
	dezember: 11,
	dez: 11,
}
const MONTH = '(?:januar|jänner|jan|februar|feber|feb|märz|mär|mrz|april|apr|mai|juni|jun|juli|jul|august|aug'
	+ '|september|sept|sep|oktober|okt|november|nov|dezember|dez)'

// Words that announce when something is due, also combined: "bis spätestens zum 7.12."
const ON = '(?<lead>(?:(?:am|bis|zum|für(?: den)?|spätestens) ){1,4})?'
const UNTIL = '(?<lead>(?:(?:bis|für|spätestens) ){1,4})?'
const PART = `(?: ${DAY_PART})?`
// "Montagabend"
const JOINED_PART = `(?: ?${DAY_PART})?`
// "Montag in 2 Wochen"
const LATER = `(?: in (?<amount>${AMOUNT}) (?<unit>${DAYS_TO_YEARS}))?`
const HOURS_TO_YEARS = `(?:stunden?|std|minuten?|min|${DAYS_TO_YEARS})\\.?`
// "Montag, den 7.12."
const WITH_WEEKDAY = `(?:(?<weekday>${WEEKDAY}),? (?:de[mn] )?)?`
// Years a task can be due in, so that "Oma 7.12.1948" stays a birthday.
const YEAR = '(?<year>20[2-9]\\d)'
const SHORT_YEAR = '(?<shortYear>[2-4]\\d)'
// Nor is there a date in "3.2.1" or "7.12.-9.12."
const NUMBER_END = '(?!\\d|[./-]\\S)'

// "Protokoll vom Montag", "ab morgen", "jeden ersten Montag": days that are no due date.
const NOT_DUE = endsWithWord('(?:ab|seit|von|vom|vor|nach|zwischen|jeweils|um'
	+ '|(?:jede|letzte|vergangene|vorige|erste|zweite|dritte|vierte)[mnrs]?)(?: de[mnr])?')
// "am Morgen", "guten Morgen", "Montag Morgen": the morning, not tomorrow.
const MORNING = endsWithWord(`am|zum|vom|heute|gestern|${WEEKDAY}|de[mnr]|eine[mns]?|ein|diese[mnr]?|jede[mnr]?`
	+ '|(?:gute|schöne|frühe|nächste|ganze|andere|folgende)[mnr]?')
// "die nächste Woche planen", "den Montag freihalten"
const ARTICLE = endsWithWord('de[mnr]|die')
// "am 1. Advent", "zum 30. Geburtstag", "am 1. Montag im Monat"
const COUNTED_NOUN = germanRegex('^ (?:\\p{L}*tag|advent|mal|mittwoch|wochenende|termin|treffen|kapitel)(?!\\p{L})', 'iu')

const ANY_DAY = `(?:${WEEKDAY_NAME}|heute|(?:über)?morgen`
	+ `|\\d{1,2}\\.(?: ?(?:0?[1-9]|1[0-2])(?:\\.(?: ?\\d{4}|\\d{2})?)?| ?${MONTH}\\.?(?: \\d{4})?)?`
	+ '|\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?|\\d{4}[/-]\\d{1,2}[/-]\\d{1,2})'
const ANY_SHORT_DAY = '(?:Mo|Di|Mi|Do|Fr|Sa|So)\\.?'
const JOINER = '(?:bis(?: zum)?|und|oder|[/&–—-])'
// Several days, or a span of them, describe the task: "Urlaub 7. bis 19. Februar", "Mo und Do".
const DAY_BEFORE = [
	germanRegex(`(?<![\\p{L}\\p{N}])${ANY_DAY},? ?${JOINER}\\s*$`, 'iu'),
	new RegExp(`(?<![\\p{L}\\p{N}])${ANY_SHORT_DAY} ?${JOINER}\\s*$`, 'u'),
]
const DAY_AFTER = [
	germanRegex(`^ ?${JOINER} ?${ANY_DAY}(?![\\p{L}\\p{N}]| ?Uhr)`, 'iu'),
	new RegExp(`^ ?${JOINER} ?${ANY_SHORT_DAY}(?![\\p{L}\\p{N}])`, 'u'),
]

function isOneOfSeveral(before: string, after: string): boolean {
	return DAY_BEFORE.some(regex => regex.test(before)) || DAY_AFTER.some(regex => regex.test(after))
}

function atDefaultTime(date: Date): Date {
	const time = getUserDefaultTimeParts()
	if (time !== null) {
		date.setHours(time.hours, time.minutes, 0, 0)
	}
	return date
}

function inDays(now: Date, days: number): Date {
	return getDateWithTime(dayjs(now).add(days, 'day').toDate())
}

function later(date: Date, {amount, unit}: Match['groups']): Date {
	return amount && unit ? dayjs(date).add(toAmount(amount), toUnit(unit)).toDate() : date
}

function firstOfNextMonth(now: Date): Date {
	const date = new Date(now)
	date.setMonth(now.getMonth() + 1, 1)
	return getDateWithTime(date)
}

/** The next time that day comes around, today included. Null for a February 30. */
function dayOfYear(now: Date, day: number, month: number, year?: number): Date | null {
	const today = dayjs(now).startOf('day').toDate()
	const years = year === undefined
		// February 29 can be up to eight years away.
		? Array.from({length: 9}, (_, index) => now.getFullYear() + index)
		: [year]
	const date = years
		.map(candidate => new Date(candidate, month, day))
		.find(candidate => candidate.getMonth() === month && (year !== undefined || candidate >= today))
	return date === undefined ? null : atDefaultTime(date)
}

function dayOfMonth(now: Date, day: number): Date {
	const date = new Date(now)
	// Not every month has a 31st.
	for (let month = now.getMonth(); date < now || date.getDate() !== day; month++) {
		date.setTime(now.getTime())
		date.setMonth(month, day)
	}
	return atDefaultTime(date)
}

function dayOfNextWeek({groups, now}: Match): Date | null {
	const weekday = toWeekday(groups.weekday!)
	const untilMonday = (8 - now.getDay()) % 7 || 7
	return weekday === null ? null : inDays(now, untilMonday + (weekday + 6) % 7)
}

/** "Montag, Dienstag und Mittwoch". The joiners between days are for isOneOfSeveral(), but "Montag, heute" is no list. */
function isInWeekdayList(before: string, after: string): boolean {
	const neighbours = [/(\p{L}+)\.?, ?$/u.exec(before), /^, ?(\p{L}+)/u.exec(after)]
	return neighbours.some(match => match !== null && toWeekday(match[1]) !== null)
}

function nextWeekday({groups, before, after, now}: Match): Date | null {
	const weekday = toWeekday(groups.weekday!)
	// "Do" and "So" start many a title.
	const needsTime = groups.weekday!.length < 4 && !groups.lead && !groups.next
	if (weekday === null
		|| needsTime && !startsWithTime(after)
		|| !groups.lead && ARTICLE.test(before)
		|| /\d\.\s*$/.test(before)
		|| isInWeekdayList(before, after)) {
		return null
	}
	const distance = (weekday + 7 - now.getDay()) % 7
	const date = dayjs(now).add(groups.next ? distance || 7 : distance, 'day').toDate()
	return later(atDefaultTime(date), groups)
}

/** In the middle of a title a number is often something else: "Kapitel 3.2 lesen", "Der 9/11 Bericht". */
function numericDate(match: Match, day: string, month: string, isSurelyDate: boolean): Date | null {
	const {groups, before, after, now} = match
	const isDue = groups.lead !== undefined
		|| groups.weekday !== undefined
		|| before.trim() === ''
		|| /^[.,;!?]?\s*$/.test(after)
		|| startsWithTime(after)
		|| isSurelyDate && /^(?:[,;:]| \p{Ll})/u.test(after)
	if (!isDue || !isSurelyDate && isQuantity(after)) {
		return null
	}
	const year = groups.year ?? (groups.shortYear && `20${groups.shortYear}`)
	return dayOfYear(now, Number(day), Number(month) - 1, year === undefined ? undefined : Number(year))
}

// The first rule that finds a day wins, so longer phrases come first.
const RULES: Rule[] = [
	{
		regex: phrase(`${UNTIL}heute${PART}(?: in (?<amount>${AMOUNT}) (?<unit>${HOURS_TO_YEARS}))?`),
		read: ({groups, now}) => groups.amount ? later(now, groups) : inDays(now, 0),
	},
	{
		regex: phrase(`${UNTIL}morgen${PART}${LATER}`),
		read: ({groups, before, now}) => MORNING.test(before) ? null : later(inDays(now, 1), groups),
	},
	{
		regex: phrase(`${UNTIL}übermorgen${PART}${LATER}`),
		read: ({groups, now}) => later(inDays(now, 2), groups),
	},
	{
		regex: phrase(`${ON}(?:nächste|kommende) Woche (?:am )?(?<weekday>${WEEKDAY})${JOINED_PART}`),
		read: dayOfNextWeek,
	},
	{
		regex: phrase(`${ON}(?<weekday>${WEEKDAY})${JOINED_PART}(?: in der)? (?:nächste|kommende)[nr]? Woche`),
		read: dayOfNextWeek,
	},
	{
		regex: phrase('(?:(?:(?:am|bis|zum|übers|fürs|spätestens) ){1,4}(?:kommenden? |dieses )?|(?:dieses|kommendes) )Wochenende'),
		read: ({now}) => inDays(now, calculateDayInterval('thisWeekend', now.getDay())),
	},
	{
		regex: phrase('(?:später (?:in der )?|im Laufe? der )(?:nächsten?|kommenden?) Woche'),
		read: ({now}) => inDays(now, calculateDayInterval('laterNextWeek', now.getDay())),
	},
	{
		regex: phrase('(?:später (?:in )?dieser?|im Laufe? (?:dies|d)er) Woche'),
		read: ({now}) => inDays(now, calculateDayInterval('laterThisWeek', now.getDay())),
	},
	{
		regex: phrase('(?<lead>bis zur |bis |für |in der )?(?<over>über)?(?:nächsten?|kommenden?) Woche'),
		read: ({groups, before, now}) => ARTICLE.test(before)
			? null
			: inDays(now, calculateDayInterval('nextWeek') * (groups.over ? 2 : 1)),
	},
	{
		regex: phrase('(?<lead>im |bis zum |bis |für )?(?:nächste|kommende)[nr]? Monat'),
		read: ({before, now}) => ARTICLE.test(before) ? null : firstOfNextMonth(now),
	},
	{
		regex: phrase(`${ON}(?:Ende (?:(?:des|dieses|diesen) )?Monats?|Monatsende)`),
		read: ({now}) => getDateWithTime(new Date(now.getFullYear(), now.getMonth() + 1, 0)),
	},
	{
		regex: phrase(`${ON}${WITH_WEEKDAY}(?<day>\\d{1,2})\\.? ?(?<month>${MONTH})\\.?(?: ${YEAR})?${PART}`),
		read: ({groups, now}) => dayOfYear(
			now,
			Number(groups.day),
			MONTHS[fold(groups.month!)],
			groups.year === undefined ? undefined : Number(groups.year),
		),
	},
	{
		// "7.12.", "7. 12. 2027", "am 7.12"
		regex: phrase(`${ON}${WITH_WEEKDAY}(?<day>\\d{1,2})\\.(?<space> )?(?<month>\\d{1,2})`
			+ `(?<dot>\\.(?: ?${YEAR}|${SHORT_YEAR})?)?${NUMBER_END}${PART}`),
		read: match => {
			const {day, month, space, dot} = match.groups
			// "am 3. 4 Gäste einladen"
			return space !== undefined && dot === undefined
				? null
				: numericDate(match, day!, month!, dot !== undefined)
		},
	},
	{
		regex: phrase(`${ON}${WITH_WEEKDAY}(?<first>\\d{1,2})/(?<second>\\d{1,2})`
			+ `(?<rest>/(?:${YEAR}|${SHORT_YEAR}))?${NUMBER_END}${PART}`),
		read: match => {
			const {first, second, rest} = match.groups
			const [day, month] = match.dateOrder === 'dayFirst' ? [first!, second!] : [second!, first!]
			// Like the other parser, "13/12" is December 13 either way.
			return numericDate(match, day, month, rest !== undefined)
				?? numericDate(match, month, day, rest !== undefined)
		},
	},
	{
		regex: phrase(`${ON}${WITH_WEEKDAY}${YEAR}(?<separator>[/-])(?<month>\\d{1,2})\\k<separator>(?<day>\\d{1,2})${PART}`),
		read: match => numericDate(match, match.groups.day!, match.groups.month!, true),
	},
	{
		regex: phrase(`${ON}(?<next>(?:nächste|kommende)[nr]? )?(?:diese[nr]? )?(?<weekday>${WEEKDAY})${JOINED_PART}${LATER}`),
		read: nextWeekday,
	},
	{
		regex: phrase(`${ON}${WITH_WEEKDAY}(?<day>0?[1-9]|[12]\\d|3[01])\\.(?: (?:des|dieses) Monats)?${PART}`),
		read: ({groups, before, after, now}) => {
			// "Miete am 1. überweisen" and "Am 1. Miete überweisen", but nothing that counts a noun
			const isAnnounced = groups.lead !== undefined
				&& (/^ \p{Ll}/u.test(after) || before.trim() === '' && /^(?:am|bis)/i.test(groups.lead))
				&& !COUNTED_NOUN.test(after)
			return after.trim() === '' || isAnnounced || startsWithTime(after)
				? dayOfMonth(now, Number(groups.day))
				: null
		},
	},
	{
		regex: phrase(`${UNTIL}in (?<amount>${AMOUNT}) (?<unit>${HOURS_TO_YEARS})`),
		read: ({groups, now}) => later(now, groups),
	},
]

function findGermanDay(text: string, now: Date, dateOrder: DateOrder): GermanDay | null {
	for (const {regex, read} of RULES) {
		for (const match of text.matchAll(regex)) {
			const groups = match.groups ?? {}
			const from = match.index
			const to = from + match[0].length
			const before = text.slice(0, from)
			const after = text.slice(to)
			if (NOT_DUE.test(before) || isOneOfSeveral(before + (groups.lead ?? ''), after)) {
				continue
			}
			const date = read({groups, before, after, now, dateOrder})
			if (date === null) {
				continue
			}
			const part = toDayPart(groups.part)
			if (part !== undefined) {
				date.setHours(PART_HOURS[part], 0, 0, 0)
			}
			return {date, from, to, part}
		}
	}
	return null
}

/** A day and the time next to it as one range: "Montag, 14 Uhr". */
function joinRanges(ranges: TextRange[], text: string): TextRange[] {
	const [first, second] = ranges
		.map(({from, to}) => ({from, to}))
		.sort((a, b) => a.from - b.from)
	if (second === undefined) {
		return [first]
	}
	return /^,?\s*$/.test(text.slice(first.to, second.from))
		? [{from: first.from, to: second.to}]
		: [first, second]
}

/** The day and time a German title is due, or null when it names no day. */
export function parseGermanDate(text: string, now: Date, dateOrder: DateOrder): dateParseResult | null {
	const day = findGermanDay(text, now, dateOrder)
	if (day === null) {
		return null
	}
	const time = findGermanTime(text, day) ?? findAtTime(text)
	if (time !== null) {
		day.date.setHours(time.hours, time.minutes, 0, 0)
	}
	const ranges = joinRanges(time === null ? [day] : [day, time], text)
	return {newText: withoutRanges(text, ranges), date: day.date, ranges}
}
