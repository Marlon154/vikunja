import {describe, it, expect, vi, beforeEach} from 'vitest'
import {defineComponent, ref} from 'vue'
import {mount, flushPromises} from '@vue/test-utils'
import {QueryClient, VueQueryPlugin} from '@tanstack/vue-query'

import type {JsonPatchOp, Task} from '@/client/generated'
import type {TaskFilterParams} from '@/client/queries/tasks'

const sdk = vi.hoisted(() => ({
	tasksList: vi.fn(),
	projectViewTasksList: vi.fn(),
	patchTasksRead: vi.fn(),
}))
const message = vi.hoisted(() => ({success: vi.fn(), error: vi.fn()}))
const pop = vi.hoisted(() => ({playPopSound: vi.fn()}))

vi.mock('@/client/generated', () => sdk)
vi.mock('@/message', () => message)
vi.mock('@/helpers/playPop', () => pop)
vi.mock('@/i18n', () => ({i18n: {global: {t: (key: string) => key}}}))
vi.mock('@/stores/auth', () => ({useAuthStore: () => ({settings: {timezone: 'UTC'}})}))

import {
	QUICK_DONE_LINGER_MS,
	plannerFetchBounds,
	plannerTaskScope,
	usePlannerTasks,
	type PlannerTaskOptions,
} from './usePlannerTasks'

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

function mountPlanner(options: PlannerTaskOptions = {}, overdue = false) {
	let api!: ReturnType<typeof usePlannerTasks>
	const Host = defineComponent({
		setup() {
			api = usePlannerTasks(
				ref({from: new Date('2026-12-07T00:00:00Z'), to: new Date('2026-12-13T23:59:59Z')}),
				ref({filter: '', q: '', filter_include_nulls: false} as TaskFilterParams),
				ref('none'),
				ref(overdue),
				options,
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

	it('sends a done toggle and an undo one after the other when a move is still being saved', async () => {
		const api = mountPlanner()
		await flushPromises()
		const answers: (() => void)[] = []
		const answer = sdk.patchTasksRead.getMockImplementation()!
		sdk.patchTasksRead.mockImplementation(async options => {
			await new Promise<void>(resolve => answers.push(resolve))
			return answer(options)
		})
		const sent = () => sdk.patchTasksRead.mock.calls.map(([{body}]) => body[0].path)

		const moving = api.updateTask({id: 7, start_date: new Date('2026-12-07T15:00:00Z'), end_date: new Date('2026-12-07T17:00:00Z')})
		const toggling = api.toggleDone(api.gridTasks.value.get(7)!)
		await flushPromises()
		expect(sent()).toEqual(['/start_date'])

		answers[0]()
		await moving
		expect(sent()).toEqual(['/start_date', '/done'])

		// The undo of the move, while the toggle is on its way.
		message.success.mock.lastCall![1][0].callback()
		await flushPromises()
		expect(sent()).toHaveLength(2)

		answers[1]()
		await toggling
		await flushPromises()
		expect(sent()).toEqual(['/start_date', '/done', '/start_date'])
		answers[2]()
		await flushPromises()
		expect(server.get(7)).toMatchObject({done: true, start_date: scheduled.start_date, end_date: scheduled.end_date})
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

describe('usePlannerTasks and deadlines', () => {
	const late: Task = {
		id: 10,
		title: 'Invoice',
		done: false,
		due_date: '2026-12-07T15:00:00Z',
		duration: 3600,
	}

	beforeEach(() => {
		server = new Map([[10, {...late}]])
		sdk.tasksList.mockReset()
		sdk.tasksList.mockImplementation(async () => ({data: {items: [...server.values()], total_pages: 1}}))
		sdk.patchTasksRead.mockReset()
		sdk.patchTasksRead.mockImplementation(async ({path, body}: {path: {task: number}, body: JsonPatchOp[]}) => {
			const task = patched(path.task, body)
			server.set(path.task, task)
			return {data: task}
		})
		message.success.mockReset()
	})

	const plan = (day: number) => ({
		id: 10,
		start_date: new Date(`2026-12-0${day}T09:00:00Z`),
		end_date: new Date(`2026-12-0${day}T10:00:00Z`),
	})

	it('lists a task with only a deadline as unscheduled, besides the grid', async () => {
		const api = mountPlanner()
		await flushPromises()

		expect(api.sidebarTasks.value.map(({id}) => id)).toEqual([10])
		expect(api.gridTasks.value.has(10)).toBe(true)
	})

	it('leaves out a deadline which only the grid\'s fetch knows', async () => {
		sdk.tasksList.mockImplementation(async ({query}) => ({data: {
			items: query.filter === 'done = false' ? [] : [...server.values()],
			total_pages: 1,
		}}))
		const api = mountPlanner()
		await flushPromises()

		expect(api.gridTasks.value.has(10)).toBe(true)
		expect(api.sidebarTasks.value).toEqual([])
	})

	it('lists a passed deadline as overdue and a passed plan as missed, each task once', async () => {
		const past = {start_date: '2020-01-07T09:00:00Z', end_date: '2020-01-07T10:00:00Z'}
		server = new Map<number, Task>([
			[1, {id: 1, title: 'Deadline passed', due_date: '2020-01-08T09:00:00Z'}],
			[2, {id: 2, title: 'Both passed', ...past, due_date: '2020-01-06T09:00:00Z'}],
			[3, {id: 3, title: 'Plan passed', ...past, due_date: '2999-01-08T09:00:00Z'}],
			[4, {id: 4, title: 'Overdue but planned', start_date: '2999-01-01T09:00:00Z', due_date: '2020-01-09T09:00:00Z'}],
			[5, {id: 5, title: 'No dates'}],
		])
		const api = mountPlanner({}, true)
		await flushPromises()

		expect(api.overdueTasks.value.map(({id}) => id)).toEqual([2, 1, 4])
		expect(api.missedPlanTasks.value.map(({id}) => id)).toEqual([3])
		expect(api.sidebarTasks.value.map(({id}) => id)).toEqual([5])
	})

	it('only offers an undo while the plan ends before the deadline', async () => {
		const api = mountPlanner()
		await flushPromises()
		await api.updateTask(plan(7))

		const [text, actions] = message.success.mock.lastCall!
		expect(text).toEqual({message: 'planner.saved'})
		expect(actions.map(({title}: {title: string}) => title)).toEqual(['task.undo'])
	})

	it('offers to move the deadline along, and one undo puts all of it back', async () => {
		const api = mountPlanner()
		await flushPromises()
		await api.updateTask(plan(9))

		expect(server.get(10)!.due_date).toBe('2026-12-07T15:00:00Z')
		const [text, actions] = message.success.mock.lastCall!
		expect(text).toEqual({message: 'planner.savedAfterDeadline'})
		expect(actions.map(({title}: {title: string}) => title)).toEqual(['task.undo', 'planner.moveDeadline'])

		actions[1].callback()
		await flushPromises()
		expect(server.get(10)).toMatchObject({
			start_date: '2026-12-09T09:00:00.000Z',
			due_date: '2026-12-09T15:00:00.000Z',
		})

		message.success.mock.lastCall![1][0].callback()
		await flushPromises()
		expect(lastPatch()).toEqual(expect.arrayContaining([
			expect.objectContaining({path: '/due_date', value: '2026-12-07T15:00:00Z'}),
			expect.objectContaining({path: '/start_date'}),
			expect.objectContaining({path: '/end_date'}),
		]))
	})
})

describe('plannerTaskScope', () => {
	const params = {filter: 'done = false'} as TaskFilterParams

	it('fetches every task without a scope', () => {
		expect(plannerTaskScope(null, params)).toEqual({params})
	})

	it('fetches a view\'s tasks, and those of its subprojects only when asked to', () => {
		expect(plannerTaskScope({project: 3, view: 12, includeSubprojects: false}, params))
			.toEqual({project: 3, view: 12, params})
		expect(plannerTaskScope({project: 3, view: 12, includeSubprojects: true}, params))
			.toEqual({project: 3, view: 12, params: {...params, include_subprojects: true}})
	})
})

describe('usePlannerTasks in a project view', () => {
	const own: Task = {id: 20, title: 'Own', project_id: 3, start_date: '2026-12-08T09:00:00Z', end_date: '2026-12-08T10:00:00Z'}
	const ownUnscheduled: Task = {id: 21, title: 'Own unscheduled', project_id: 3}
	const other: Task = {id: 30, title: 'Dentist', project_id: 5, start_date: '2026-12-08T11:00:00Z', end_date: '2026-12-08T12:00:00Z'}
	const sameProjectFiltered: Task = {id: 31, title: 'Filtered out', project_id: 3, start_date: '2026-12-09T11:00:00Z', end_date: '2026-12-09T12:00:00Z'}

	beforeEach(() => {
		sdk.tasksList.mockReset()
		sdk.tasksList.mockImplementation(async () => ({data: {items: [own, ownUnscheduled, other, sameProjectFiltered], total_pages: 1}}))
		sdk.projectViewTasksList.mockReset()
		sdk.projectViewTasksList.mockImplementation(async () => ({data: {items: [own, ownUnscheduled], total_pages: 1}}))
	})

	it('fetches the grid, the sidebar and the overdue list from the view', async () => {
		const api = mountPlanner({scope: ref({project: 3, view: 12, includeSubprojects: true})}, true)
		await flushPromises()

		expect(sdk.projectViewTasksList).toHaveBeenCalledTimes(3)
		for (const [options] of sdk.projectViewTasksList.mock.calls) {
			expect(options.path).toEqual({project: 3, view: 12})
			expect(options.query.include_subprojects).toBe(true)
		}
		// Busy time is off: nothing is fetched across projects.
		expect(sdk.tasksList).not.toHaveBeenCalled()
		expect([...api.gridTasks.value.keys()]).toEqual([20])
		expect(api.sidebarTasks.value.map(task => task.id)).toEqual([21])
		expect(api.busyTasks.value).toEqual([])
	})

	it('shows the user\'s other scheduled tasks as busy time, never the view\'s own', async () => {
		const api = mountPlanner({
			scope: ref({project: 3, view: 12, includeSubprojects: false}),
			busyOwnProjects: ref(new Set([3])),
		})
		await flushPromises()

		// Busy time is the planner page's grid fetch.
		expect(sdk.tasksList).toHaveBeenCalledOnce()
		expect(String(sdk.tasksList.mock.lastCall![0].query.filter)).toContain('start_date >=')
		expect(api.busyTasks.value.map(task => task.id)).toEqual([30])
		expect(api.gridTasks.value.has(30)).toBe(false)
	})

	it('shows no busy time on the planner page', async () => {
		const api = mountPlanner({scope: ref(null), busyOwnProjects: ref(new Set())})
		await flushPromises()

		expect(sdk.projectViewTasksList).not.toHaveBeenCalled()
		expect(api.busyTasks.value).toEqual([])
		expect(api.gridTasks.value.has(30)).toBe(true)
	})
})
