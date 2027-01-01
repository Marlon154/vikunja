const sdk = vi.hoisted(() => ({
	patchTasksRead: vi.fn(),
	tasksBulkCreate: vi.fn(),
	tasksCreate: vi.fn(),
}))
vi.mock('@/client/generated', () => sdk)
const message = vi.hoisted(() => ({
	error: vi.fn(),
	success: vi.fn(),
	translatedError: (text: string) => new Error(text),
}))
vi.mock('@/message', () => message)
vi.mock('@/i18n', () => ({i18n: {global: {t: (key: string) => key}}}))
vi.mock('@/client/requestContext', () => ({
	captureClientRequestContext: () => 1,
	assertClientRequestContext: vi.fn(),
	isClientRequestContextCurrent: vi.fn(() => true),
	isRequestContextAbort: () => false,
}))
const owner = vi.hoisted(() => ({current: 'api:1' as string | null}))
vi.mock('./owner', () => ({currentOfflineOwner: () => owner.current}))

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {QueryClient} from '@tanstack/vue-query'

import {ApiError} from '@/client/problem'
import {taskKeys, type PaginatedTaskResponse, type TaskResponse} from '@/client/queries/tasks'
import {kanbanKeys} from '@/client/queries/kanban'
import {
	bulkCreateTasksMutationOptions,
	createTaskMutationOptions,
	favoriteTaskMutationOptions,
	updateTaskMutationOptions,
} from '@/client/queries/taskMutations'
import {OfflineError} from './network'
import {
	clearOutbox,
	flushOutbox,
	onQueuedTaskCreated,
	outboxEntries,
	pendingChanges,
} from './outbox'

const listKey = taskKeys.list({project: 1, view: 2})

function seed() {
	const client = new QueryClient()
	client.setQueryData(taskKeys.detail(5), {
		id: 5,
		project_id: 1,
		title: 'Water plants',
		description: '',
		done: false,
		priority: 1,
		due_date: '2026-12-08T10:00:00Z',
		bucket_id: 3,
		repeat_after: 0,
	})
	client.setQueryData<PaginatedTaskResponse>(listKey, {
		items: [{id: 5, project_id: 1, title: 'Water plants'} as TaskResponse],
		page: 1,
		per_page: 50,
		total: 1,
		total_pages: 1,
	})
	return client
}

function run<TData, TInput>(client: QueryClient, options: object, input: TInput): Promise<TData> {
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	return client.getMutationCache().build(client, options as any).execute(input) as Promise<TData>
}

function goOffline() {
	vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
}

describe('offline outbox', () => {
	beforeEach(async () => {
		vi.clearAllMocks()
		owner.current = 'api:1'
		await clearOutbox()
	})

	afterEach(() => {
		vi.restoreAllMocks()
	})

	describe('queueing', () => {
		it('queues an edit instead of sending it and shows it right away', async () => {
			const client = seed()
			goOffline()

			const result = await run<TaskResponse, object>(client, updateTaskMutationOptions(), {
				...client.getQueryData<TaskResponse>(taskKeys.detail(5)),
				title: 'Water all plants',
				done: true,
			})

			expect(sdk.patchTasksRead).not.toHaveBeenCalled()
			expect(result).toMatchObject({id: 5, title: 'Water all plants', done: true})
			expect(client.getQueryData<PaginatedTaskResponse>(listKey)?.items[0])
				.toMatchObject({title: 'Water all plants', done: true})
			expect(outboxEntries.value).toMatchObject([{
				kind: 'update',
				taskId: 5,
				changes: {title: 'Water all plants', done: true},
			}])
		})

		it('queues an edit from a caller that updates the cache optimistically', async () => {
			const client = seed()
			goOffline()
			const task = client.getQueryData<TaskResponse>(taskKeys.detail(5))!

			await run(client, updateTaskMutationOptions(true), {...task, done: true})

			expect(outboxEntries.value).toMatchObject([{taskId: 5, changes: {done: true}}])
			expect(client.getQueryData<PaginatedTaskResponse>(listKey)?.items[0]).toMatchObject({done: true})
		})

		it('merges later edits of a task into one queued change', async () => {
			const client = seed()
			goOffline()
			const task = client.getQueryData<TaskResponse>(taskKeys.detail(5))!

			await run(client, updateTaskMutationOptions(), {...task, title: 'First'})
			await run(client, updateTaskMutationOptions(), {...task, title: 'First', priority: 3})

			expect(pendingChanges.value).toBe(1)
			expect(outboxEntries.value[0]).toMatchObject({changes: {title: 'First', priority: 3}})
		})

		it('treats the same due date written differently as unchanged', async () => {
			const client = seed()
			goOffline()
			const task = client.getQueryData<TaskResponse>(taskKeys.detail(5))!

			await run(client, updateTaskMutationOptions(), {...task, due_date: '2026-12-08T10:00:00.000Z', title: 'Renamed'})

			expect(outboxEntries.value[0]).toMatchObject({changes: {title: 'Renamed'}})
			expect('due_date' in (outboxEntries.value[0] as {changes: object}).changes).toBe(false)
		})

		describe('while a save of the same task is in flight', () => {
			const START = '2026-12-08T11:00:00Z'

			// Online: moves the task, and holds the request until the test answers it.
			async function startMove(client: QueryClient) {
				let answer = {resolve: (_task: object) => {}, reject: (_cause: Error) => {}}
				sdk.patchTasksRead.mockImplementationOnce(() => new Promise((resolve, reject) => {
					answer = {
						resolve: task => resolve({data: task}),
						reject,
					}
				}))
				const before = client.getQueryData<TaskResponse>(taskKeys.detail(5))!
				const result = run(client, updateTaskMutationOptions(true), {id: 5, start_date: START})
					.then(() => 'saved', () => 'failed')
				await vi.waitFor(() => expect(sdk.patchTasksRead).toHaveBeenCalledOnce())
				return {
					save: () => {
						answer.resolve({...before, start_date: START})
						return result
					},
					lose: () => {
						answer.reject(new TypeError('Failed to fetch'))
						return result
					},
				}
			}
			const shown = (client: QueryClient) => client.getQueryData<TaskResponse>(taskKeys.detail(5))!

			it.each([
				['lost', undefined],
				['saved', START],
			] as const)('refuses a waiting optimistic edit when the one before was %s and the connection is gone', async (outcome, start) => {
				const client = seed()
				const move = await startMove(client)
				const done = run(client, updateTaskMutationOptions(true), {id: 5, done: true})
					.then(() => 'saved', (cause: Error) => cause)
				await vi.waitFor(() => expect(shown(client).done).toBe(true))

				goOffline()
				await (outcome === 'saved' ? move.save() : move.lose())

				expect(await done).toBeInstanceOf(OfflineError)
				expect(message.error).toHaveBeenCalledWith(expect.any(OfflineError))
				expect(sdk.patchTasksRead).toHaveBeenCalledOnce()
				expect(pendingChanges.value).toBe(0)
				expect(shown(client).done).toBe(false)
				expect(shown(client).start_date).toBe(start)
			})

			it('queues a waiting edit the cache does not show yet', async () => {
				const client = seed()
				const move = await startMove(client)
				const renamed = run(client, updateTaskMutationOptions(), {id: 5, title: 'Renamed'})

				goOffline()
				await move.lose()
				await renamed

				expect(outboxEntries.value).toMatchObject([{taskId: 5, changes: {title: 'Renamed'}}])
			})

			it.each(['save', 'lose'] as const)('queues an edit made offline at once and keeps showing it (%s)', async outcome => {
				const client = seed()
				const move = await startMove(client)
				goOffline()

				await run(client, updateTaskMutationOptions(true), {id: 5, done: true})
				expect(outboxEntries.value).toMatchObject([{taskId: 5, changes: {done: true}}])
				expect(shown(client).done).toBe(true)

				await move[outcome]()
				expect(shown(client).done).toBe(true)
				expect(shown(client).start_date).toBe(outcome === 'save' ? START : undefined)
			})

			it('refuses the favorite at once', async () => {
				const client = seed()
				const move = await startMove(client)
				goOffline()

				await expect(run(client, favoriteTaskMutationOptions(), {id: 5, is_favorite: false}))
					.rejects.toBeInstanceOf(OfflineError)
				expect(shown(client)).toMatchObject({start_date: START})
				expect(shown(client).is_favorite).toBeFalsy()
				await move.lose()
			})
		})

		it('refuses edits that need the server', async () => {
			const client = seed()
			goOffline()
			const task = client.getQueryData<TaskResponse>(taskKeys.detail(5))!

			await expect(run(client, updateTaskMutationOptions(), {...task, bucket_id: 9}))
				.rejects.toBeInstanceOf(OfflineError)
			await expect(run(client, updateTaskMutationOptions(), {...task, repeat_after: 86400}))
				.rejects.toBeInstanceOf(OfflineError)
			expect(pendingChanges.value).toBe(0)
		})

		it('queues an edit made on a board card, which names its bucket unlike the list copy', async () => {
			const client = new QueryClient()
			const card = {id: 5, project_id: 1, title: 'Water plants', done: false, bucket_id: 3} as TaskResponse
			client.setQueryData<PaginatedTaskResponse>(listKey, {
				items: [{...card, bucket_id: 0}],
				page: 1,
				per_page: 50,
				total: 1,
				total_pages: 1,
			})
			client.setQueryData(kanbanKeys.board(1, 4), {buckets: [{id: 3, tasks: [card]}, {id: 9, tasks: []}]})
			goOffline()

			await run(client, updateTaskMutationOptions(), {...card, done: true})

			expect(outboxEntries.value).toMatchObject([{taskId: 5, changes: {done: true}}])
			expect('bucket_id' in (outboxEntries.value[0] as {changes: object}).changes).toBe(false)
			// Another bucket is still a move, which needs the server.
			await expect(run(client, updateTaskMutationOptions(), {...card, bucket_id: 9}))
				.rejects.toBeInstanceOf(OfflineError)
		})

		it('refuses edits of a task it has no copy of', async () => {
			const client = seed()
			goOffline()

			await expect(run(client, updateTaskMutationOptions(), {id: 77, title: 'Unknown'}))
				.rejects.toBeInstanceOf(OfflineError)
		})

		it('creates tasks with temporary ids on top of their project list', async () => {
			const client = seed()
			goOffline()

			const {tasks} = await run<{tasks: TaskResponse[]}, object>(client, bulkCreateTasksMutationOptions(), [
				{title: 'First', project_id: 1},
				{title: 'Second', project_id: 1},
			])

			expect(sdk.tasksBulkCreate).not.toHaveBeenCalled()
			expect(tasks.map(task => task.title)).toEqual(['First', 'Second'])
			expect(tasks.every(task => task.id < 0)).toBe(true)
			const list = client.getQueryData<PaginatedTaskResponse>(listKey)!
			expect(list.items.map(task => task.title)).toEqual(['First', 'Second', 'Water plants'])
			expect(list.total).toBe(3)
			// Editable in the detail view, which reads the permission the server would send.
			expect(client.getQueryData(taskKeys.detail(tasks[0].id))).toMatchObject({title: 'First', max_permission: 1})
		})

		it('folds edits of a task created offline into its creation', async () => {
			const client = seed()
			goOffline()
			const created = await run<TaskResponse, object>(client, createTaskMutationOptions(), {
				title: 'Draft',
				project_id: 1,
			})

			await run(client, updateTaskMutationOptions(), {...created, title: 'Final', done: true})

			expect(outboxEntries.value).toMatchObject([{
				kind: 'create',
				taskId: created.id,
				task: {title: 'Final', done: true, project_id: 1},
			}])
		})
	})

	describe('flushing', () => {
		it('sends queued changes in order and swaps temporary ids for real ones', async () => {
			const client = seed()
			goOffline()
			const task = client.getQueryData<TaskResponse>(taskKeys.detail(5))!
			const created = await run<TaskResponse, object>(client, createTaskMutationOptions(), {title: 'New', project_id: 1})
			await run(client, updateTaskMutationOptions(), {...task, done: true})
			vi.restoreAllMocks()

			const order: string[] = []
			sdk.tasksCreate.mockImplementation(async () => {
				order.push('create')
				return {data: {id: 42, project_id: 1, title: 'New'}}
			})
			sdk.patchTasksRead.mockImplementation(async () => {
				order.push('update')
				return {data: {id: 5, project_id: 1, title: 'Water plants', done: true}}
			})
			const synced = vi.fn()
			const stop = onQueuedTaskCreated(synced)

			await flushOutbox(client)
			stop()

			expect(order).toEqual(['create', 'update'])
			expect(sdk.patchTasksRead).toHaveBeenCalledWith(expect.objectContaining({
				path: {task: 5},
				body: [{op: 'add', path: '/done', value: true}],
			}))
			expect(synced).toHaveBeenCalledWith(created.id, expect.objectContaining({id: 42}))
			const ids = client.getQueryData<PaginatedTaskResponse>(listKey)!.items.map(item => item.id)
			expect(ids).toEqual([42, 5])
			expect(client.getQueryData(taskKeys.detail(created.id))).toBeUndefined()
			expect(pendingChanges.value).toBe(0)
		})

		it('sends a queued change before a newer edit of the same task made online', async () => {
			const client = seed()
			goOffline()
			const task = client.getQueryData<TaskResponse>(taskKeys.detail(5))!
			await run(client, updateTaskMutationOptions(), {...task, title: 'Queued'})
			vi.restoreAllMocks()
			const titles: unknown[] = []
			sdk.patchTasksRead.mockImplementation(async ({body}: {body: {path: string, value: unknown}[]}) => {
				const title = body.find(op => op.path === '/title')?.value
				titles.push(title)
				return {data: {id: 5, project_id: 1, title}}
			})

			await run(client, updateTaskMutationOptions(), {...task, title: 'Newer'})

			expect(titles).toEqual(['Queued', 'Newer'])
			expect(pendingChanges.value).toBe(0)
		})

		it('sends an online edit of a task created offline to its real id', async () => {
			const client = seed()
			goOffline()
			const created = await run<TaskResponse, object>(client, createTaskMutationOptions(), {title: 'New', project_id: 1})
			vi.restoreAllMocks()
			sdk.tasksCreate.mockResolvedValue({data: {id: 42, project_id: 1, title: 'New'}})
			sdk.patchTasksRead.mockResolvedValue({data: {id: 42, project_id: 1, title: 'Renamed'}})

			await run(client, updateTaskMutationOptions(), {...created, title: 'Renamed'})

			expect(sdk.tasksCreate).toHaveBeenCalledTimes(1)
			expect(sdk.patchTasksRead).toHaveBeenCalledWith(expect.objectContaining({path: {task: 42}}))
		})

		it('keeps the places of the task, which the response leaves out', async () => {
			const client = seed()
			const places = [{
				id: 2,
				title: 'Supermarket',
			}]
			client.setQueryData<TaskResponse>(taskKeys.detail(5), task => ({
				...task!,
				places,
			}))
			client.setQueryData<PaginatedTaskResponse>(listKey, list => ({
				...list!,
				items: list!.items.map(task => ({
					...task,
					places,
				})),
			}))
			goOffline()
			await run(client, updateTaskMutationOptions(), {
				id: 5,
				priority: 3,
			})
			vi.restoreAllMocks()
			sdk.patchTasksRead.mockResolvedValue({data: {
				id: 5,
				project_id: 1,
				title: 'Water the plants',
				priority: 3,
			}})

			await flushOutbox(client)

			expect(pendingChanges.value).toBe(0)
			const expected = {
				title: 'Water the plants',
				places,
			}
			expect(client.getQueryData(taskKeys.detail(5))).toMatchObject(expected)
			expect(client.getQueryData<PaginatedTaskResponse>(listKey)?.items).toMatchObject([expected])
		})

		it('keeps everything queued when the server cannot be reached', async () => {
			const client = seed()
			goOffline()
			const task = client.getQueryData<TaskResponse>(taskKeys.detail(5))!
			await run(client, updateTaskMutationOptions(), {...task, title: 'A'})
			await run(client, createTaskMutationOptions(), {title: 'B', project_id: 1})
			vi.restoreAllMocks()
			sdk.patchTasksRead.mockRejectedValue(new TypeError('Failed to fetch'))

			await flushOutbox(client)

			expect(sdk.tasksCreate).not.toHaveBeenCalled()
			expect(pendingChanges.value).toBe(2)
		})

		it('drops a change the server refuses, tells the user and goes on', async () => {
			const client = seed()
			goOffline()
			const created = await run<TaskResponse, object>(client, createTaskMutationOptions(), {
				title: 'Doomed',
				project_id: 1,
			})
			const task = client.getQueryData<TaskResponse>(taskKeys.detail(5))!
			await run(client, updateTaskMutationOptions(), {...task, title: 'Kept'})
			vi.restoreAllMocks()
			sdk.tasksCreate.mockRejectedValue(new ApiError({status: 403, detail: 'Forbidden'}))
			sdk.patchTasksRead.mockResolvedValue({data: {id: 5, project_id: 1, title: 'Kept'}})

			await flushOutbox(client)

			expect(message.error).toHaveBeenCalledTimes(1)
			expect(sdk.patchTasksRead).toHaveBeenCalled()
			const ids = client.getQueryData<PaginatedTaskResponse>(listKey)!.items.map(item => item.id)
			expect(ids).not.toContain(created.id)
			expect(pendingChanges.value).toBe(0)
		})

		it('does not send another account\'s changes', async () => {
			const client = seed()
			goOffline()
			await run(client, createTaskMutationOptions(), {title: 'Mine', project_id: 1})
			vi.restoreAllMocks()
			owner.current = 'api:2'

			await flushOutbox(client)

			expect(sdk.tasksCreate).not.toHaveBeenCalled()
			expect(pendingChanges.value).toBe(1)
		})

		it('waits while the browser is offline', async () => {
			const client = seed()
			goOffline()
			await run(client, createTaskMutationOptions(), {title: 'Later', project_id: 1})

			await flushOutbox(client)

			expect(sdk.tasksCreate).not.toHaveBeenCalled()
			expect(pendingChanges.value).toBe(1)
		})
	})
})
