import dayjs from 'dayjs'

import type {TaskResponse} from '@/client/queries/tasks'
import {parseDateOrNull} from '@/helpers/parseDateOrNull'
import {isWaiting, openPrerequisites} from '@/helpers/taskRelations'
import {PRIORITIES} from '@/constants/priorities'

export type ImportanceReason =
	| {kind: 'overdue', since: Date, days: number}
	| {kind: 'dueToday', at: Date | null}
	| {kind: 'plannedToday', at: Date}
	| {kind: 'dueSoon', at: Date}
	| {kind: 'waiting', for: string}

// Lower comes first. Everything up to TODAY is what has to happen today.
export const IMPORTANCE_TIER = {
	DO_NOW: 0,
	OVERDUE: 1,
	TODAY: 2,
	DUE_SOON: 3,
	URGENT: 4,
	THIS_WEEK: 5,
	LATER: 6,
} as const

export interface Importance {
	tier: number
	reasons: ImportanceReason[]
}

export interface RankedTask {
	task: TaskResponse
	importance: Importance
}

const LAST_MINUTE_OF_DAY = 23 * 60 + 59

// A due date at midnight or at 23:59 names a day, not a time of day.
export function hasTimeOfDay(date: Date): boolean {
	const day = dayjs(date)
	const minutes = day.hour() * 60 + day.minute()
	return minutes !== 0 && minutes !== LAST_MINUTE_OF_DAY
}

// A due date that names a whole day passes when that day ends.
export function dueDeadline(due: Date): dayjs.Dayjs {
	return hasTimeOfDay(due) ? dayjs(due) : dayjs(due).endOf('day')
}

export function importanceOf(task: TaskResponse, now: Date): Importance {
	const today = dayjs(now).startOf('day')
	const tomorrow = today.add(1, 'day')
	const reasons: ImportanceReason[] = []
	let tier: number = IMPORTANCE_TIER.LATER

	const due = parseDateOrNull(task.due_date)
	if (due) {
		const deadline = dueDeadline(due)
		if (deadline.isBefore(now)) {
			reasons.push({kind: 'overdue', since: due, days: today.diff(dayjs(due).startOf('day'), 'day')})
			tier = IMPORTANCE_TIER.OVERDUE
		} else if (deadline.isBefore(tomorrow)) {
			reasons.push({kind: 'dueToday', at: hasTimeOfDay(due) ? due : null})
			tier = IMPORTANCE_TIER.TODAY
		} else if (deadline.isBefore(today.add(3, 'day'))) {
			reasons.push({kind: 'dueSoon', at: due})
			tier = IMPORTANCE_TIER.DUE_SOON
		} else if (deadline.isBefore(today.add(8, 'day'))) {
			reasons.push({kind: 'dueSoon', at: due})
			tier = IMPORTANCE_TIER.THIS_WEEK
		}
	}

	// A time slot that ended before today without the task being done is overdue too, as in the planner.
	const end = parseDateOrNull(task.end_date)
	if (tier !== IMPORTANCE_TIER.OVERDUE && end && dayjs(end).isBefore(today)) {
		reasons.unshift({kind: 'overdue', since: end, days: today.diff(dayjs(end).startOf('day'), 'day')})
		tier = IMPORTANCE_TIER.OVERDUE
	}

	const start = parseDateOrNull(task.start_date)
	if (start && !dayjs(start).isBefore(today) && dayjs(start).isBefore(tomorrow) && hasTimeOfDay(start)) {
		reasons.push({kind: 'plannedToday', at: start})
		tier = Math.min(tier, IMPORTANCE_TIER.TODAY)
	}

	if (task.priority >= PRIORITIES.DO_NOW) {
		tier = IMPORTANCE_TIER.DO_NOW
	} else if (task.priority >= PRIORITIES.URGENT) {
		tier = Math.min(tier, IMPORTANCE_TIER.URGENT)
	}

	if (isWaiting(task)) {
		reasons.push({
			kind: 'waiting',
			for: openPrerequisites(task).map(({title}) => title).join(', '),
		})
	}

	return {tier, reasons}
}

// The time a task is anchored to within its tier: its deadline, else its planned start.
function anchorTime(task: TaskResponse): number {
	const due = parseDateOrNull(task.due_date)
	if (due) {
		return dueDeadline(due).valueOf()
	}
	return parseDateOrNull(task.start_date)?.getTime() ?? Number.POSITIVE_INFINITY
}

// A task without a priority is a normal one, so it ranks with medium and above low.
function rankPriority(task: TaskResponse): number {
	return task.priority === PRIORITIES.UNSET ? PRIORITIES.MEDIUM : task.priority
}

/**
 * Most important first: by tier, then priority, then the earlier deadline. A task that waits for
 * another open one comes after all that can be worked on.
 */
export function rankByImportance(tasks: TaskResponse[], now: Date): RankedTask[] {
	return tasks
		.map(task => ({task, importance: importanceOf(task, now)}))
		.sort((a, b) => Number(isWaiting(a.task)) - Number(isWaiting(b.task))
			|| a.importance.tier - b.importance.tier
			|| rankPriority(b.task) - rankPriority(a.task)
			|| anchorTime(a.task) - anchorTime(b.task)
			|| b.task.id - a.task.id)
}

export interface DueDay {
	day: Date
	tasks: RankedTask[]
}

/** Tasks due from tomorrow through the next `days` days, by the day they are due. */
export function groupByDueDay(tasks: TaskResponse[], now: Date, days = 7): DueDay[] {
	const tomorrow = dayjs(now).startOf('day').add(1, 'day')
	const end = tomorrow.add(days, 'day')
	const groups = new Map<string, DueDay>()
	for (const ranked of rankByImportance(tasks, now)) {
		const due = parseDateOrNull(ranked.task.due_date)
		if (!due || dayjs(due).isBefore(tomorrow) || !dayjs(due).isBefore(end)) {
			continue
		}
		const day = dayjs(due).startOf('day')
		const key = day.format('YYYY-MM-DD')
		const group = groups.get(key) ?? {day: day.toDate(), tasks: []}
		group.tasks.push(ranked)
		groups.set(key, group)
	}
	return [...groups.values()].sort((a, b) => a.day.getTime() - b.day.getTime())
}
