import {beforeEach, describe, expect, it, vi} from 'vitest'

import type {SupportedLocale} from '@/i18n'
import {defaultPlannerSettings} from '@/helpers/plannerSettings'
import {createUserSettingsDraft, diffUserSettings, normalizeUserSettings} from './account'
import {mergeSettingsEdits, settingsMergePatch} from './settingsPatch'

describe('normalizeUserSettings', () => {
	beforeEach(() => {
		vi.stubGlobal('navigator', {language: 'de-DE'})
	})

	it('falls back to the browser language when the api returns an empty language', () => {
		// The api sends a plain string, which can be outside the SupportedLocale union
		const settings = normalizeUserSettings({language: '' as SupportedLocale})

		expect(settings.language).toBe('de-DE')
	})

	it('falls back to the browser language when the api returns null', () => {
		const settings = normalizeUserSettings({language: null as never})

		expect(settings.language).toBe('de-DE')
	})

	it('falls back to the browser language when no language is passed', () => {
		const settings = normalizeUserSettings({})

		expect(settings.language).toBe('de-DE')
	})

	it('keeps the language returned by the api', () => {
		const settings = normalizeUserSettings({language: 'fr-FR'})

		expect(settings.language).toBe('fr-FR')
	})

	it('gives the form a draft that does not share nested objects with the read path', () => {
		const stored = normalizeUserSettings({frontend_settings: {quick_add_default_reminders: [{relative_period: 60}]}})
		const draft = createUserSettingsDraft(stored)

		draft.frontend_settings.quick_add_default_reminders[0].relative_period = 120

		expect(stored.frontend_settings.quick_add_default_reminders[0].relative_period).toBe(60)
	})

	it('drops extra settings links whose url is not http(s)', () => {
		const settings = normalizeUserSettings({
			extra_settings_links: {
				a: {
					text: 'x',
					url: 'javascript:alert(1)',
				},
				b: {
					text: 'y',
					url: '/settings',
				},
			},
		})

		expect(settings.extra_settings_links).toEqual({
			b: {
				text: 'y',
				url: '/settings',
			},
		})
	})
})

describe('planner settings in the account', () => {
	it('leaves them out while the account has none', () => {
		const settings = normalizeUserSettings({frontend_settings: {sidebar_width: 300}})

		expect(settings.frontend_settings.planner).toBeUndefined()
		expect('planner' in createUserSettingsDraft(settings).frontend_settings).toBe(false)
	})

	it('merges stored ones over the defaults, invalid values falling back', () => {
		const settings = normalizeUserSettings({frontend_settings: {planner: {slot_minutes: 15, days_to_show: 0}}})

		expect(settings.frontend_settings.planner).toStrictEqual({...defaultPlannerSettings(), slot_minutes: 15})
	})

	it('gives the form a copy of them', () => {
		const stored = normalizeUserSettings({frontend_settings: {planner: {show_done: false}}})
		const draft = createUserSettingsDraft(stored)

		draft.frontend_settings.planner!.show_done = true

		expect(stored.frontend_settings.planner!.show_done).toBe(false)
	})

	it('sends only the planner keys that changed', () => {
		const initial = createUserSettingsDraft(normalizeUserSettings({}))
		initial.frontend_settings.planner = defaultPlannerSettings()
		const edited = createUserSettingsDraft(initial)
		edited.frontend_settings.planner!.day_start = '07:00'
		edited.frontend_settings.planner!.show_busy = true

		expect(diffUserSettings(initial, edited)).toStrictEqual({
			frontend_settings: {planner: {day_start: '07:00', show_busy: true}},
		})
		expect(diffUserSettings(initial, createUserSettingsDraft(initial))).toStrictEqual({frontend_settings: {}})
	})
})

describe('mergeSettingsEdits', () => {
	it('lets the later change win per key, planner keys included', () => {
		const merged = mergeSettingsEdits(
			{name: 'A', frontend_settings: {sidebar_width: 250, planner: {slot_minutes: 15, show_done: true}}},
			{week_start: 1, frontend_settings: {comment_sort_order: 'desc', planner: {slot_minutes: 30}}},
		)

		expect(merged).toStrictEqual({
			name: 'A',
			week_start: 1,
			frontend_settings: {
				sidebar_width: 250,
				comment_sort_order: 'desc',
				planner: {slot_minutes: 30, show_done: true},
			},
		})
	})

	it('leaves undefined and empty parts out of the patch', () => {
		expect(settingsMergePatch({name: undefined, frontend_settings: {sidebar_width: undefined, planner: {}}}))
			.toStrictEqual({})
	})
})
