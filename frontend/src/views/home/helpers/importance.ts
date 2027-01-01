import dayjs from 'dayjs'

import type {TaskResponse} from '@/client/queries/tasks'
import {parseDateOrNull} from '@/helpers/parseDateOrNull'
import {dueDeadline, hasTimeOfDay, isOverdue, isPlanMissed, plannedUntil} from '@/helpers/taskDates'
import {isWaiting, openPrerequisites} from '@/helpers/taskRelations'
import {PRIORITIES} from '@/constants/priorities'

export type ImportanceReason =
	| {kind: 'overdue', since: Date, days: number}
	| {kind: 'dueToday', at: Date | null}
	| {kind: 'plannedToday', at: Date}
	| {kind: 'planMissed', since: Date, days: number}
	| {kind: 'dueSoon', at: Date}
	| {kind: 'planned', at: Date}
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

export function importanceOf(task: TaskResponse, now: Date): Importance {
	const today = dayjs(now).startOf('day')
	const tomorrow = today.add(1, 'day')
	const reasons: ImportanceReason[] = []
	let tier: number = IMPORTANCE_TIER.LATER

	const due = parseDateOrNull(task.due_date)
	if (due) {
		const deadline = dueDeadline(due)
		if (isOverdue({due_date: due}, now)) {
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

	// A plan that passed needs a new day today, but missed no deadline.
	const planned = plannedUntil(task)
	if (tier !== IMPORTANCE_TIER.OVERDUE && planned && isPlanMissed({...task, done: false}, now)) {
		reasons.push({kind: 'planMissed', since: planned, days: today.diff(dayjs(planned).startOf('day'), 'day')})
		tier = IMPORTANCE_TIER.TODAY
	}

	const start = parseDateOrNull(task.start_date)
	if (start && !dayjs(start).isBefore(today) && dayjs(start).isBefore(tomorrow) && hasTimeOfDay(start)) {
		reasons.push({kind: 'plannedToday', at: start})
		tier = Math.min(tier, IMPORTANCE_TIER.TODAY)
	} else if (start && !dayjs(start).isBefore(tomorrow)) {
		reasons.push({kind: 'planned', at: start})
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

export interface UpcomingDay {
	day: Date
	tasks: RankedTask[]
}

/**
 * Tasks due or planned from tomorrow through the next `days` days, by day. A task with both dates
 * in that time is listed once, on the earlier one.
 */
export function groupByDay(tasks: TaskResponse[], now: Date, days = 7): UpcomingDay[] {
	const tomorrow = dayjs(now).startOf('day').add(1, 'day')
	const end = tomorrow.add(days, 'day')
	const groups = new Map<string, UpcomingDay>()
	for (const ranked of rankByImportance(tasks, now)) {
		const [day] = [ranked.task.due_date, ranked.task.start_date]
			.map(date => dayjs(parseDateOrNull(date)).startOf('day'))
			.filter(date => date.isValid() && !date.isBefore(tomorrow) && date.isBefore(end))
			.sort((a, b) => a.valueOf() - b.valueOf())
		if (!day) {
			continue
		}
		const key = day.format('YYYY-MM-DD')
		const group = groups.get(key) ?? {day: day.toDate(), tasks: []}
		group.tasks.push(ranked)
		groups.set(key, group)
	}
	return [...groups.values()].sort((a, b) => a.day.getTime() - b.day.getTime())
}
