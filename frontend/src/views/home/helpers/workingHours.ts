import dayjs from 'dayjs'

function minutesFromTime(time: string): number {
	const [hours, minutes] = (time || '0:0').split(':').map(Number)
	return (hours || 0) * 60 + (minutes || 0)
}

/** The working hours of `day`, from the planner's "HH:MM" settings, as epoch milliseconds. */
export function workingHours(day: Date, dayStart: string, dayEnd: string): {start: number, end: number} {
	const midnight = dayjs(day).startOf('day')
	return {
		start: midnight.add(minutesFromTime(dayStart), 'minute').valueOf(),
		end: midnight.add(minutesFromTime(dayEnd), 'minute').valueOf(),
	}
}
