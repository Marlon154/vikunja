import {beforeEach, describe, expect, it, vi} from 'vitest'
import {QueryClient} from '@tanstack/vue-query'

import type {Task} from '@/client/generated'
import {findNextTask} from './nextTask'

const sdk = vi.hoisted(() => ({tasksRead: vi.fn()}))
vi.mock('@/client/generated', () => sdk)

const done: Task = {
	id: 1,
	title: 'Buy paint',
	related_tasks: {blocking: [{id: 2}, {id: 3}]},
}
let server: Record<number, Task>

beforeEach(() => {
	vi.clearAllMocks()
	server = {}
	sdk.tasksRead.mockImplementation(async ({path}: {path: {task: number}}) => {
		if (!server[path.task]) throw new Error('gone')
		return {data: server[path.task]}
	})
})

describe('findNextTask', () => {
	it('skips a task that still waits for another one', async () => {
		server = {
			2: {id: 2, related_tasks: {blocked: [{id: 1, done: true}, {id: 9}]}},
			3: {id: 3, related_tasks: {blocked: [{id: 1, done: true}, {id: 8, done: true}]}},
		}
		expect((await findNextTask(new QueryClient(), done))?.id).toBe(3)
	})

	it('skips tasks that are done or can not be read', async () => {
		server = {3: {id: 3, done: true}}
		expect(await findNextTask(new QueryClient(), done)).toBeNull()
	})

	it('asks the server for nothing when no task waited', async () => {
		expect(await findNextTask(new QueryClient(), {id: 1, related_tasks: {}})).toBeNull()
		expect(sdk.tasksRead).not.toHaveBeenCalled()
	})

	it('has none after a repeating task, which is open again', async () => {
		server = {2: {id: 2}, 3: {id: 3}}
		expect(await findNextTask(new QueryClient(), {...done, repeat_after: 86400})).toBeNull()
	})
})
