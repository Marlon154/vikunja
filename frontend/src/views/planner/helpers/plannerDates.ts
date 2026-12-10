import dayjs from 'dayjs'

import type {TaskResponse} from '@/client/queries/tasks'
import {parseDateOrNull} from '@/helpers/parseDateOrNull'

// Minutes on the clock since local midnight. This is not the elapsed time: on a
// day the clocks change, 10:00 sits at 600 on the grid although 9 or 11 hours
// have passed since midnight.
export function minutesOfDay(date: Date | dayjs.Dayjs): number {
	const d = dayjs(date)
	return d.hour() * 60 + d.minute()
}

// The clock time `minutes` after local midnight on `day`, the inverse of
// minutesOfDay. 24 * 60 is midnight of the next day.
export function atMinutesOfDay(day: Date | dayjs.Dayjs, minutes: number): dayjs.Dayjs {
	return dayjs(day).startOf('day').hour(Math.floor(minutes / 60)).minute(minutes % 60)
}

// Whole calendar days from one day to another, whatever their times of day.
export function daysBetween(from: Date | dayjs.Dayjs, to: Date | dayjs.Dayjs): number {
	return dayjs(to).startOf('day').diff(dayjs(from).startOf('day'), 'day')
}

// The days a month grid shows: whole weeks from the week holding the 1st to the
// week holding the last day, 4 to 6 rows depending on the month.
export function monthGridDays(month: Date | dayjs.Dayjs, weekStart: number): Date[] {
	const first = dayjs(month).startOf('month')
	const start = first.subtract((first.day() - weekStart + 7) % 7, 'day')
	const daysToShow = daysBetween(start, first.endOf('month')) + 1
	const weeks = Math.ceil(daysToShow / 7)
	return Array.from({length: weeks * 7}, (_, i) => start.add(i, 'day').toDate())
}

export interface MovedDates {
	start_date?: Date
	end_date?: Date
	due_date?: Date
}

// Moves a task to another day by whole days: each date it has keeps its time of
// day and the task keeps its length. The due date only moves along when it is
// the task's only date; a deadline doesn't change because the work is replanned.
export function moveTaskByDays(task: TaskResponse, days: number): MovedDates {
	const startDate = parseDateOrNull(task.start_date)
	const endDate = parseDateOrNull(task.end_date)
	const dueDate = parseDateOrNull(task.due_date)

	const moved: MovedDates = {}
	if (startDate) {
		moved.start_date = dayjs(startDate).add(days, 'day').toDate()
	}
	if (endDate) {
		moved.end_date = dayjs(endDate).add(days, 'day').toDate()
	}
	if (!startDate && !endDate && dueDate) {
		moved.due_date = dayjs(dueDate).add(days, 'day').toDate()
	}
	return moved
}
