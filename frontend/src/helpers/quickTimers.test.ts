import {describe, expect, it} from 'vitest'

import {quickTimersForProject, resolveQuickTimers} from './quickTimers'

describe('resolveQuickTimers', () => {
	it('tells an account without any saved timers from an emptied list', () => {
		expect(resolveQuickTimers(undefined)).toBeNull()
		expect(resolveQuickTimers('Code')).toBeNull()
		expect(resolveQuickTimers([])).toEqual([])
	})

	it('drops unusable entries and cleans up the rest', () => {
		expect(resolveQuickTimers([
			null,
			'Code',
			{project_id: 3},
			{title: '  '},
			{title: ' Read '},
			{
				title: 'Review',
				project_id: 3,
			},
			{
				title: 'Filter',
				project_id: -2,
			},
		])).toEqual([
			{
				title: 'Read',
				project_id: 0,
			},
			{
				title: 'Review',
				project_id: 3,
			},
			{
				title: 'Filter',
				project_id: 0,
			},
		])
	})
})

describe('quickTimersForProject', () => {
	const timers = [
		{
			title: 'Code',
			project_id: 0,
		},
		{
			title: 'Read',
			project_id: 0,
		},
		{
			title: 'Review',
			project_id: 1,
		},
		{
			title: 'Code',
			project_id: 1,
		},
		{
			title: 'Write',
			project_id: 2,
		},
	]

	it('puts the own timers first and does not repeat a title', () => {
		expect(quickTimersForProject(timers, 1)).toEqual([timers[2], timers[3], timers[1]])
	})

	it('leaves out the timers of other projects', () => {
		expect(quickTimersForProject(timers, 5)).toEqual([timers[0], timers[1]])
	})
})
