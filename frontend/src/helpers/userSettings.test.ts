import {describe, expect, it} from 'vitest'
import {PrefixMode} from '@/modules/quickAddMagic'
import {getQuickAddPrefixes, taskRemindersFromSettings} from './userSettings'

describe('taskRemindersFromSettings', () => {
	it('returns no reminders without settings', () => {
		expect(taskRemindersFromSettings(undefined)).toEqual([])
	})

	it('makes stored periods relative to the due date', () => {
		expect(taskRemindersFromSettings([{relative_period: -7200}])).toEqual([{
			relative_period: -7200,
			relative_to: 'due_date',
		}])
	})
})

describe('getQuickAddPrefixes', () => {
	it('follows the interface language until something is chosen', () => {
		expect(getQuickAddPrefixes({language: 'en', frontend_settings: {quick_add_magic_mode: PrefixMode.Default}})).toMatchObject({
			label: '*',
			languages: ['en'],
			dateOrder: 'monthFirst',
		})
		expect(getQuickAddPrefixes({language: 'de-DE', frontend_settings: {quick_add_magic_mode: PrefixMode.Default}})).toMatchObject({
			label: '*',
			languages: ['de', 'en'],
			dateOrder: 'dayFirst',
		})
	})

	it('uses what the user chose', () => {
		expect(getQuickAddPrefixes({
			language: 'en',
			frontend_settings: {
				quick_add_magic_mode: PrefixMode.Todoist,
				quick_add_magic_languages: ['de'],
				quick_add_magic_date_order: 'dayFirst',
			},
		})).toMatchObject({
			label: '@',
			languages: ['de'],
			dateOrder: 'dayFirst',
		})
	})

	it('is nothing while quick add magic is off', () => {
		expect(getQuickAddPrefixes({
			language: 'de-DE',
			frontend_settings: {quick_add_magic_mode: PrefixMode.Disabled},
		})).toBeNull()
	})
})
