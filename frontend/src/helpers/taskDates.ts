import dayjs from 'dayjs'

import {parseDateOrNull} from '@/helpers/parseDateOrNull'

/**
 * A task has one deadline (the due date) and one plan (start and end date). Only the deadline can
 * make it overdue. The cases in pkg/models/testdata/task_date_vectors.json say what that means.
 */
export interface TaskDates {
	done?: boolean
	start_date?: string | Date | null
	end_date?: string | Date | null
	due_date?: string | Date | null
}

const LAST_MINUTE_OF_DAY = 23 * 60 + 59

function minutesOfDay(date: Date): number {
	return date.getHours() * 60 + date.getMinutes()
}

// A date at midnight or at 23:59 names a day, not a time of day.
export function hasTimeOfDay(date: Date): boolean {
	const minutes = minutesOfDay(date)
	return minutes !== 0 && minutes !== LAST_MINUTE_OF_DAY
}

// A due date that names a whole day passes when that day ends.
export function dueDeadline(due: Date): dayjs.Dayjs {
	return hasTimeOfDay(due) ? dayjs(due) : dayjs(due).endOf('day')
}

/** Planned for whole days: the planner stores 00:00 to 00:00, the Gantt chart 00:00 to 23:59. */
export function isAllDayPlan(task: TaskDates): boolean {
	const start = parseDateOrNull(task.start_date)
	const end = parseDateOrNull(task.end_date)
	return start !== null && end !== null && minutesOfDay(start) === 0 && !hasTimeOfDay(end)
}

interface PlanEnd {
	// The last moment of a plan with times, or any moment of the last day of one without.
	last: dayjs.Dayjs
	wholeDay: boolean
}

function planEnd(task: TaskDates): PlanEnd | null {
	const start = parseDateOrNull(task.start_date)
	const end = parseDateOrNull(task.end_date)
	const date = end ?? start
	if (!date) {
		return null
	}
	const wholeDay = start && end ? isAllDayPlan(task) : !hasTimeOfDay(date)
	// A slot is over when its end is reached, so one until midnight belongs to the day before.
	return {
		last: !wholeDay && start && end && end > start ? dayjs(date).subtract(1, 'millisecond') : dayjs(date),
		wholeDay,
	}
}

/** The last day of the task's plan. */
export function plannedUntil(task: TaskDates): Date | null {
	return planEnd(task)?.last.toDate() ?? null
}

/** Only the deadline makes a task overdue, whatever it is planned for. */
export function isOverdue(task: TaskDates, now = new Date()): boolean {
	const due = parseDateOrNull(task.due_date)
	return !task.done && due !== null && dueDeadline(due).isBefore(now)
}

/** The days the task was planned for are over, and it is not done. Says nothing about its deadline. */
export function isPlanMissed(task: TaskDates, now = new Date()): boolean {
	return !task.done && (planEnd(task)?.last.isBefore(dayjs(now).startOf('day')) ?? false)
}

export interface MovedDates {
	start_date?: Date
	end_date?: Date
	due_date?: Date
}

/** Moves the whole task, plan and deadline, by calendar days. Every date keeps its time of day. */
export function moveTask(task: TaskDates, days: number): MovedDates {
	const moved: MovedDates = {}
	for (const field of ['start_date', 'end_date', 'due_date'] as const) {
		const date = parseDateOrNull(task[field])
		if (date) {
			moved[field] = dayjs(date).add(days, 'day').toDate()
		}
	}
	return moved
}

/** Whole calendar days from one day to another, whatever their times of day. */
export function daysBetween(from: Date | dayjs.Dayjs, to: Date | dayjs.Dayjs): number {
	// Rounded, as a day begins at 01:00 where the clocks change at midnight.
	return Math.round(dayjs(to).startOf('day').diff(dayjs(from).startOf('day'), 'day', true))
}

/** Moves the whole task so that it is due at `due`, for the api. A task without a deadline only gets one. */
export function moveTaskTo(task: TaskDates, due: Date) {
	const current = parseDateOrNull(task.due_date)
	const days = current ? daysBetween(current, due) : 0
	const {start_date, end_date} = days === 0 ? {} as MovedDates : moveTask(task, days)
	return {
		...(start_date && {start_date: start_date.toISOString()}),
		...(end_date && {end_date: end_date.toISOString()}),
		due_date: due.toISOString(),
	}
}

/** Whether the task is planned to end after it is due. */
export function planEndsAfterDeadline(task: TaskDates): boolean {
	const due = parseDateOrNull(task.due_date)
	const plan = planEnd(task)
	if (!due || !plan) {
		return false
	}
	return plan.wholeDay
		? plan.last.startOf('day').isAfter(due)
		: plan.last.isAfter(dueDeadline(due))
}

/** The due date moved to the day the plan ends: at its own time of day if that is late enough, else at the end of the plan. */
export function deadlineForPlan(task: TaskDates): Date | null {
	const due = parseDateOrNull(task.due_date)
	const plan = planEnd(task)
	if (!due || !plan) {
		return null
	}
	const sameTime = plan.last
		.hour(due.getHours())
		.minute(due.getMinutes())
		.second(due.getSeconds())
		.millisecond(due.getMilliseconds())
		.toDate()
	if (plan.wholeDay || !plan.last.isAfter(dueDeadline(sameTime))) {
		return sameTime
	}
	const end = parseDateOrNull(task.end_date ?? task.start_date)
	// Due at midnight would mean all of the day which begins then.
	return end && minutesOfDay(end) === 0 ? plan.last.startOf('minute').toDate() : end
}
