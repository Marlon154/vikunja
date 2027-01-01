import dayjs from 'dayjs'

import {parseDateOrNull} from '@/helpers/parseDateOrNull'

const HOUR = 3600
const MINUTE = 60

// As regex sources, so quick add can find the same spellings inside a title.
const NUMBER = '[0-9]+(?:[.,][0-9]+)?'
export const DURATION_HOURS = `(${NUMBER}) ?(?:hours?|hrs?|h)`
// A lone "m" has to touch its number: "5 m" is more often metres than minutes.
export const DURATION_MINUTES = '([0-9]+)(?: ?(?:minutes?|mins?)|m)'
// "2h", "1.5 hours", "1h30", "1h 30m", "1 hour and 30 minutes", "45min"
export const DURATION_BODY = `${DURATION_HOURS}(?:(?: and | )?${DURATION_MINUTES}|([0-9]{1,2}))?|${DURATION_MINUTES}`

const BODY_REGEX = new RegExp(`^(?:${DURATION_BODY})$`, 'i')
const CLOCK_REGEX = /^([0-9]+):([0-5][0-9])$/
const BARE_MINUTES_REGEX = /^[0-9]+$/

function toNumber(value: string): number {
	return Number(value.replace(',', '.'))
}

/**
 * Reads a typed duration into whole seconds: "2h", "1.5h", "90m", "1h 30m", "1:30". A bare number
 * counts as minutes unless `needsUnit` is set. null when the text is no duration.
 */
export function parseDuration(text: string, {needsUnit = false} = {}): number | null {
	const value = text.trim().toLowerCase().replace(/\s+/g, ' ')
	if (value === '') {
		return null
	}

	const clock = CLOCK_REGEX.exec(value)
	if (clock && !needsUnit) {
		return Number(clock[1]) * HOUR + Number(clock[2]) * MINUTE
	}
	if (BARE_MINUTES_REGEX.test(value)) {
		return needsUnit ? null : Number(value) * MINUTE
	}

	const match = BODY_REGEX.exec(value)
	if (!match) {
		return null
	}
	const [, hours, minutesAfterHours, bareMinutesAfterHours, minutesOnly] = match
	const minutes = hours !== undefined
		? toNumber(hours) * 60 + Number(minutesAfterHours ?? bareMinutesAfterHours ?? 0)
		: Number(minutesOnly)
	return Math.round(minutes) * MINUTE
}

/** "45m", "2h", "1h 30m". Empty for no duration. */
export function formatDuration(seconds: number | null | undefined): string {
	const minutes = Math.round((seconds ?? 0) / MINUTE)
	if (minutes <= 0) {
		return ''
	}
	const hours = Math.floor(minutes / 60)
	const rest = minutes % 60
	if (hours === 0) {
		return `${rest}m`
	}
	return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`
}

interface TaskDates {
	start_date?: string | Date | null
	end_date?: string | Date | null
}

/**
 * The length in seconds of the time slot a task is planned into, null when it has none: it needs a
 * start and a later end, and the two not both at midnight, which is how an all-day task is stored.
 */
export function plannedBlockSeconds(task: TaskDates): number | null {
	const startDate = parseDateOrNull(task.start_date)
	const endDate = parseDateOrNull(task.end_date)
	if (!startDate || !endDate) {
		return null
	}
	const start = dayjs(startDate)
	const end = dayjs(endDate)
	const allDay = start.hour() === 0 && start.minute() === 0 && end.hour() === 0 && end.minute() === 0
	if (allDay || !end.isAfter(start)) {
		return null
	}
	return Math.round(end.diff(start) / 1000)
}

/**
 * Where the time slot of a task ends, by its start and duration: the end of the slot it has, and
 * the one a start time without an end gets. null for a task without a slot or duration, and for a
 * start at midnight, which is a day without a time.
 */
export function endFromDuration(task: TaskDates & {duration?: number}): Date | null {
	const start = parseDateOrNull(task.start_date)
	const startsAtATime = start !== null
		&& !parseDateOrNull(task.end_date)
		&& (start.getHours() !== 0 || start.getMinutes() !== 0)
	return start !== null && task.duration && (startsAtATime || plannedBlockSeconds(task) !== null)
		? new Date(start.getTime() + task.duration * 1000)
		: null
}
