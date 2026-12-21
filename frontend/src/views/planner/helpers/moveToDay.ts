import dayjs from 'dayjs'

import type {TaskResponse} from '@/client/queries/tasks'
import {parseDateOrNull} from '@/helpers/parseDateOrNull'

export interface MovedDates {
	start_date?: Date
	end_date?: Date
	due_date?: Date
}

/**
 * Shifts a dated task by whole days so the day it was grabbed on lands on
 * `targetDay`, keeping its time of day and its length. `fromDay` is the day the
 * drag started on, which for a multi-day task need not be its first; without it
 * the task's own anchor date is used. A due-only task moves its due date; with a
 * start or end, the due date is left alone.
 *
 * Returns null when there is nothing to move: no dates, or already on that day.
 */
export function moveTaskToDay(task: TaskResponse, targetDay: Date, fromDay?: Date): MovedDates | null {
	const start = parseDateOrNull(task.start_date)
	const end = parseDateOrNull(task.end_date)
	const due = parseDateOrNull(task.due_date)

	const anchor = fromDay ?? start ?? end ?? due
	if (!anchor) {
		return null
	}
	const delta = dayjs(targetDay).startOf('day').diff(dayjs(anchor).startOf('day'), 'day')
	if (delta === 0) {
		return null
	}

	// Calendar days, not 24h steps, so wall times survive a DST change.
	const shift = (date: Date) => dayjs(date).add(delta, 'day').toDate()

	if (!start && !end) {
		return due ? {due_date: shift(due)} : null
	}
	const moved: MovedDates = {}
	if (start) {
		moved.start_date = shift(start)
	}
	if (end) {
		moved.end_date = shift(end)
	}
	return moved
}
