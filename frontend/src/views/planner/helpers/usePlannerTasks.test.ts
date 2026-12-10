import {describe, it, expect, vi, beforeEach} from 'vitest'
import {defineComponent, ref} from 'vue'
import {mount, flushPromises} from '@vue/test-utils'
import {QueryClient, VueQueryPlugin} from '@tanstack/vue-query'

import type {JsonPatchOp, Task} from '@/client/generated'
import type {TaskFilterParams} from '@/client/queries/tasks'

const sdk = vi.hoisted(() => ({
	tasksList: vi.fn(),
	patchTasksRead: vi.fn(),
}))
const message = vi.hoisted(() => ({success: vi.fn(), error: vi.fn()}))
const pop = vi.hoisted(() => ({playPopSound: vi.fn()}))

vi.mock('@/client/generated', () => sdk)
vi.mock('@/message', () => message)
vi.mock('@/helpers/playPop', () => pop)
vi.mock('@/i18n', () => ({i18n: {global: {t: (key: string) => key}}}))
vi.mock('@/stores/auth', () => ({useAuthStore: () => ({settings: {timezone: 'UTC'}})}))

import {QUICK_DONE_LINGER_MS, plannerFetchBounds, usePlannerTasks} from './usePlannerTasks'

const scheduled: Task = {
	id: 7,
	title: 'Write planner spec',
	done: false,
	start_date: '2026-12-07T14:00:00Z',
	end_date: '2026-12-07T16:00:00Z',
}

const unscheduled: Task = {id: 8, title: 'Clean up backlog', done: false}

const repeating: Task = {
	id: 9,
	title: 'Inbox zero',
	done: false,
	repeat_after: 86400,
	start_date: '2026-12-07T08:00:00Z',
	end_date: '2026-12-07T08:30:00Z',
}

// A tiny stand-in for the api: lists return what it holds, patches apply to it.
// Completing a repeating task moves it a day on and leaves it open, as the
// server does.
let server: Map<number, Task>

function patched(id: number, ops: JsonPatchOp[]): Task {
	const task: Task = {...server.get(id)!}
	for (const op of ops) {
		(task as Record<string, unknown>)[(op.path ?? '/').slice(1)] = op.value
	}
	if (task.done && task.repeat_after) {
		const shift = (date?: string | null) => date && new Date(new Date(date).getTime() + task.repeat_after! * 1000).toISOString().replace('.000Z', 'Z')
		task.start_date = shift(task.start_date) || undefined
		task.end_date = shift(task.end_date) || undefined
		task.done = false
	}
	return task
}

function mountPlanner() {
	let api!: ReturnType<typeof usePlannerTasks>
	const Host = defineComponent({
		setup() {
			api = usePlannerTasks(
				ref({from: new Date('2026-12-07T00:00:00Z'), to: new Date('2026-12-13T23:59:59Z')}),
				ref({filter: '', q: '', filter_include_nulls: false} as TaskFilterParams),
				ref('none'),
				ref(false),
			)
			return () => null
		},
	})
	mount(Host, {
		global: {
			plugins: [[VueQueryPlugin, {queryClient: new QueryClient({defaultOptions: {queries: {retry: false}}})}]],
		},
	})
	return api
}

function lastPatch(): JsonPatchOp[] {
	return sdk.patchTasksRead.mock.lastCall![0].body
}

describe('plannerFetchBounds', () => {
	// The grid's days are this browser's days. A bare date would be read by the
	// api in the account's time zone instead, which is a different stretch of
	// time whenever the two zones differ.
	it('bounds the fetch by the instants of the visible local days', () => {
		const firstDay = new Date(2026, 11, 7)
		const lastDayEnd = new Date(2026, 11, 13, 23, 59, 59, 999)

		const {from, to} = plannerFetchBounds({from: firstDay, to: lastDayEnd})

		expect(new Date(from).getTime()).toBe(new Date(2026, 11, 6).getTime())
		expect(new Date(to).getTime()).toBe(new Date(2026, 11, 14).getTime())
		expect(from).toMatch(/T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
		expect(to).toMatch(/T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
	})

	it('asks the api for instants, not dates', async () => {
		server = new Map()
		sdk.tasksList.mockReset()
		sdk.tasksList.mockImplementation(async () => ({data: {items: [], total_pages: 1}}))
		mountPlanner()
		await flushPromises()

		const filters = sdk.tasksList.mock.calls.map(([options]) => String(options.query?.filter ?? ''))
		const grid = filters.find(filter => filter.includes('start_date >='))
		expect(grid).toBeDefined()
		expect(grid).not.toMatch(/"\d{4}-\d{2}-\d{2}"/)
	})
})

describe('usePlannerTasks quick done', () => {
	beforeEach(() => {
		server = new Map([scheduled, unscheduled, repeating].map(task => [task.id!, {...task}]))
		sdk.tasksList.mockReset()
		sdk.tasksList.mockImplementation(async () => ({data: {items: [...server.values()], total_pages: 1}}))
		sdk.patchTasksRead.mockReset()
		sdk.patchTasksRead.mockImplementation(async ({path, body}: {path: {task: number}, body: JsonPatchOp[]}) => {
			const task = patched(path.task, body)
			server.set(path.task, task)
			return {data: task}
		})
		message.success.mockReset()
		message.error.mockReset()
		pop.playPopSound.mockReset()
	})

	it('sends only the done flag and offers an undo that re-opens the task', async () => {
		const api = mountPlanner()
		await flushPromises()

		await api.toggleDone(api.gridTasks.value.get(7)!)

		expect(sdk.patchTasksRead.mock.lastCall![0].path).toEqual({task: 7})
		expect(lastPatch()).toEqual([{op: 'add', path: '/done', value: true}])
		expect(pop.playPopSound).toHaveBeenCalledOnce()
		const [payload, actions] = message.success.mock.lastCall!
		expect(payload).toEqual({message: 'task.doneSuccess'})

		actions[0].callback()
		await flushPromises()

		expect(lastPatch()).toEqual([{op: 'add', path: '/done', value: false}])
	})

	it('keeps a task it just completed listed until the fade-out has run', async () => {
		const api = mountPlanner()
		await flushPromises()

		const pending = api.toggleDone(api.sidebarTasks.value.find(task => task.id === 8)!)
		await pending
		await flushPromises()

		// Done on the server and in the cache, but still shown so it can animate out.
		expect(server.get(8)!.done).toBe(true)
		expect(api.isLingering(8)).toBe(true)
		expect(api.sidebarTasks.value.map(task => task.id)).toContain(8)

		await new Promise(resolve => setTimeout(resolve, QUICK_DONE_LINGER_MS + 20))

		expect(api.isLingering(8)).toBe(false)
		expect(api.sidebarTasks.value.map(task => task.id)).not.toContain(8)
	})

	it('puts a repeating task back on its old dates when undone', async () => {
		const api = mountPlanner()
		await flushPromises()

		await api.toggleDone(api.gridTasks.value.get(9)!)
		await flushPromises()

		expect(server.get(9)!.start_date).toBe('2026-12-08T08:00:00Z')
		expect(message.success.mock.lastCall![0]).toEqual({message: 'task.doneSuccess'})

		message.success.mock.lastCall![1][0].callback()
		await flushPromises()

		expect(lastPatch()).toEqual(expect.arrayContaining([
			{op: 'add', path: '/done', value: false},
			{op: 'add', path: '/start_date', value: '2026-12-07T08:00:00Z'},
			{op: 'add', path: '/end_date', value: '2026-12-07T08:30:00Z'},
		]))
		expect(server.get(9)!.start_date).toBe('2026-12-07T08:00:00Z')
	})

	it('leaves what the repeat did not touch alone when a repeating task is undone', async () => {
		const api = mountPlanner()
		await flushPromises()

		await api.toggleDone(api.gridTasks.value.get(9)!)
		await flushPromises()
		message.success.mock.lastCall![1][0].callback()
		await flushPromises()

		const paths = lastPatch().map(op => op.path)
		expect(paths).not.toContain('/title')
		expect(paths).not.toContain('/project_id')
		expect(paths).not.toContain('/bucket_id')
		expect(paths).not.toContain('/repeat_after')
	})

	it('ignores a second toggle while the first one is on its way', async () => {
		const api = mountPlanner()
		await flushPromises()

		const task = api.gridTasks.value.get(9)!
		await Promise.all([api.toggleDone(task), api.toggleDone(task)])
		await flushPromises()

		expect(sdk.patchTasksRead).toHaveBeenCalledOnce()
		expect(server.get(9)!.start_date).toBe('2026-12-08T08:00:00Z')

		// Once it has answered, the task can be toggled again.
		await api.toggleDone(api.gridTasks.value.get(9)!)
		expect(sdk.patchTasksRead).toHaveBeenCalledTimes(2)
	})

	it('re-opens a done task without the pop sound', async () => {
		server.set(7, {...scheduled, done: true})
		const api = mountPlanner()
		await flushPromises()

		await api.toggleDone(api.gridTasks.value.get(7)!)

		expect(lastPatch()).toEqual([{op: 'add', path: '/done', value: false}])
		expect(api.isLingering(7)).toBe(false)
		expect(pop.playPopSound).not.toHaveBeenCalled()
		expect(message.success.mock.lastCall![0]).toEqual({message: 'task.undoneSuccess'})
	})

	it('reports nothing of its own when the save fails', async () => {
		sdk.patchTasksRead.mockRejectedValue(new Error('offline'))
		const api = mountPlanner()
		await flushPromises()

		await api.toggleDone(api.gridTasks.value.get(7)!)
		await flushPromises()

		// The shared mutation rolls back and shows the error; no success toast or sound.
		expect(message.error).toHaveBeenCalledOnce()
		expect(message.success).not.toHaveBeenCalled()
		expect(pop.playPopSound).not.toHaveBeenCalled()
		expect(api.gridTasks.value.get(7)!.done).toBe(false)
	})
})
