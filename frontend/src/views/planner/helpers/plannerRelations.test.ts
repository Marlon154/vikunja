import {describe, expect, it} from 'vitest'
import dayjs from 'dayjs'

import type {Task} from '@/client/generated'
import {normalizeTask, type TaskResponse} from '@/client/queries/tasks'
import {datesBehind, orderConflict, planSequence, unplannedSubtasks, type PlannerHours} from './plannerRelations'

// Monday to Friday, 8:00 to 17:00. 2026-12-18 is a Friday.
const HOURS: PlannerHours = {
	startMinutes: 8 * 60,
	endMinutes: 17 * 60,
	workDays: 0b0111110,
}
const at = (day: number, time: string) => dayjs(`2026-12-${day}T${time}`)

function task(id: number, data: Task = {}): TaskResponse {
	return normalizeTask({
		id,
		title: `Task ${id}`,
		...data,
	})
}

function slot(day: number, from: string, to: string) {
	return {
		start_date: at(day, from).toISOString(),
		end_date: at(day, to).toISOString(),
	}
}

const lookup = (...tasks: TaskResponse[]) => (id: number) => tasks.find(item => item.id === id)
const format = (date: Date | undefined) => dayjs(date).format('DD HH:mm')

describe('orderConflict', () => {
	const blocker = task(1, slot(14, '10:00', '12:00'))
	const waiting = (data: Task) => task(2, {
		related_tasks: {blocked: [{id: 1}]},
		...data,
	})

	it('finds a task planned before the one it waits for ends', () => {
		expect(orderConflict(waiting(slot(14, '11:00', '13:00')), lookup(blocker))?.id).toBe(1)
		expect(orderConflict(waiting(slot(14, '12:00', '13:00')), lookup(blocker))).toBeNull()
	})

	it('uses the task as it is now, not the older copy in the relation', () => {
		const later = waiting({
			...slot(14, '11:00', '13:00'),
			related_tasks: {blocked: [{id: 1, ...slot(14, '8:00', '9:00')}]},
		})
		expect(orderConflict(later, lookup(blocker))?.id).toBe(1)
		expect(orderConflict(later, lookup({...blocker, done: true}))).toBeNull()
	})

	it('names the one that ends last', () => {
		const last = task(3, slot(15, '10:00', '12:00'))
		const both = waiting({
			...slot(14, '8:00', '9:00'),
			related_tasks: {blocked: [{id: 1}], follows: [{id: 3}]},
		})
		expect(orderConflict(both, lookup(blocker, last))?.id).toBe(3)
	})

	it('compares whole days by day', () => {
		const wholeDay = task(1, slot(15, '00:00', '00:00'))
		expect(orderConflict(waiting(slot(15, '9:00', '10:00')), lookup(wholeDay))).toBeNull()
		expect(orderConflict(waiting(slot(14, '9:00', '10:00')), lookup(wholeDay))?.id).toBe(1)
	})

	it('has nothing to say while either has no place in the plan', () => {
		expect(orderConflict(waiting({}), lookup(blocker))).toBeNull()
		expect(orderConflict(waiting(slot(14, '11:00', '13:00')), lookup(task(1)))).toBeNull()
	})
})

describe('datesBehind', () => {
	it('starts when the other one ends and keeps the length', () => {
		const dates = datesBehind(task(2, slot(14, '9:00', '10:30')), task(1, slot(14, '10:00', '12:00')), HOURS)
		expect([format(dates.start_date), format(dates.end_date)]).toEqual(['14 12:00', '14 13:30'])
	})

	it('goes to the next work day when the day is over before it would be done', () => {
		const dates = datesBehind(task(2, slot(18, '9:00', '10:30')), task(1, slot(18, '14:00', '16:00')), HOURS)
		expect([format(dates.start_date), format(dates.end_date)]).toEqual(['21 08:00', '21 09:30'])
	})

	it('moves by whole days behind an all-day task', () => {
		const dates = datesBehind(task(2, slot(14, '9:00', '10:00')), task(1, slot(16, '00:00', '00:00')), HOURS)
		expect([format(dates.start_date), format(dates.end_date)]).toEqual(['16 09:00', '16 10:00'])
	})
})

describe('unplannedSubtasks', () => {
	it('takes open subtasks without dates, each after what it waits for', () => {
		const parent = task(1, {related_tasks: {subtask: [{id: 2}, {id: 3}, {id: 4, done: true}, {id: 5}]}})
		const find = lookup(
			task(2, {related_tasks: {follows: [{id: 3}]}}),
			task(3),
			task(5, slot(14, '9:00', '10:00')),
		)
		expect(unplannedSubtasks(parent, find).map(({id}) => id)).toEqual([3, 2])
	})

	it('takes a subtask that only has a due date, as that does not plan it', () => {
		const parent = task(1, {related_tasks: {subtask: [{id: 2}, {id: 3}, {id: 4}]}})
		const due = at(18, '12:00').toISOString()
		const find = lookup(
			task(2, {due_date: due}),
			task(3, {start_date: at(14, '9:00').toISOString(), due_date: due}),
			task(4, {end_date: at(14, '9:00').toISOString()}),
		)
		expect(unplannedSubtasks(parent, find).map(({id}) => id)).toEqual([2])
	})

	it('goes down to the subtasks of subtasks, and stops at a loop', () => {
		const parent = task(1, {related_tasks: {subtask: [{id: 2}, {id: 3}]}})
		const find = lookup(task(2, {related_tasks: {subtask: [{id: 4}, {id: 1}]}}), task(3), task(4))
		expect(unplannedSubtasks(parent, find).map(({id}) => id)).toEqual([4, 3])
	})
})

describe('planSequence', () => {
	const plan = (from: dayjs.Dayjs, ...minutes: number[]) => planSequence(
		minutes.map((length, index) => task(index + 1, {duration: length * 60})),
		from,
		({duration}) => duration,
		HOURS,
	).map(({start, end}) => `${format(start)} - ${format(end)}`)

	it('puts tasks back to back', () => {
		expect(plan(at(14, '09:00'), 60, 30)).toEqual(['14 09:00 - 14 10:00', '14 10:00 - 14 10:30'])
	})

	it('continues on the next work day, over the weekend', () => {
		expect(plan(at(18, '15:00'), 60, 120, 30)).toEqual([
			'18 15:00 - 18 16:00',
			'21 08:00 - 21 10:00',
			'21 10:00 - 21 10:30',
		])
	})

	it('leaves the first one where it was dropped, even in the evening', () => {
		expect(plan(at(14, '20:00'), 60, 60)).toEqual(['14 20:00 - 14 21:00', '15 08:00 - 15 09:00'])
	})

	it('starts work longer than a day with the day', () => {
		expect(plan(at(14, '09:00'), 60, 600)).toEqual(['14 09:00 - 14 10:00', '15 08:00 - 15 18:00'])
	})
})
