import {describe, expect, it} from 'vitest'

import {deadlineForPlan, isAllDayPlan, planEndsAfterDeadline} from './taskDates'

const at = (day: number, hour = 0, minute = 0) => new Date(2026, 11, day, hour, minute)

describe('isAllDayPlan', () => {
	it('reads the planner\'s and the Gantt chart\'s way to store whole days', () => {
		expect(isAllDayPlan({start_date: at(16), end_date: at(16)})).toBe(true)
		expect(isAllDayPlan({start_date: at(16), end_date: at(18)})).toBe(true)
		expect(isAllDayPlan({start_date: at(16), end_date: at(16, 23, 59)})).toBe(true)
	})

	it('is false for a slot with times and for a lone date', () => {
		expect(isAllDayPlan({start_date: at(16), end_date: at(16, 8)})).toBe(false)
		expect(isAllDayPlan({start_date: at(16, 23), end_date: at(17)})).toBe(false)
		expect(isAllDayPlan({start_date: at(16)})).toBe(false)
	})
})

describe('planEndsAfterDeadline', () => {
	it('compares a slot with the time it is due', () => {
		const slot = {start_date: at(16, 9), end_date: at(16, 11)}
		expect(planEndsAfterDeadline({...slot, due_date: at(16, 10)})).toBe(true)
		expect(planEndsAfterDeadline({...slot, due_date: at(16, 11)})).toBe(false)
	})

	it('takes a due date without a time as the whole day', () => {
		const slot = {start_date: at(16, 22), end_date: at(17)}
		expect(planEndsAfterDeadline({...slot, due_date: at(16)})).toBe(false)
		expect(planEndsAfterDeadline({...slot, due_date: at(15, 23, 59)})).toBe(true)
	})

	it('compares an all-day plan by its last day', () => {
		const days = {start_date: at(16), end_date: at(17)}
		expect(planEndsAfterDeadline({...days, due_date: at(17, 9)})).toBe(false)
		expect(planEndsAfterDeadline({...days, due_date: at(16, 9)})).toBe(true)
	})

	it('is false without a plan or a deadline', () => {
		expect(planEndsAfterDeadline({due_date: at(1)})).toBe(false)
		expect(planEndsAfterDeadline({start_date: at(16, 9), end_date: at(16, 11)})).toBe(false)
		expect(planEndsAfterDeadline({start_date: at(16, 9), due_date: '0001-01-01T00:00:00Z'})).toBe(false)
	})
})

describe('deadlineForPlan', () => {
	it('keeps the time of day when the plan is over by then', () => {
		expect(deadlineForPlan({start_date: at(16, 9), end_date: at(16, 11), due_date: at(14, 17)})).toEqual(at(16, 17))
		expect(deadlineForPlan({start_date: at(16), end_date: at(16), due_date: at(14, 9)})).toEqual(at(16, 9))
	})

	it('keeps a deadline without a time a whole day', () => {
		expect(deadlineForPlan({start_date: at(16, 22), end_date: at(17), due_date: at(14)})).toEqual(at(16))
	})

	it('goes to the end of the plan when its own time of day comes before', () => {
		expect(deadlineForPlan({start_date: at(16, 9), end_date: at(16, 11), due_date: at(14, 10)})).toEqual(at(16, 11))
	})
})
