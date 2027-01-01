import {describe, it, expect} from 'vitest'

import type {Task} from '@/client/generated'
import {normalizeTask, type TaskResponse} from '@/client/queries/tasks'
import {PRIORITIES} from '@/constants/priorities'
import {
	IMPORTANCE_TIER,
	groupByDay,
	importanceOf,
	rankByImportance,
} from './importance'

// Wednesday, 16 December 2026, 10:05 local time.
const NOW = new Date(2026, 11, 16, 10, 5)

function at(day: number, hour = 0, minute = 0): string {
	return new Date(2026, 11, day, hour, minute).toISOString()
}

let nextId = 1

function task(fields: Task = {}): TaskResponse {
	return normalizeTask({
		id: nextId++,
		title: 'Task',
		...fields,
	})
}

describe('importanceOf', () => {
	it('counts the days a task is overdue by calendar day', () => {
		const result = importanceOf(task({due_date: at(13, 17)}), NOW)
		expect(result.tier).toBe(IMPORTANCE_TIER.OVERDUE)
		expect(result.reasons).toEqual([{kind: 'overdue', since: new Date(at(13, 17)), days: 3}])
	})

	it('makes a task due earlier today overdue', () => {
		const result = importanceOf(task({due_date: at(16, 9)}), NOW)
		expect(result.reasons).toEqual([{kind: 'overdue', since: new Date(at(16, 9)), days: 0}])
	})

	it('keeps a task due today without a time due today until the day ends', () => {
		const result = importanceOf(task({due_date: at(16)}), NOW)
		expect(result.tier).toBe(IMPORTANCE_TIER.TODAY)
		expect(result.reasons).toEqual([{kind: 'dueToday', at: null}])
	})

	it('names the time of a task due later today', () => {
		const result = importanceOf(task({due_date: at(16, 14)}), NOW)
		expect(result.reasons).toEqual([{kind: 'dueToday', at: new Date(at(16, 14))}])
	})

	it('ranks a plan that passed with today, not with what is overdue', () => {
		const slot = {start_date: at(14, 9), end_date: at(14, 10)}
		const result = importanceOf(task({...slot, due_date: at(28, 12)}), NOW)
		expect(result.tier).toBe(IMPORTANCE_TIER.TODAY)
		expect(result.reasons).toEqual([{kind: 'planMissed', since: new Date(new Date(at(14, 10)).getTime() - 1), days: 2}])

		expect(importanceOf(task({...slot, due_date: at(15, 9)}), NOW).reasons.map(({kind}) => kind)).toEqual(['overdue'])
	})

	it('keeps a task overdue which is planned for later', () => {
		const result = importanceOf(task({start_date: at(17, 9), end_date: at(17, 10), due_date: at(14, 9)}), NOW)
		expect(result.tier).toBe(IMPORTANCE_TIER.OVERDUE)
	})

	it('puts a task with a time slot today into today', () => {
		const result = importanceOf(task({start_date: at(16, 13), end_date: at(16, 14, 30), due_date: at(18)}), NOW)
		expect(result.tier).toBe(IMPORTANCE_TIER.TODAY)
		expect(result.reasons.map(reason => reason.kind)).toEqual(['dueSoon', 'plannedToday'])
	})

	it('does not count an all-day plan for today as a time slot', () => {
		expect(importanceOf(task({start_date: at(16), end_date: at(16)}), NOW).tier).toBe(IMPORTANCE_TIER.LATER)
	})

	it('puts DO NOW first whatever its date', () => {
		expect(importanceOf(task({priority: PRIORITIES.DO_NOW, due_date: at(30)}), NOW).tier).toBe(IMPORTANCE_TIER.DO_NOW)
		expect(importanceOf(task({priority: PRIORITIES.DO_NOW}), NOW).tier).toBe(IMPORTANCE_TIER.DO_NOW)
	})

	it('ranks an urgent task without a near date above this week', () => {
		expect(importanceOf(task({priority: PRIORITIES.URGENT}), NOW).tier).toBe(IMPORTANCE_TIER.URGENT)
		expect(importanceOf(task({priority: PRIORITIES.URGENT, due_date: at(16, 18)}), NOW).tier)
			.toBe(IMPORTANCE_TIER.TODAY)
	})

	it('sorts later dates into due soon, this week and later', () => {
		expect(importanceOf(task({due_date: at(18, 12)}), NOW).tier).toBe(IMPORTANCE_TIER.DUE_SOON)
		expect(importanceOf(task({due_date: at(22, 12)}), NOW).tier).toBe(IMPORTANCE_TIER.THIS_WEEK)
		expect(importanceOf(task({due_date: at(28, 12)}), NOW).tier).toBe(IMPORTANCE_TIER.LATER)
		expect(importanceOf(task(), NOW).tier).toBe(IMPORTANCE_TIER.LATER)
	})
})

describe('rankByImportance', () => {
	it('orders by tier, then priority, then the earlier deadline', () => {
		const dueLater = task({title: 'due 16:00', due_date: at(16, 16)})
		const dueSooner = task({title: 'due 14:00', due_date: at(16, 14)})
		const highLater = task({title: 'high due 17:00', due_date: at(16, 17), priority: PRIORITIES.HIGH})
		const overdue = task({title: 'overdue', due_date: at(13, 9)})
		const doNow = task({title: 'do now', priority: PRIORITIES.DO_NOW})
		const someday = task({title: 'someday'})

		const titles = rankByImportance([someday, dueLater, overdue, dueSooner, highLater, doNow], NOW)
			.map(ranked => ranked.task.title)

		expect(titles).toEqual(['do now', 'overdue', 'high due 17:00', 'due 14:00', 'due 16:00', 'someday'])
	})

	it('ranks a task without a priority like a medium one, above a low one', () => {
		const low = task({title: 'low, due sooner', due_date: at(20, 9), priority: PRIORITIES.LOW})
		const unset = task({title: 'unset', due_date: at(21, 9)})
		const medium = task({title: 'medium', due_date: at(22, 9), priority: PRIORITIES.MEDIUM})

		const titles = rankByImportance([low, medium, unset], NOW).map(ranked => ranked.task.title)

		expect(titles).toEqual(['unset', 'medium', 'low, due sooner'])
	})
})

describe('tasks that wait for another one', () => {
	const waiting = (done = false) => ({related_tasks: {blocked: [{
		id: 900,
		title: 'Buy paint',
		done,
	}]}})

	it('come after everything that can be worked on, whatever their tier', () => {
		const blocked = task({due_date: at(14), priority: PRIORITIES.DO_NOW, ...waiting()})
		const later = task()

		const ranked = rankByImportance([blocked, later], NOW)

		expect(ranked.map(entry => entry.task.id)).toEqual([later.id, blocked.id])
		expect(ranked[1].importance.reasons).toContainEqual({
			kind: 'waiting',
			for: 'Buy paint',
		})
	})

	it('rank as usual once that one is done', () => {
		const free = task({due_date: at(14), ...waiting(true)})

		const [first] = rankByImportance([task(), free], NOW)

		expect(first.task.id).toBe(free.id)
		expect(first.importance.reasons.map(reason => reason.kind)).toEqual(['overdue'])
	})
})

describe('groupByDay', () => {
	it('groups the next seven days by the day tasks are due, leaving out today and later', () => {
		const today = task({title: 'today', due_date: at(16, 18)})
		const friday = task({title: 'friday', due_date: at(18, 9)})
		const thursdayLow = task({title: 'thursday low', due_date: at(17, 9)})
		const thursdayHigh = task({title: 'thursday high', due_date: at(17, 15), priority: PRIORITIES.HIGH})
		const lastDay = task({title: 'wednesday next', due_date: at(23, 20)})
		const tooLate = task({title: 'thursday next', due_date: at(24, 9)})

		const groups = groupByDay([today, friday, thursdayLow, thursdayHigh, lastDay, tooLate], NOW)

		expect(groups.map(group => group.day)).toEqual([
			new Date(2026, 11, 17),
			new Date(2026, 11, 18),
			new Date(2026, 11, 23),
		])
		expect(groups[0].tasks.map(ranked => ranked.task.title)).toEqual(['thursday high', 'thursday low'])
	})

	it('lists a planned task on the day of its plan, or its deadline if that is earlier, and only once', () => {
		const planned = task({title: 'planned', start_date: at(18, 9), end_date: at(18, 10)})
		const both = task({title: 'planned before it is due', start_date: at(17, 9), due_date: at(19, 12)})
		const late = task({title: 'planned after it is due', start_date: at(19, 9), due_date: at(18, 12)})

		const groups = groupByDay([planned, both, late], NOW)

		expect(groups.map(group => group.day.getDate())).toEqual([17, 18])
		expect(groups.flatMap(group => group.tasks.map(ranked => ranked.task.title)))
			.toEqual(['planned before it is due', 'planned after it is due', 'planned'])
		expect(groups[1].tasks[1].importance.reasons).toEqual([{kind: 'planned', at: new Date(at(18, 9))}])
	})
})
