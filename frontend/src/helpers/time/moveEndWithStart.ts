import dayjs from 'dayjs'

import {daysBetween} from '@/helpers/taskDates'

function minutesOfDay(date: dayjs.Dayjs): number {
	return date.hour() * 60 + date.minute()
}

// The end date of a task whose start moved from previousStart to nextStart,
// keeping the task's length: the end moves by the same number of calendar days
// and by the same change of the time of day. Counting in days and clock time
// rather than elapsed time keeps the end at its time of day when the move
// crosses a clock change, and leaves its seconds alone when the picker rounds
// the start to the minute.
export function moveEndWithStart(end: Date, previousStart: Date, nextStart: Date): Date {
	const from = dayjs(previousStart)
	const to = dayjs(nextStart)
	const days = daysBetween(from, to)
	const minutes = minutesOfDay(to) - minutesOfDay(from)
	return dayjs(end).add(days, 'day').add(minutes, 'minute').toDate()
}
