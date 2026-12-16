import {describe, expect, it} from 'vitest'

import {
	defaultPlannerSettings,
	plannerSettingsFromLegacy,
	plannerTimeToMinutes,
	resolvePlannerSettings,
	validPlannerSettings,
} from './plannerSettings'

describe('plannerSettingsFromLegacy', () => {
	it('converts what a device kept locally to the account\'s keys', () => {
		const legacy = JSON.stringify({
			dayStart: '07:30',
			dayEnd: '17:00',
			defaultDurationMinutes: 45,
			slotMinutes: 15,
			showDone: true,
			fullWeek: false,
			daysToShow: 5,
			showOverdue: true,
		})

		expect(plannerSettingsFromLegacy(legacy, 'priority:desc')).toStrictEqual({
			day_start: '07:30',
			day_end: '17:00',
			default_duration_minutes: 45,
			slot_minutes: 15,
			show_done: true,
			week_shape: 'days',
			days_to_show: 5,
			show_overdue: true,
			sidebar_sort: 'priority:desc',
		})
	})

	it('turns the full-week switch into the full week shape', () => {
		expect(plannerSettingsFromLegacy(JSON.stringify({fullWeek: true}), null)).toStrictEqual({week_shape: 'full'})
	})

	it('takes only valid values and leaves out what is missing', () => {
		const legacy = JSON.stringify({
			dayStart: '9',
			dayEnd: '25:00',
			slotMinutes: 0,
			daysToShow: 40,
			showDone: 'yes',
			defaultDurationMinutes: 30,
		})

		expect(plannerSettingsFromLegacy(legacy, 'nonsense')).toStrictEqual({default_duration_minutes: 30})
	})

	it('copes with nothing stored, broken JSON and a JSON-quoted sort', () => {
		expect(plannerSettingsFromLegacy(null, null)).toStrictEqual({})
		expect(plannerSettingsFromLegacy('{broken', null)).toStrictEqual({})
		expect(plannerSettingsFromLegacy('[1, 2]', null)).toStrictEqual({})
		expect(plannerSettingsFromLegacy(null, '"title:asc"')).toStrictEqual({sidebar_sort: 'title:asc'})
		// An earlier build stored the sort as an object.
		expect(plannerSettingsFromLegacy(null, '{"field":"priority"}')).toStrictEqual({})
	})
})

describe('resolvePlannerSettings', () => {
	it('merges a stored value over the defaults and drops invalid keys', () => {
		expect(resolvePlannerSettings({
			slot_minutes: 15,
			week_shape: 'work',
			days_to_show: 2.5,
			day_start: 'morning',
			show_busy: true,
			unknown: 1,
		})).toStrictEqual({
			...defaultPlannerSettings(),
			slot_minutes: 15,
			week_shape: 'work',
			show_busy: true,
		})
	})

	it('gives the defaults for anything that is not an object', () => {
		expect(resolvePlannerSettings(null)).toStrictEqual(defaultPlannerSettings())
		expect(resolvePlannerSettings('x')).toStrictEqual(defaultPlannerSettings())
		expect(validPlannerSettings([])).toStrictEqual({})
	})
})

describe('plannerTimeToMinutes', () => {
	it('reads complete 24h times only', () => {
		expect(plannerTimeToMinutes('08:30')).toBe(510)
		expect(plannerTimeToMinutes('8:05')).toBe(485)
		expect(plannerTimeToMinutes('23:59')).toBe(1439)
		expect(plannerTimeToMinutes('24:00')).toBeNull()
		expect(plannerTimeToMinutes('9')).toBeNull()
		expect(plannerTimeToMinutes('09:6')).toBeNull()
		expect(plannerTimeToMinutes(undefined)).toBeNull()
	})
})
