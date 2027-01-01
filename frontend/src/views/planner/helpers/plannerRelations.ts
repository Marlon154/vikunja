import dayjs from 'dayjs'

import type {Task} from '@/client/generated'
import {normalizeTask, type TaskResponse} from '@/client/queries/tasks'
import {parseDateOrNull} from '@/helpers/parseDateOrNull'
import {openPrerequisites, relatedTasks, subtasksOf} from '@/helpers/taskRelations'
import type {MovedDates} from '@/helpers/taskDates'
import {plannedBlockSeconds} from '@/helpers/time/taskDuration'
import {RELATION_KIND} from '@/types/IRelationKind'
import {atMinutesOfDay, daysBetween, minutesOfDay, moveTaskByDays} from './plannerDates'
import {nextWorkDay} from './workWeek'

/**
 * The task as the planner knows it. The copies inside another task's relations have no relations
 * of their own and may be older.
 */
export type TaskLookup = (id: number) => TaskResponse | undefined

function known(task: Task, find: TaskLookup): TaskResponse {
	return find(task.id ?? 0) ?? normalizeTask(task)
}

/** The hours planned work goes into, in minutes of the day, and the work days as a bitmask. */
export interface PlannerHours {
	startMinutes: number
	endMinutes: number
	workDays: number
}

interface PlannedSpan {
	start: dayjs.Dayjs
	end: dayjs.Dayjs
	// Has times of day, rather than whole days.
	timed: boolean
}

// A deadline alone does not say when the work happens.
function plannedSpan(task: TaskResponse): PlannedSpan | null {
	const start = parseDateOrNull(task.start_date)
	const end = parseDateOrNull(task.end_date) ?? start
	if (!start || !end) {
		return null
	}
	return {
		start: dayjs(start),
		end: dayjs(end),
		timed: plannedBlockSeconds(task) !== null,
	}
}

export function waitsFor(task: TaskResponse, find: TaskLookup): TaskResponse[] {
	if (task.done) {
		return []
	}
	return openPrerequisites(task).map(other => known(other, find)).filter(other => !other.done)
}

/**
 * The task that `task` has to wait for but is planned before the end of. The one that ends last,
 * so that moving behind it settles all of them.
 */
export function orderConflict(task: TaskResponse, find: TaskLookup): TaskResponse | null {
	const own = plannedSpan(task)
	if (!own) {
		return null
	}
	let latest: {task: TaskResponse, end: dayjs.Dayjs} | null = null
	for (const other of waitsFor(task, find)) {
		const span = plannedSpan(other)
		if (!span) {
			continue
		}
		// Against a whole day there is no telling which comes first within it.
		const early = own.timed && span.timed
			? own.start.isBefore(span.end)
			: own.start.isBefore(span.end, 'day')
		if (early && (!latest || span.end.isAfter(latest.end))) {
			latest = {
				task: other,
				end: span.end,
			}
		}
	}
	return latest?.task ?? null
}

/** The first start from `cursor` on at which work of that length ends before the day does. */
function nextStart(cursor: dayjs.Dayjs, seconds: number, hours: PlannerHours): dayjs.Dayjs {
	const minutes = minutesOfDay(cursor)
	if (minutes === 0) {
		return atMinutesOfDay(cursor, hours.startMinutes)
	}
	// Work longer than a whole day fits nowhere, so it starts with the day.
	if (minutes <= hours.startMinutes || minutes + seconds / 60 <= hours.endMinutes) {
		return cursor
	}
	return atMinutesOfDay(nextWorkDay(cursor.add(1, 'day'), hours.workDays), hours.startMinutes)
}

/** The dates that put `task` behind `other`, keeping its length. */
export function datesBehind(task: TaskResponse, other: TaskResponse, hours: PlannerHours): MovedDates {
	const own = plannedSpan(task)
	const before = plannedSpan(other)
	if (!own || !before) {
		return {}
	}
	if (!own.timed || !before.timed) {
		return moveTaskByDays(task, daysBetween(own.start, before.end))
	}
	const seconds = own.end.diff(own.start, 'second')
	const start = nextStart(before.end, seconds, hours)
	return {
		start_date: start.toDate(),
		end_date: start.add(seconds, 'second').toDate(),
	}
}

/** Every task after the ones it has to wait for, otherwise in the order given. */
export function orderByPrerequisites(tasks: readonly TaskResponse[]): TaskResponse[] {
	const byId = new Map(tasks.map(task => [task.id, task]))
	const visited = new Set<number>()
	const ordered: TaskResponse[] = []
	function visit(task: TaskResponse) {
		if (visited.has(task.id)) {
			return
		}
		visited.add(task.id)
		for (const {id} of openPrerequisites(task)) {
			const first = byId.get(id ?? 0)
			if (first) {
				visit(first)
			}
		}
		ordered.push(task)
	}
	tasks.forEach(visit)
	return ordered
}

/**
 * The open work below a task that has no dates yet, in the order to do it. A subtask with open
 * subtasks of its own stands for those.
 */
export function unplannedSubtasks(parent: TaskResponse, find: TaskLookup): TaskResponse[] {
	const seen = new Set([parent.id])
	function collect(task: TaskResponse): TaskResponse[] {
		return subtasksOf(task).map(child => known(child, find)).flatMap(child => {
			if (child.done || seen.has(child.id)) {
				return []
			}
			seen.add(child.id)
			if (subtasksOf(child).some(below => !below.done)) {
				return collect(child)
			}
			const isDated = [child.start_date, child.end_date, child.due_date].some(date => parseDateOrNull(date))
			return isDated ? [] : [child]
		})
	}
	return orderByPrerequisites(collect(parent))
}

export interface SequenceStep {
	task: TaskResponse
	start: Date
	end: Date
	seconds: number
}

/**
 * Plans tasks one after another from `from` on. What does not fit before the end of the day goes
 * to the next work day; the first one always goes where it was dropped.
 */
export function planSequence(
	tasks: readonly TaskResponse[],
	from: dayjs.Dayjs,
	secondsFor: (task: TaskResponse) => number,
	hours: PlannerHours,
): SequenceStep[] {
	let cursor = from
	return tasks.map((task, index) => {
		const seconds = secondsFor(task)
		const start = index === 0 ? cursor : nextStart(cursor, seconds, hours)
		cursor = start.add(seconds, 'second')
		return {
			task,
			start: start.toDate(),
			end: cursor.toDate(),
			seconds,
		}
	})
}

const LINKED_KINDS = [
	RELATION_KIND.PARENTTASK,
	RELATION_KIND.SUBTASK,
	RELATION_KIND.BLOCKED,
	RELATION_KIND.BLOCKING,
	RELATION_KIND.FOLLOWS,
	RELATION_KIND.PROCEDES,
]

/** The tasks whose place in the plan has to do with this one's. */
export function linkedTaskIds(task: Task): Set<number> {
	return new Set(LINKED_KINDS.flatMap(kind => relatedTasks(task, kind)).map(({id}) => id ?? 0))
}
