import {describe, it, expect} from 'vitest'

import {formatPlannerDate, parsePlannerDate, parsePlannerMode, plannerQuery} from './plannerUrlState'

describe('parsePlannerDate', () => {
	it('reads a calendar day as that local day', () => {
		const date = parsePlannerDate('2026-12-14')
		expect(date).toEqual(new Date(2026, 11, 14))
		expect(formatPlannerDate(date!)).toBe('2026-12-14')
	})

	it('takes the first of repeated values', () => {
		expect(parsePlannerDate(['2026-03-01', '2027-01-01'])).toEqual(new Date(2026, 2, 1))
	})

	it.each([
		undefined,
		null,
		'',
		'today',
		'2026-12-1',
		'14.12.2026',
		'2026-02-30',
		'2026-13-01',
		'2026-12-14T10:00',
	])('ignores %s', value => {
		expect(parsePlannerDate(value)).toBeNull()
	})
})

describe('parsePlannerMode', () => {
	it.each(['month', 'week', 'day'] as const)('reads %s', mode => {
		expect(parsePlannerMode(mode)).toBe(mode)
	})

	it.each([undefined, null, '', 'year', 'WEEK'])('ignores %s', value => {
		expect(parsePlannerMode(value)).toBeNull()
	})
})

describe('plannerQuery', () => {
	it('sets the date and mode and keeps the rest of the query', () => {
		expect(plannerQuery({include_subprojects: 'true', date: '2020-01-01'}, new Date(2026, 11, 14, 15, 30), 'day'))
			.toEqual({include_subprojects: 'true', date: '2026-12-14', mode: 'day'})
	})
})
