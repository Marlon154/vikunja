import dayjs from 'dayjs'

// `weekStart` is the user's first day of the week (0 = Sunday … 6 = Saturday).
export function startOfWeek(date: Date, weekStart: number): dayjs.Dayjs {
	const day = dayjs(date).startOf('day')
	const diff = (day.day() - weekStart + 7) % 7
	return day.subtract(diff, 'day')
}

// The month grid always renders whole weeks, so it runs from the week holding
// the 1st to the week holding the last day — 4 to 6 rows depending on the month.
export function monthGridDays(month: Date, weekStart: number): Date[] {
	const monthStart = dayjs(month).startOf('month')
	const start = startOfWeek(monthStart.toDate(), weekStart)
	const lastDay = monthStart.endOf('month').startOf('day')
	// Inclusive day count: the last day needs a row even when it opens a new week.
	const weeks = Math.ceil((lastDay.diff(start, 'day') + 1) / 7)
	return Array.from({length: weeks * 7}, (_, i) => start.add(i, 'day').toDate())
}
