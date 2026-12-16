import dayjs from 'dayjs'

import {DEFAULT_WORK_DAYS, WEEKDAY_MASK_ALL} from '@/helpers/repeat'
import {dayKey} from './dayLayout'

// The planner's "work week": the days outside the account's work week are folded into narrow
// strips that open on demand. Work weeks are bitmasks with bit d for weekday d (0 = Sunday), as
// `work_days` in the account settings and the repeat rules use them.

// An empty or missing mask means the default Monday to Friday, as for repeating tasks.
export function workDayMask(mask: number | null | undefined): number {
	return ((mask ?? 0) & WEEKDAY_MASK_ALL) || DEFAULT_WORK_DAYS
}

export function isWorkWeekday(weekday: number, mask: number): boolean {
	return (workDayMask(mask) & (1 << weekday)) !== 0
}

export function isWorkDay(day: Date | dayjs.Dayjs, mask: number): boolean {
	return isWorkWeekday(dayjs(day).day(), mask)
}

export interface PlannerColumn {
	day: Date
	key: string
	// Outside the work week, drawn shaded.
	nonWork: boolean
	// Drawn as a strip instead of a day column.
	folded: boolean
}

// The columns of a week grid. `workDays` is null when the planner is not showing a work week: then
// no day is shaded or folded. Days outside the work week are folded unless their key is in `opened`.
export function weekColumns(
	days: Date[],
	workDays: number | null,
	opened: ReadonlySet<string>,
): PlannerColumn[] {
	return days.map(day => {
		const key = dayKey(day)
		const nonWork = workDays !== null && !isWorkDay(day, workDays)
		return {
			day,
			key,
			nonWork,
			folded: nonWork && !opened.has(key),
		}
	})
}

export interface PlannerWeekdayColumn {
	weekday: number
	nonWork: boolean
	folded: boolean
}

// The seven weekday columns of a month grid from the first day of the week, folded and shaded
// the same way as weekColumns, but by weekday: the month opens every Saturday at once.
export function monthColumns(
	weekStart: number,
	workDays: number | null,
	opened: ReadonlySet<number>,
): PlannerWeekdayColumn[] {
	return Array.from({length: 7}, (_, i) => {
		const weekday = (weekStart + i) % 7
		const nonWork = workDays !== null && !isWorkWeekday(weekday, workDays)
		return {
			weekday,
			nonWork,
			folded: nonWork && !opened.has(weekday),
		}
	})
}

// The day itself if it is a work day, else the next work day after it.
export function nextWorkDay(day: Date | dayjs.Dayjs, mask: number): dayjs.Dayjs {
	let current = dayjs(day).startOf('day')
	// A mask always has a work day (see workDayMask), so this ends within a week.
	for (let i = 0; i < 7 && !isWorkDay(current, mask); i++) {
		current = current.add(1, 'day')
	}
	return current
}

// `count` work days from the anchor on, and the days off between them. An anchor on a day off
// starts at the next work day; a window never starts or ends with a day off.
export function workDayWindow(anchor: Date | dayjs.Dayjs, count: number, mask: number): Date[] {
	const days: Date[] = []
	let workDays = 0
	for (let day = nextWorkDay(anchor, mask); workDays < count; day = day.add(1, 'day')) {
		days.push(day.toDate())
		if (isWorkDay(day, mask)) {
			workDays++
		}
	}
	return days
}

// Moves from a day by whole work days, skipping the days off. The day to start from counts as
// the next work day if it is a day off.
export function addWorkDays(day: Date | dayjs.Dayjs, delta: number, mask: number): Date {
	let current = nextWorkDay(day, mask)
	const step = delta < 0 ? -1 : 1
	for (let moved = 0; moved < Math.abs(delta); moved++) {
		do {
			current = current.add(step, 'day')
		} while (!isWorkDay(current, mask))
	}
	return current.toDate()
}
