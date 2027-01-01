import dayjs from 'dayjs'

import type {TaskResponse} from '@/client/queries/tasks'
import {parseDateOrNull} from '@/helpers/parseDateOrNull'
import {
	nextOccurrence,
	repeatReferenceDate,
	repeatRuleFor,
	shiftDate,
	taskRepeatContext,
} from '@/helpers/repeat'
import type {PlannedOccurrence} from './types'

// Guard against pathological repeat intervals projecting forever. This is a
// cap, not the horizon — the walk stops at the range end — so it only needs to
// be large enough that realistic short intervals cover the six weeks of a
// month grid and the margin around them (44 days of five-minute steps ≈ 12.7k occurrences).
const MAX_OCCURRENCES = 13_000

const DAY_MS = 24 * 60 * 60 * 1000

interface Projection {
	// The reference date of each projected occurrence, in order.
	refs: Date[]
	// Moves one of the task's dates to the occurrence with reference date newRef.
	move: (date: Date, newRef: Date) => Date
}

/**
 * The occurrences after the stored one that the server schedules when the task
 * is done on time, from the same calculation (helpers/repeat), so ghosts land on
 * the days the task will: workdays skip weekends, months keep their day and
 * clamp at month end, all in the time zone and work week of the task's creator.
 * Only those reaching [from, to] are listed; `reach` is how far the task's
 * dates lie from its reference date.
 */
function project(task: TaskResponse, from: Date, to: Date, reach: number): Projection | null {
	const rule = repeatRuleFor(task, taskRepeatContext(task, {}))
	const ref = repeatReferenceDate(task)
	// A repeat from the completion date restarts whenever the task is done,
	// which is unknowable ahead of time — projected ghosts would show slots the
	// backend will never schedule, so don't project any.
	if (!rule || !ref || rule.fromCompletion) {
		return null
	}

	// A day of margin covers daylight saving changes, as calendar repeats move
	// the task's other dates by whole days at their own time of day.
	const first = from.getTime() - reach - DAY_MS
	const last = to.getTime() + reach + DAY_MS
	const refs: Date[] = []
	// Jumps straight to the window, so a task untouched for years costs no more.
	let cursor = ref.getTime() > first ? ref : new Date(first)
	for (let i = 0; i < MAX_OCCURRENCES; i++) {
		cursor = nextOccurrence(rule, ref, cursor)
		if (cursor.getTime() > last) {
			break
		}
		refs.push(cursor)
	}
	return {refs, move: (date, newRef) => shiftDate(rule, date, ref, newRef)}
}

// How far a task's start and end lie from the date its repeat follows.
function reachOf(task: TaskResponse, start: Date, end: Date): number {
	const ref = repeatReferenceDate(task) ?? start
	return Math.max(Math.abs(start.getTime() - ref.getTime()), Math.abs(end.getTime() - ref.getTime()))
}

/**
 * Projects a timed task's occurrences across [from, to].
 *
 * The stored task itself (at its current start/end) is the only real,
 * editable instance; every projected future occurrence is a read-only ghost.
 * Projection is keyed off the task's current dates so a just-completed
 * recurring task (whose dates the backend has already advanced) does not draw
 * both the finished slot and its next occurrence.
 */
export function expandOccurrences(task: TaskResponse, from: Date, to: Date): PlannedOccurrence[] {
	const start = parseDateOrNull(task.start_date)
	const end = parseDateOrNull(task.end_date)
	if (!start || !end) {
		return []
	}

	const occurrences: PlannedOccurrence[] = []
	const pushIfVisible = (start: Date, end: Date, isGhost: boolean, key: string) => {
		if (end > from && start < to) {
			occurrences.push({key, task, start, end, isGhost})
		}
	}

	pushIfVisible(start, end, false, `${task.id}-0`)

	const projection = project(task, from, to, reachOf(task, start, end))
	if (projection) {
		for (const newRef of projection.refs) {
			pushIfVisible(projection.move(start, newRef), projection.move(end, newRef), true, `${task.id}-${newRef.getTime()}`)
		}
	}

	return occurrences
}

/**
 * Day keys ('YYYY-MM-DD') a task covers within [from, to), following its
 * recurrence, mapped to whether the coverage is only a projected (ghost)
 * occurrence. All-day occurrences sit at midnight with zero duration, which
 * expandOccurrences' range test excludes, so they get their own day-granular
 * expansion here — one recurrence walk per task for the whole range.
 */
export function allDayCoveredDays(task: TaskResponse, from: Date, to: Date): Map<string, boolean> {
	const start = parseDateOrNull(task.start_date)
	const end = parseDateOrNull(task.end_date)
	if (!start || !end) {
		return new Map()
	}
	return coveredDays(task, start, end, from, to)
}

/**
 * The same for a timed task, whose end is exclusive: one that ends at midnight is over when the
 * next day begins, while an all-day task ends at midnight of its last day.
 */
export function timedCoveredDays(task: TaskResponse, from: Date, to: Date): Map<string, boolean> {
	const start = parseDateOrNull(task.start_date)
	const end = parseDateOrNull(task.end_date)
	if (!start || !end) {
		return new Map()
	}
	return coveredDays(task, start, end > start ? new Date(end.getTime() - 1) : end, from, to)
}

/**
 * Day keys within [from, to) a task with a single date (a due date, or only a
 * start or end date) shows on, following its recurrence, mapped to whether the
 * day only has a projected (ghost) occurrence.
 */
export function anchoredDays(task: TaskResponse, date: Date, from: Date, to: Date): Map<string, boolean> {
	return coveredDays(task, date, date, from, to)
}

function coveredDays(task: TaskResponse, start: Date, end: Date, from: Date, to: Date): Map<string, boolean> {
	const covered = new Map<string, boolean>()
	const rangeStart = dayjs(from).startOf('day')
	const rangeEnd = dayjs(to).startOf('day')

	const mark = (start: Date, end: Date, isGhost: boolean) => {
		let day = dayjs(start).startOf('day')
		const last = dayjs(end).startOf('day')
		if (day.isBefore(rangeStart)) {
			day = rangeStart
		}
		for (; !day.isAfter(last) && day.isBefore(rangeEnd); day = day.add(1, 'day')) {
			const key = day.format('YYYY-MM-DD')
			// Real coverage wins over ghost coverage on the same day.
			if (!isGhost || !covered.has(key)) {
				covered.set(key, isGhost)
			}
		}
	}

	mark(start, end, false)

	const projection = project(task, rangeStart.toDate(), rangeEnd.toDate(), reachOf(task, start, end))
	if (projection) {
		for (const newRef of projection.refs) {
			mark(projection.move(start, newRef), projection.move(end, newRef), true)
		}
	}

	return covered
}
