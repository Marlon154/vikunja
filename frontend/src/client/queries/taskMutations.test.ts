import {beforeEach, describe, expect, it, onTestFinished, vi} from 'vitest'
import {onlineManager, QueryClient, QueryObserver} from '@tanstack/vue-query'
import {normalizeTask, taskKeys, tasksQuery} from './tasks'
import {
	bucketKeys,
	kanbanKeys,
	kanbanQuery,
	normalizeBucket,
	type BoardData,
} from './kanban'
import {
	addTaskAssigneeMutationOptions,
	addTaskPlaceMutationOptions,
	bulkCreateTasksMutationOptions,
	bulkUpdateTasksMutationOptions,
	createTaskMutationOptions,
	deleteTaskMutationOptions,
	duplicateTaskMutationOptions,
	favoriteTaskMutationOptions,
	moveTaskMutationOptions,
	removeTaskPlaceMutationOptions,
	taskWriteBody,
	updateTaskMutationOptions,
	updateTaskPositionMutationOptions,
} from './taskMutations'
import {trashKeys} from './trash'
import {timeEntryKeys} from './timeEntries'
import type {Task, PaginatedTask} from '@/client/generated'
import {error, success} from '@/message'
import {assertClientRequestContext, isClientRequestContextCurrent} from '@/client/requestContext'
import {OfflineError} from '@/client/offline/network'

const sdk = vi.hoisted(() => ({
	bucketsList: vi.fn(),
	patchTasksRead: vi.fn(),
	projectViewTasksList: vi.fn(),
	projectTasksList: vi.fn(),
	projectViewBucketsTasksList: vi.fn(),
	taskAssigneesCreate: vi.fn(),
	taskBucketUpdate: vi.fn(),
	taskPlacesCreate: vi.fn(),
	taskPlacesDelete: vi.fn(),
	tasksBulkCreate: vi.fn(),
	tasksBulkUpdate: vi.fn(),
	tasksCreate: vi.fn(),
	tasksDelete: vi.fn(),
	tasksDuplicate: vi.fn(),
	tasksPositionUpdate: vi.fn(),
}))
vi.mock('@/client/generated', () => sdk)
vi.mock('@/message', () => ({
	error: vi.fn(),
	success: vi.fn(),
	translatedError: (message: string) => new Error(message),
}))
vi.mock('@/client/requestContext', () => ({
	captureClientRequestContext: () => 1,
	assertClientRequestContext: vi.fn(),
	isClientRequestContextCurrent: vi.fn(() => true),
	isRequestContextAbort: () => false,
}))

async function seedScrolledBoard() {
	const {projectKeys} = await import('./projects')
	const client = new QueryClient()
	sdk.projectViewBucketsTasksList.mockResolvedValue({
		data: {
			items: [{
				id: 3,
				count: 30,
				tasks: Array.from({length: 30}, (_, index) => ({id: index + 1, project_id: 1})),
			}],
		},
	})
	sdk.projectTasksList.mockResolvedValue({data: {items: [], total: 0}})
	client.setQueryData(projectKeys.detail(1), {
		id: 1,
		views: [{id: 2, bucket_configuration_mode: 'manual', default_bucket_id: 3}],
	})
	const board = kanbanQuery(1, 2)
	const list = tasksQuery({project: 1})
	const observers = [
		new QueryObserver(client, {queryKey: board.queryKey, queryFn: board.queryFn}),
		new QueryObserver(client, {queryKey: list.queryKey, queryFn: list.queryFn}),
	].map(observer => observer.subscribe(() => {}))
	await vi.waitFor(() => {
		expect(client.getQueryData(board.queryKey)).toBeDefined()
		expect(client.getQueryData(list.queryKey)).toBeDefined()
	})
	return {client, board, list, unsubscribe: () => observers.forEach(stop => stop())}
}

async function seedDefaultBucketBoards() {
	const {projectKeys} = await import('./projects')
	const client = new QueryClient()
	client.setQueryData(projectKeys.detail(1), {
		id: 1,
		views: [
			{id: 2, bucket_configuration_mode: 'manual', default_bucket_id: 4},
			{id: 5, bucket_configuration_mode: 'manual'},
		],
	})
	client.setQueryData(kanbanKeys.board(1, 2), {
		buckets: [
			normalizeBucket({id: 3, count: 0, tasks: []}),
			normalizeBucket({id: 4, count: 0, tasks: []}),
		],
	})
	client.setQueryData(kanbanKeys.board(1, 5), {
		buckets: [normalizeBucket({id: 6, count: 0, tasks: []})],
	})
	return client
}

describe('task mutations', () => {
	beforeEach(() => vi.resetAllMocks())

	it('sends only writable fields and reconciles loaded detail', async () => {
		const client = new QueryClient()
		client.setQueryData(taskKeys.detail(1), {id: 1, title: 'old'})
		sdk.patchTasksRead.mockResolvedValue({data: {id: 1, title: 'new'}})
		await client.getMutationCache()
			.build(client, updateTaskMutationOptions())
			.execute({id: 1, title: 'new', labels: [{id: 2}], created: '2026-01-01'})
		expect(sdk.patchTasksRead).toHaveBeenCalledWith({
			path: {task: 1},
			body: [{op: 'add', path: '/title', value: 'new'}],
		})
		expect(client.getQueryData<Task>(taskKeys.detail(1))?.title).toBe('new')
	})

	it('refetches what is shown when completing a task made it repeat', async () => {
		const client = new QueryClient()
		client.setQueryData(taskKeys.detail(1), {id: 1, done: false})
		const invalidate = vi.spyOn(client, 'invalidateQueries')
		sdk.patchTasksRead.mockResolvedValue({data: {id: 1, done: false, due_date: '2099-01-08T09:00:00Z'}})
		await client.getMutationCache()
			.build(client, updateTaskMutationOptions())
			.execute({id: 1, done: true})
		// Its subtasks may have reopened and moved, so every task copy on screen is fetched again.
		expect(invalidate).toHaveBeenCalledWith({queryKey: taskKeys.details, refetchType: 'active'})
		expect(invalidate).toHaveBeenCalledWith({queryKey: taskKeys.lists, refetchType: 'active'})
		expect(invalidate).toHaveBeenCalledWith({queryKey: kanbanKeys.all, refetchType: 'active'})
	})

	it('doesn\'t refetch a task that stays done', async () => {
		const client = new QueryClient()
		client.setQueryData(taskKeys.detail(1), {id: 1, done: false})
		const invalidate = vi.spyOn(client, 'invalidateQueries')
		sdk.patchTasksRead.mockResolvedValue({data: {id: 1, done: true}})
		await client.getMutationCache()
			.build(client, updateTaskMutationOptions())
			.execute({id: 1, done: true})
		expect(invalidate).not.toHaveBeenCalledWith(expect.objectContaining({refetchType: 'active'}))
	})

	it('addresses the delete endpoint by task id', async () => {
		const client = new QueryClient()
		sdk.tasksDelete.mockResolvedValue({})
		await client.getMutationCache()
			.build(client, deleteTaskMutationOptions())
			.execute(1)
		expect(sdk.tasksDelete).toHaveBeenCalledWith({path: {task: 1}})
	})

	it('patches embedded assignees without creating an assignee cache', async () => {
		const client = new QueryClient()
		client.setQueryData(taskKeys.detail(1), {id: 1, assignees: []})
		sdk.taskAssigneesCreate.mockResolvedValue({data: {user_id: 2}})
		await client.getMutationCache()
			.build(client, addTaskAssigneeMutationOptions())
			.execute({taskId: 1, user: {id: 2, username: 'alice'}})
		expect(client.getQueryData<Task>(taskKeys.detail(1))?.assignees).toEqual([{id: 2, username: 'alice'}])
		expect(client.getQueryCache().getAll()).toHaveLength(1)
	})

	it('rolls back an optimistic bucket move when the request fails', async () => {
		const client = new QueryClient()
		const key = kanbanKeys.board(1, 2)
		const original: BoardData = {
			buckets: [
				normalizeBucket({id: 3, count: 1, tasks: [{id: 1, bucket_id: 3}]}),
				normalizeBucket({id: 4, count: 0, tasks: []}),
			],
		}
		client.setQueryData(key, original)
		sdk.taskBucketUpdate.mockImplementation(() => {
			expect(client.getQueryData<BoardData>(key)?.buckets[1].tasks).toMatchObject([{id: 1, bucket_id: 4}])
			throw new Error('denied')
		})
		await expect(client.getMutationCache()
			.build(client, moveTaskMutationOptions())
			.execute({project: 1, view: 2, bucket: 4, task: {id: 1}})).rejects.toThrow('denied')
		expect(client.getQueryData(key)).toEqual(original)
	})

	it('rolls back only the caches holding the task', async () => {
		const client = new QueryClient()
		const key = taskKeys.list({project: 1})
		const other = taskKeys.list({project: 2})
		client.setQueryData(key, {items: [{id: 1, title: 'old'}], total: 1})
		client.setQueryData(other, {items: [{id: 9, title: 'other'}], total: 1})
		sdk.patchTasksRead.mockImplementation(() => {
			client.setQueryData(other, {items: [{id: 9, title: 'meanwhile'}], total: 1})
			throw new Error('denied')
		})
		await expect(client.getMutationCache()
			.build(client, updateTaskMutationOptions(true))
			.execute({id: 1, title: 'new'})).rejects.toThrow('denied')
		expect(client.getQueryData<PaginatedTask>(other)?.items).toEqual([{id: 9, title: 'meanwhile'}])
		expect(client.getQueryData<PaginatedTask>(key)?.items).toEqual([{id: 1, title: 'old'}])
	})

	it('leaves fetches of caches without the task running', async () => {
		const client = new QueryClient()
		const other = taskKeys.list({project: 2})
		client.setQueryData(taskKeys.list({project: 1}), {items: [{id: 1, title: 'old'}], total: 1})
		let release: (page: PaginatedTask) => void = () => {}
		const pending = client.fetchQuery({
			queryKey: other,
			queryFn: () => new Promise<PaginatedTask>(resolve => { release = resolve }),
		})
		sdk.patchTasksRead.mockResolvedValue({data: {id: 1, title: 'new'}})
		await client.getMutationCache()
			.build(client, updateTaskMutationOptions(true))
			.execute({id: 1, title: 'new'})
		release({items: [{id: 9}], total: 1})
		await expect(pending).resolves.toMatchObject({items: [{id: 9}]})
		expect(client.getQueryData<PaginatedTask>(other)?.items).toEqual([{id: 9}])
	})

	it('retains successful bulk batches and input alignment after partial failure', async () => {
		const client = new QueryClient()
		sdk.tasksBulkCreate.mockImplementation(({body}) => {
			if (body.tasks[0].title === '0') throw new Error('failed batch')
			return {data: {tasks: body.tasks.map((task: Task) => ({...task, id: 7}))}}
		})
		const input = Array.from({length: 101}, (_, index) => ({title: String(index), project_id: 1}))
		const result = await client.getMutationCache()
			.build(client, bulkCreateTasksMutationOptions())
			.execute(input)
		expect(result.tasks[100]).toMatchObject({id: 7, title: '100'})
		expect(result.tasks.slice(0, 100)).toEqual(Array(100).fill(null))
		expect(result.error).toBeInstanceOf(Error)
	})

	it('sends label edits and task fields in one bulk request', async () => {
		const client = new QueryClient()
		sdk.tasksBulkUpdate.mockResolvedValue({data: {tasks: []}})
		const labelChanges = {add: [2, 3], remove: [1]}
		await client.getMutationCache()
			.build(client, bulkUpdateTasksMutationOptions())
			.execute({target: {kind: 'ids', taskIds: [1, 2]}, values: {priority: 3}, labelChanges})
		expect(sdk.tasksBulkUpdate).toHaveBeenCalledWith({body: {
			task_ids: [1, 2], fields: ['priority'], values: {priority: 3}, label_changes: labelChanges,
		}})
	})

	it('moves the plans of the selected tasks by as many days as their due dates', async () => {
		const client = new QueryClient()
		sdk.tasksBulkUpdate.mockResolvedValue({data: {tasks: [{id: 1, title: 'planned'}, {id: 2, title: 'not planned'}]}})
		sdk.patchTasksRead.mockResolvedValue({data: {id: 1, title: 'planned and moved'}})
		const at = (day: number, hour: number) => new Date(2026, 11, day, hour).toISOString()

		const result = await client.getMutationCache()
			.build(client, bulkUpdateTasksMutationOptions())
			.execute({
				target: {kind: 'ids', taskIds: [1, 2]},
				values: {due_date: at(18, 12)},
				tasks: [
					normalizeTask({id: 1, start_date: at(14, 9), end_date: at(14, 10), due_date: at(15, 17)}),
					normalizeTask({id: 2, due_date: at(15, 17)}),
				],
			})

		expect(sdk.patchTasksRead).toHaveBeenCalledOnce()
		expect(sdk.patchTasksRead).toHaveBeenCalledWith({path: {task: 1}, body: [
			{op: 'add', path: '/start_date', value: at(17, 9)},
			{op: 'add', path: '/end_date', value: at(17, 10)},
		]})
		expect(result.map(({title}) => title)).toEqual(['planned and moved', 'not planned'])
	})

	it('fetches the tasks a query stands for to move their plans', async () => {
		const client = new QueryClient()
		const at = (day: number, hour: number) => new Date(2026, 11, day, hour).toISOString()
		sdk.projectViewTasksList.mockResolvedValue({data: {
			items: [{id: 3, start_date: at(14, 9), due_date: at(15, 17)}],
			total_pages: 1,
		}})
		sdk.tasksBulkUpdate.mockResolvedValue({data: {tasks: [{id: 3}]}})
		sdk.patchTasksRead.mockResolvedValue({data: {id: 3}})

		await client.getMutationCache()
			.build(client, bulkUpdateTasksMutationOptions())
			.execute({
				target: {kind: 'query', selector: {project_id: 1, project_view_id: 2, filter: 'done = false'}, total: 60},
				values: {due_date: at(16, 17)},
			})

		expect(sdk.projectViewTasksList.mock.lastCall![0]).toMatchObject({
			path: {project: 1, view: 2},
			query: {filter: 'done = false'},
		})
		expect(sdk.patchTasksRead).toHaveBeenCalledWith({path: {task: 3}, body: [
			{op: 'add', path: '/start_date', value: at(15, 9)},
		]})
	})

	it('fails at once offline instead of waiting to fetch the tasks a query stands for', async () => {
		const offline = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
		onlineManager.setOnline(false)
		onTestFinished(() => {
			onlineManager.setOnline(true)
			offline.mockRestore()
		})
		const client = new QueryClient({defaultOptions: {mutations: {networkMode: 'always'}}})

		await expect(client.getMutationCache()
			.build(client, bulkUpdateTasksMutationOptions())
			.execute({
				target: {kind: 'query', selector: {project_id: 1, project_view_id: 2}, total: 60},
				values: {due_date: '2026-12-16T17:00:00Z'},
			}),
		).rejects.toBeInstanceOf(OfflineError)
		expect(error).toHaveBeenCalledOnce()
		expect(sdk.tasksBulkUpdate).not.toHaveBeenCalled()
	})

	describe('several updates at a time', () => {
		// Holds every request until the test answers it.
		function holdPatches() {
			const held: {task: number, path: string, resolve: (data?: Task) => void, reject: (cause: Error) => void}[] = []
			sdk.patchTasksRead.mockImplementation(({path, body}) => new Promise((resolve, reject) => held.push({
				task: path.task,
				path: body[0].path,
				resolve: (data = {}) => resolve({data: {...data, id: path.task}}),
				reject,
			})))
			return held
		}

		const update = (client: QueryClient, task: Task & {id: number}) => client.getMutationCache()
			.build(client, updateTaskMutationOptions(true))
			.execute(task)

		it('sends one for the same task only after the one before is answered', async () => {
			const held = holdPatches()
			const client = new QueryClient()
			const saves = [
				update(client, {id: 1, start_date: '2026-12-14T09:00:00Z'}),
				update(client, {id: 1, done: true}),
				update(client, {id: 1, priority: 3}),
				update(client, {id: 2, done: true}),
			]
			await vi.waitFor(() => expect(held).toHaveLength(2))
			expect(held.map(({task, path}) => [task, path])).toEqual([[1, '/start_date'], [2, '/done']])

			held[0].resolve()
			await vi.waitFor(() => expect(held).toHaveLength(3))
			expect(held[2]).toMatchObject({task: 1, path: '/done'})

			held[2].resolve()
			await vi.waitFor(() => expect(held).toHaveLength(4))
			expect(held[3]).toMatchObject({task: 1, path: '/priority'})

			held[1].resolve()
			held[3].resolve()
			await Promise.all(saves)
		})

		it('sends the next one after one that failed', async () => {
			const held = holdPatches()
			const client = new QueryClient()
			const failed = update(client, {id: 1, start_date: '2026-12-14T09:00:00Z'}).catch((cause: Error) => cause.message)
			const saved = update(client, {id: 1, done: true})
			await vi.waitFor(() => expect(held).toHaveLength(1))

			held[0].reject(new Error('not saved'))
			await vi.waitFor(() => expect(held).toHaveLength(2))
			held[1].resolve()

			expect(await failed).toBe('not saved')
			await expect(saved).resolves.toEqual({id: 1})
		})

		it('does not send a waiting one for somebody else', async () => {
			const held = holdPatches()
			const client = new QueryClient()
			const first = update(client, {id: 1, start_date: '2026-12-14T09:00:00Z'}).catch(() => 'aborted')
			const second = update(client, {id: 1, done: true}).catch(() => 'aborted')
			await vi.waitFor(() => expect(held).toHaveLength(1))

			vi.mocked(assertClientRequestContext).mockImplementation(() => {
				throw new Error('identity changed')
			})
			vi.mocked(isClientRequestContextCurrent).mockReturnValue(false)
			held[0].resolve()

			expect(await Promise.all([first, second])).toEqual(['aborted', 'aborted'])
			expect(held).toHaveLength(1)
		})

		it.each([
			['the time it had', (answer: {reject: (cause: Error) => void}) => answer.reject(new Error('denied')), '09'],
			['the time that was saved', (answer: {resolve: (data: Task) => void}) =>
				answer.resolve({start_date: '2026-12-14T10:00:00Z', done: false}), '10'],
		])('shows %s when the one after a move is refused', async (_name, answerMove, hour) => {
			const held = holdPatches()
			const client = new QueryClient()
			const key = taskKeys.list({project: 1})
			client.setQueryData(taskKeys.detail(1), {id: 1, start_date: '2026-12-14T09:00:00Z', done: false})
			client.setQueryData(key, {items: [{id: 1, start_date: '2026-12-14T09:00:00Z', done: false}], total: 1})
			const move = update(client, {id: 1, start_date: '2026-12-14T10:00:00Z'}).catch(() => {})
			const done = update(client, {id: 1, done: true}).catch(() => {})
			await vi.waitFor(() => expect(held).toHaveLength(1))

			answerMove(held[0])
			await move
			await vi.waitFor(() => expect(held).toHaveLength(2))
			held[1].reject(new Error('denied'))
			await done

			const shown = {start_date: `2026-12-14T${hour}:00:00Z`, done: false}
			expect(client.getQueryData<Task>(taskKeys.detail(1))).toMatchObject(shown)
			expect(client.getQueryData<PaginatedTask>(key)?.items).toMatchObject([shown])
		})

		it('sends a favorite only after the save before it is answered', async () => {
			const held = holdPatches()
			const client = new QueryClient()
			const done = update(client, {id: 1, done: true})
			const favorite = client.getMutationCache()
				.build(client, favoriteTaskMutationOptions())
				.execute({id: 1, is_favorite: false})
			const later = update(client, {id: 1, priority: 3})
			await vi.waitFor(() => expect(sdk.patchTasksRead).toHaveBeenCalled())
			await new Promise(resolve => setTimeout(resolve))
			expect(held.map(({path}) => path)).toEqual(['/done'])

			held[0].resolve()
			await vi.waitFor(() => expect(held).toHaveLength(2))
			expect(held[1].path).toBe('/is_favorite')

			held[1].resolve()
			await vi.waitFor(() => expect(held).toHaveLength(3))
			expect(held[2].path).toBe('/priority')
			held[2].resolve()
			await Promise.all([done, favorite, later])
		})

		it('moves a plan along only after the save before it is answered', async () => {
			const held = holdPatches()
			const client = new QueryClient()
			const at = (day: number, hour: number) => new Date(2026, 11, day, hour).toISOString()
			sdk.tasksBulkUpdate.mockResolvedValue({data: {tasks: [{id: 1}]}})
			const done = update(client, {id: 1, done: true})
			const bulk = client.getMutationCache()
				.build(client, bulkUpdateTasksMutationOptions())
				.execute({
					target: {
						kind: 'ids',
						taskIds: [1],
					},
					values: {due_date: at(18, 12)},
					tasks: [normalizeTask({
						id: 1,
						start_date: at(14, 9),
						due_date: at(15, 17),
					})],
				})
			await vi.waitFor(() => expect(sdk.tasksBulkUpdate).toHaveBeenCalled())
			await new Promise(resolve => setTimeout(resolve))
			expect(held.map(({path}) => path)).toEqual(['/done'])

			held[0].resolve()
			await vi.waitFor(() => expect(held).toHaveLength(2))
			expect(held[1].path).toBe('/start_date')
			held[1].resolve()
			await Promise.all([done, bulk])
		})
	})

	it('refreshes cached tasks and lists after a bulk update', async () => {
		const client = new QueryClient()
		const key = taskKeys.list({project: 1})
		client.setQueryData(taskKeys.detail(1), {id: 1, title: 'a', priority: 0})
		client.setQueryData(taskKeys.detail(2), {id: 2, title: 'b', priority: 0})
		client.setQueryData(key, {items: [{id: 1, title: 'a'}, {id: 2, title: 'b'}], total: 2})
		sdk.tasksBulkUpdate.mockResolvedValue({data: {tasks: [
			{id: 1, project_id: 1, title: 'a', priority: 3},
			{id: 2, project_id: 1, title: 'b', priority: 3},
		]}})
		await client.getMutationCache()
			.build(client, bulkUpdateTasksMutationOptions())
			.execute({target: {kind: 'ids', taskIds: [1, 2]}, values: {priority: 3}})
		expect(client.getQueryData<Task>(taskKeys.detail(1))?.priority).toBe(3)
		expect(client.getQueryData<Task>(taskKeys.detail(2))?.priority).toBe(3)
		expect(client.getQueryData<PaginatedTask>(key)?.items).toMatchObject([{priority: 3}, {priority: 3}])
		expect(client.getQueryState(key)?.isInvalidated).toBe(true)
		expect(client.getQueryState(taskKeys.detail(2))?.isInvalidated).toBe(true)
	})

	it('reports the updated count and invalidates every cached detail for a query target', async () => {
		const client = new QueryClient()
		const key = taskKeys.list({project: 1})
		for (const id of [1, 2, 3, 4]) {
			client.setQueryData(taskKeys.detail(id), {id, project_id: 1, title: `t${id}`})
		}
		client.setQueryData(key, {
			items: [1, 2, 3, 4].map(id => ({id, project_id: 1, title: `t${id}`})),
			total: 4,
		})
		sdk.tasksBulkUpdate.mockResolvedValue({data: {tasks: [1, 2, 3].map(id => ({id, project_id: 9, title: `t${id}`}))}})
		await client.getMutationCache()
			.build(client, bulkUpdateTasksMutationOptions())
			.execute({
				target: {kind: 'query', selector: {project_id: 1, project_view_id: 2}, total: 412},
				values: {project_id: 9},
			})
		expect(success).toHaveBeenCalledWith({message: '3 tasks updated.'})
		// Not in the response, so only the blanket detail invalidation can mark it.
		expect(client.getQueryState(taskKeys.detail(4))?.isInvalidated).toBe(true)
	})

	it('stops a bulk write before the next batch when the identity changes', async () => {
		const {assertClientRequestContext, isClientRequestContextCurrent} = await import('@/client/requestContext')
		const client = new QueryClient()
		sdk.tasksBulkCreate.mockImplementation(({body}) => {
			vi.mocked(isClientRequestContextCurrent).mockReturnValue(false)
			vi.mocked(assertClientRequestContext).mockImplementation(() => {
				throw new DOMException('Changed identity', 'AbortError')
			})
			return {data: {tasks: body.tasks.map((task: Task) => ({...task, id: 1}))}}
		})
		await expect(client.getMutationCache()
			.build(client, bulkCreateTasksMutationOptions())
			.execute(Array.from({length: 101}, (_, index) => ({title: String(index), project_id: 1}))))
			.rejects.toThrow('Changed identity')
		expect(sdk.tasksBulkCreate).toHaveBeenCalledTimes(1)
	})

	it('keeps the cached per-view position when the moved task comes back without one', async () => {
		const client = new QueryClient()
		const key = kanbanKeys.board(1, 2)
		client.setQueryData(key, {
			buckets: [
				{id: 3, count: 1, tasks: [{id: 1, position: 42, bucket_id: 3}]},
				{id: 4, count: 0, tasks: []},
			],
		})
		sdk.taskBucketUpdate.mockResolvedValue({data: {bucket_id: 4, task: {id: 1, position: 0}}})
		await client.getMutationCache()
			.build(client, moveTaskMutationOptions())
			.execute({project: 1, view: 2, bucket: 4, task: {id: 1}})
		expect(client.getQueryData<BoardData>(key)?.buckets[1].tasks)
			.toMatchObject([{id: 1, position: 42, bucket_id: 4}])
	})

	it('renames the moved view bucket on the cached task and leaves other views alone', async () => {
		const client = new QueryClient()
		const detail = taskKeys.detail(1, ['buckets'])
		client.setQueryData(detail, {
			id: 1,
			buckets: [
				{id: 3, project_view_id: 2, title: 'To-Do'},
				{id: 8, project_view_id: 5, title: 'Backlog'},
			],
		})
		client.setQueryData(kanbanKeys.board(1, 2), {
			buckets: [
				{id: 3, project_view_id: 2, title: 'To-Do', count: 1, tasks: [{id: 1}]},
				{id: 4, project_view_id: 2, title: 'Done', count: 0, tasks: []},
			],
		})
		sdk.taskBucketUpdate.mockResolvedValue({data: {bucket_id: 4, task: {id: 1}}})
		await client.getMutationCache()
			.build(client, moveTaskMutationOptions())
			.execute({project: 1, view: 2, bucket: 4, task: {id: 1}})
		expect(client.getQueryData<Task>(detail)?.buckets).toMatchObject([
			{id: 4, project_view_id: 2, title: 'Done'},
			{id: 8, project_view_id: 5, title: 'Backlog'},
		])
	})

	it('renames the moved view bucket from the cached bucket list when no board is cached', async () => {
		const client = new QueryClient()
		const detail = taskKeys.detail(1, ['buckets'])
		const queryFn = vi.fn(() => ({id: 1, buckets: [{id: 3, project_view_id: 2, title: 'To-Do'}]}))
		const unsubscribe = new QueryObserver(client, {queryKey: detail, queryFn}).subscribe(() => {})
		await vi.waitFor(() => expect(queryFn).toHaveBeenCalledTimes(1))
		client.setQueryData(bucketKeys.list(1, 2), [
			{id: 3, project_view_id: 2, title: 'To-Do'},
			{id: 4, project_view_id: 2, title: 'Done'},
		])
		sdk.taskBucketUpdate.mockResolvedValue({data: {bucket_id: 4, task: {id: 1}}})
		await client.getMutationCache()
			.build(client, moveTaskMutationOptions())
			.execute({project: 1, view: 2, bucket: 4, task: {id: 1}})
		expect(client.getQueryData<Task>(detail)?.buckets).toMatchObject([
			{id: 4, project_view_id: 2, title: 'Done'},
		])
		expect(queryFn).toHaveBeenCalledTimes(1)
		unsubscribe()
	})

	it('refetches the watched task detail when neither the board nor the bucket list is cached', async () => {
		const client = new QueryClient()
		const queryFn = vi.fn(() => ({id: 1, buckets: [{id: 3, project_view_id: 2, title: 'To-Do'}]}))
		const observer = new QueryObserver(client, {queryKey: taskKeys.detail(1, ['buckets']), queryFn})
		const unsubscribe = observer.subscribe(() => {})
		await vi.waitFor(() => expect(queryFn).toHaveBeenCalledTimes(1))
		sdk.taskBucketUpdate.mockResolvedValue({data: {bucket_id: 4, task: {id: 1}}})
		await client.getMutationCache()
			.build(client, moveTaskMutationOptions())
			.execute({project: 1, view: 2, bucket: 4, task: {id: 1}})
		await vi.waitFor(() => expect(queryFn).toHaveBeenCalledTimes(2))
		unsubscribe()
	})

	it('reorders only cached lists for the affected view', async () => {
		const client = new QueryClient()
		const key = taskKeys.list({project: 1, view: 2, params: {sort_by: ['position']}})
		const other = taskKeys.list({project: 1, view: 3, params: {sort_by: ['position']}})
		const data = {items: [{id: 1, position: 1}, {id: 2, position: 2}], total: 2}
		client.setQueryData(key, data)
		client.setQueryData(other, data)
		sdk.tasksPositionUpdate.mockResolvedValue({data: {position: 3}})
		await client.getMutationCache()
			.build(client, updateTaskPositionMutationOptions())
			.execute({taskId: 1, project_view_id: 2, position: 3})
		expect(client.getQueryData<PaginatedTask>(key)?.items?.map(task => task.id)).toEqual([2, 1])
		expect(client.getQueryData(other)).toEqual(data)
	})

	it('reorders descending lists in their own direction and leaves unsorted ones alone', async () => {
		const client = new QueryClient()
		const descending = taskKeys.list({
			project: 1,
			view: 2,
			params: {sort_by: ['position'], order_by: ['desc']},
		})
		const search = taskKeys.list({project: 1, view: 2, params: {q: 'term'}})
		const data = {items: [{id: 2, position: 2}, {id: 1, position: 1}], total: 2}
		client.setQueryData(descending, data)
		client.setQueryData(search, data)
		sdk.tasksPositionUpdate.mockResolvedValue({data: {position: 3}})
		await client.getMutationCache()
			.build(client, updateTaskPositionMutationOptions())
			.execute({taskId: 1, project_view_id: 2, position: 3})
		expect(client.getQueryData<PaginatedTask>(descending)?.items?.map(task => task.id)).toEqual([1, 2])
		expect(client.getQueryData<PaginatedTask>(search)?.items?.map(task => task.id)).toEqual([2, 1])
	})

	it('serializes clearing a date and relative reminders as valid API dates', () => {
		expect(taskWriteBody({
			due_date: '',
			reminders: [{relative_to: 'due_date', relative_period: -60, reminder: ''}],
		})).toEqual({
			due_date: '0001-01-01T00:00:00Z',
			reminders: [{
				relative_to: 'due_date',
				relative_period: -60,
				reminder: '0001-01-01T00:00:00Z',
			}],
		})
	})

	it('leaves boards without the completed task untouched and unfetched', async () => {
		const {projectKeys} = await import('./projects')
		const client = new QueryClient()
		const otherKey = kanbanKeys.board(1, 5)
		const otherBoard: BoardData = {
			buckets: [
				normalizeBucket({id: 6, count: 0, tasks: []}),
				normalizeBucket({id: 7, count: 0, tasks: []}),
			],
		}
		client.setQueryData(projectKeys.detail(1), {
			id: 1,
			views: [{id: 2, done_bucket_id: 4}, {id: 5, done_bucket_id: 7}],
		})
		client.setQueryData(kanbanKeys.board(1, 2), {
			buckets: [
				{id: 3, count: 1, tasks: [{id: 1, done: false}]},
				{id: 4, count: 0, tasks: []},
			],
		})
		client.setQueryData(otherKey, otherBoard)
		sdk.patchTasksRead.mockResolvedValue({data: {id: 1, project_id: 1, done: true}})
		await client.getMutationCache()
			.build(client, updateTaskMutationOptions())
			.execute({id: 1, done: true})
		// structural sharing hides no-op rewrites, so count writes instead: 1 = seed only
		expect(client.getQueryState(otherKey)?.dataUpdateCount).toBe(1)
		expect(sdk.projectViewBucketsTasksList).not.toHaveBeenCalled()
	})

	it('inserts a created card into a scrolled board without refetching it, while lists still refetch', async () => {
		const {client, board, list, unsubscribe} = await seedScrolledBoard()
		sdk.tasksCreate.mockResolvedValue({data: {id: 99, title: 'new', project_id: 1, bucket_id: 3}})
		await client.getMutationCache()
			.build(client, createTaskMutationOptions())
			.execute({title: 'new', project_id: 1, bucket_id: 3})
		const data = client.getQueryData<BoardData>(board.queryKey)!
		expect(data.buckets[0].tasks[0]).toMatchObject({id: 99, bucket_id: 3})
		expect(data.buckets[0].tasks).toHaveLength(31)
		expect(data.buckets[0].count).toBe(31)
		expect(sdk.projectViewBucketsTasksList).toHaveBeenCalledOnce()
		expect(sdk.projectTasksList).toHaveBeenCalledTimes(2)
		expect(client.getQueryState(board.queryKey)?.isInvalidated).toBe(true)
		expect(client.getQueryState(list.queryKey)?.isInvalidated).toBe(false)
		unsubscribe()
	})

	it('drops a deleted card from a scrolled board without refetching it', async () => {
		const {client, board, unsubscribe} = await seedScrolledBoard()
		sdk.tasksDelete.mockResolvedValue({})
		await client.getMutationCache()
			.build(client, deleteTaskMutationOptions())
			.execute(1)
		const data = client.getQueryData<BoardData>(board.queryKey)!
		expect(data.buckets[0].tasks.map(task => task.id)).not.toContain(1)
		expect(data.buckets[0].count).toBe(29)
		expect(sdk.projectViewBucketsTasksList).toHaveBeenCalledOnce()
		expect(sdk.projectTasksList).toHaveBeenCalledTimes(2)
		unsubscribe()
	})

	it('marks the trash and time entries stale after deleting a task', async () => {
		const client = new QueryClient()
		client.setQueryData(trashKeys.taskList(1), {
			items: [],
			page: 1,
			per_page: 50,
			total: 0,
			total_pages: 0,
		})
		client.setQueryData(timeEntryKeys.list('', 'UTC', 1), {
			items: [],
			page: 1,
			per_page: 50,
			total: 0,
			total_pages: 0,
		})
		sdk.tasksDelete.mockResolvedValue({})
		await client.getMutationCache()
			.build(client, deleteTaskMutationOptions())
			.execute(5)
		expect(sdk.tasksDelete).toHaveBeenCalledWith({path: {task: 5}})
		expect(client.getQueryState(trashKeys.taskList(1))?.isInvalidated).toBe(true)
		expect(client.getQueryState(timeEntryKeys.list('', 'UTC', 1))?.isInvalidated).toBe(true)
	})

	it('inserts a duplicate into the default bucket of every cached view', async () => {
		const client = await seedDefaultBucketBoards()
		sdk.tasksDuplicate.mockResolvedValue({data: {duplicated_task: {id: 9, project_id: 1, bucket_id: 0}}})
		await client.getMutationCache()
			.build(client, duplicateTaskMutationOptions())
			.execute(1)
		expect(client.getQueryData<BoardData>(kanbanKeys.board(1, 2))?.buckets
			.map(bucket => bucket.tasks.map(task => task.id))).toEqual([[], [9]])
		expect(client.getQueryData<BoardData>(kanbanKeys.board(1, 5))?.buckets[0].tasks
			.map(task => task.id)).toEqual([9])
	})

	it('inserts a done card into the done bucket even when another bucket was requested', async () => {
		const {projectKeys} = await import('./projects')
		const client = await seedDefaultBucketBoards()
		client.setQueryData(projectKeys.detail(1), {
			id: 1,
			views: [{
				id: 2,
				bucket_configuration_mode: 'manual',
				default_bucket_id: 4,
				done_bucket_id: 3,
			}],
		})
		sdk.tasksCreate.mockResolvedValue({
			data: {
				id: 9,
				project_id: 1,
				bucket_id: 4,
				done: true,
			},
		})
		await client.getMutationCache()
			.build(client, createTaskMutationOptions())
			.execute({
				title: 'new',
				project_id: 1,
				bucket_id: 4,
				done: true,
			})
		expect(client.getQueryData<BoardData>(kanbanKeys.board(1, 2))?.buckets
			.map(bucket => bucket.tasks.map(task => task.id))).toEqual([
			[9],
			[],
		])
	})

	it('caches a created card with its stored position in each view', async () => {
		const client = await seedDefaultBucketBoards()
		sdk.tasksCreate.mockResolvedValue({data: {id: 9, project_id: 1, position: 0, positions: [
			{task_id: 9, project_view_id: 2, position: 250},
			{task_id: 9, project_view_id: 5, position: 100},
		]}})
		await client.getMutationCache()
			.build(client, createTaskMutationOptions())
			.execute({title: 'new', project_id: 1})
		expect(client.getQueryData<BoardData>(kanbanKeys.board(1, 2))?.buckets[1].tasks[0].position).toBe(250)
		expect(client.getQueryData<BoardData>(kanbanKeys.board(1, 5))?.buckets[0].tasks[0].position).toBe(100)
	})

	it('keeps the input order of a bulk batch by inserting it back to front', async () => {
		const client = await seedDefaultBucketBoards()
		sdk.tasksBulkCreate.mockImplementation(({body}) => ({
			data: {
				tasks: body.tasks.map((task: Task, index: number) => ({
					...task,
					id: 20 + index,
					project_id: 1,
				})),
			},
		}))
		await client.getMutationCache()
			.build(client, bulkCreateTasksMutationOptions())
			.execute([
				{title: 'a', project_id: 1},
				{title: 'b', project_id: 1},
			])
		expect(client.getQueryData<BoardData>(kanbanKeys.board(1, 2))?.buckets[1]).toMatchObject({
			count: 2,
			tasks: [{id: 20}, {id: 21}],
		})
	})

	it('leaves a filter-configured board to its stale mark', async () => {
		const {projectKeys} = await import('./projects')
		const client = new QueryClient()
		const filtered = kanbanKeys.board(1, 2)
		const manual = kanbanKeys.board(1, 5)
		const board = {buckets: [normalizeBucket({id: 3, count: 0, tasks: []})]}
		client.setQueryData(projectKeys.detail(1), {
			id: 1,
			views: [
				{id: 2, bucket_configuration_mode: 'filter'},
				{id: 5, bucket_configuration_mode: 'manual'},
			],
		})
		client.setQueryData(filtered, board)
		client.setQueryData(manual, {
			buckets: [normalizeBucket({id: 6, count: 0, tasks: []})],
		})
		sdk.tasksCreate.mockResolvedValue({data: {id: 99, project_id: 1}})
		await client.getMutationCache()
			.build(client, createTaskMutationOptions())
			.execute({title: 'new', project_id: 1})
		expect(client.getQueryData<BoardData>(filtered)).toEqual(board)
		expect(client.getQueryState(filtered)?.isInvalidated).toBe(true)
		expect(client.getQueryData<BoardData>(manual)?.buckets[0].tasks.map(task => task.id)).toEqual([99])
	})

	it('refetches the open boards a created card cannot be patched into', async () => {
		const {projectKeys} = await import('./projects')
		const client = new QueryClient()
		client.setQueryData(projectKeys.detail(1), {
			id: 1,
			views: [
				{
					id: 2,
					bucket_configuration_mode: 'filter',
				},
				{
					id: 5,
					bucket_configuration_mode: 'manual',
					default_bucket_id: 6,
				},
			],
		})
		const emptyBoard = () => Promise.resolve({
			buckets: [normalizeBucket({
				id: 6,
				count: 0,
				tasks: [],
			})],
		})
		const readFilterView = vi.fn(emptyBoard)
		const readSearched = vi.fn(emptyBoard)
		const readPlain = vi.fn(emptyBoard)
		const searched = kanbanKeys.board(1, 5, {q: 'milk'})
		const plain = kanbanKeys.board(1, 5)
		const observers = [
			new QueryObserver(client, {
				queryKey: kanbanKeys.board(1, 2),
				queryFn: readFilterView,
			}),
			new QueryObserver(client, {
				queryKey: searched,
				queryFn: readSearched,
			}),
			new QueryObserver(client, {
				queryKey: plain,
				queryFn: readPlain,
			}),
		].map(observer => observer.subscribe(() => {}))
		await vi.waitFor(() => {
			expect(client.getQueryData(kanbanKeys.board(1, 2))).toBeDefined()
			expect(client.getQueryData(searched)).toBeDefined()
			expect(client.getQueryData(plain)).toBeDefined()
		})
		sdk.tasksCreate.mockResolvedValue({data: {id: 99, project_id: 1}})
		sdk.projectTasksList.mockResolvedValue({data: {items: [], total: 0}})

		await client.getMutationCache()
			.build(client, createTaskMutationOptions())
			.execute({title: 'new', project_id: 1})
		observers.forEach(stop => stop())

		expect(readFilterView).toHaveBeenCalledTimes(2)
		expect(readSearched).toHaveBeenCalledTimes(2)
		expect(client.getQueryData<BoardData>(searched)?.buckets[0].tasks).toEqual([])
		expect(readPlain).toHaveBeenCalledTimes(1)
		expect(client.getQueryData<BoardData>(plain)?.buckets[0].tasks.map(task => task.id)).toEqual([99])
	})

	it('renames the cached task bucket when toggling done moves the card', async () => {
		const {projectKeys} = await import('./projects')
		const client = new QueryClient()
		const detail = taskKeys.detail(1, ['buckets'])
		client.setQueryData(projectKeys.detail(1), {
			id: 1,
			views: [{id: 2, done_bucket_id: 4, default_bucket_id: 3}],
		})
		client.setQueryData(kanbanKeys.board(1, 2), {
			buckets: [
				{id: 3, project_view_id: 2, title: 'To-Do', count: 1, tasks: [{id: 1, done: false}]},
				{id: 4, project_view_id: 2, title: 'Done', count: 0, tasks: []},
			],
		})
		client.setQueryData(detail, {
			id: 1,
			done: false,
			buckets: [{id: 3, project_view_id: 2, title: 'To-Do'}],
		})
		sdk.patchTasksRead.mockResolvedValue({data: {id: 1, project_id: 1, done: true}})
		await client.getMutationCache()
			.build(client, updateTaskMutationOptions())
			.execute({id: 1, done: true})
		expect(client.getQueryData<Task>(detail)?.buckets).toMatchObject([
			{id: 4, project_view_id: 2, title: 'Done'},
		])
		sdk.patchTasksRead.mockResolvedValue({data: {id: 1, project_id: 1, done: false}})
		await client.getMutationCache()
			.build(client, updateTaskMutationOptions())
			.execute({id: 1, done: false})
		expect(client.getQueryData<Task>(detail)?.buckets).toMatchObject([
			{id: 3, project_view_id: 2, title: 'To-Do'},
		])
	})

	it('renames the done bucket on a detail opened without a board from the cached bucket list', async () => {
		const {projectKeys} = await import('./projects')
		const client = new QueryClient()
		const detail = taskKeys.detail(1, ['buckets'])
		const queryFn = vi.fn(() => ({
			id: 1,
			project_id: 1,
			done: false,
			buckets: [{id: 3, project_view_id: 2, title: 'To-Do'}],
		}))
		const unsubscribe = new QueryObserver(client, {queryKey: detail, queryFn}).subscribe(() => {})
		await vi.waitFor(() => expect(queryFn).toHaveBeenCalledTimes(1))
		client.setQueryData(projectKeys.detail(1), {
			id: 1,
			views: [{id: 2, default_bucket_id: 3, done_bucket_id: 4}],
		})
		client.setQueryData(bucketKeys.list(1, 2), [
			{id: 3, project_view_id: 2, title: 'To-Do'},
			{id: 4, project_view_id: 2, title: 'Done'},
		])
		sdk.patchTasksRead.mockResolvedValue({data: {id: 1, project_id: 1, done: true}})
		await client.getMutationCache()
			.build(client, updateTaskMutationOptions())
			.execute({id: 1, done: true})
		expect(client.getQueryData<Task>(detail)?.buckets).toMatchObject([
			{id: 4, project_view_id: 2, title: 'Done'},
		])
		expect(queryFn).toHaveBeenCalledTimes(1)
		expect(sdk.projectViewBucketsTasksList).not.toHaveBeenCalled()
		expect(sdk.bucketsList).not.toHaveBeenCalled()
		unsubscribe()
	})
})

describe('task places', () => {
	const task: Task = {
		id: 1,
		title: 'Milk',
		places: [{
			id: 2,
			title: 'Supermarket',
		}],
	}

	beforeEach(() => vi.resetAllMocks())

	it.each([
		['a task', () => {
			sdk.patchTasksRead.mockResolvedValue({data: {
				id: 1,
				project_id: 1,
				done: true,
			}})
			return (client: QueryClient) => client.getMutationCache()
				.build(client, updateTaskMutationOptions())
				.execute({
					id: 1,
					done: true,
				})
		}],
		['several tasks', () => {
			sdk.tasksBulkUpdate.mockResolvedValue({data: {tasks: [{
				id: 1,
				project_id: 1,
				done: true,
			}]}})
			return (client: QueryClient) => client.getMutationCache()
				.build(client, bulkUpdateTasksMutationOptions())
				.execute({
					target: {
						kind: 'ids',
						taskIds: [1],
					},
					values: {done: true},
				})
		}],
	])('keeps what the response leaves out when marking %s done moves the card', async (_name, prepare) => {
		const {projectKeys} = await import('./projects')
		const client = new QueryClient()
		client.setQueryData(projectKeys.detail(1), {
			id: 1,
			views: [{
				id: 2,
				done_bucket_id: 4,
			}],
		})
		const card = {
			...task,
			attachments: [{id: 7}],
			labels: [{id: 9}],
		}
		client.setQueryData(kanbanKeys.board(1, 2), {
			buckets: [
				normalizeBucket({
					id: 3,
					count: 1,
					tasks: [card],
				}),
				normalizeBucket({
					id: 4,
					count: 0,
					tasks: [],
				}),
			],
		})

		await prepare()(client)

		const [open, done] = client.getQueryData<BoardData>(kanbanKeys.board(1, 2))!.buckets
		expect(open.tasks).toEqual([])
		expect(done.tasks).toMatchObject([{
			...card,
			done: true,
			bucket_id: 4,
		}])
	})

	it('caches only the id and title of an attached place, never where it is', async () => {
		const client = new QueryClient()
		client.setQueryData(taskKeys.detail(1), task)
		sdk.taskPlacesCreate.mockResolvedValue({data: {}})
		const place = {
			id: 3,
			title: 'Bakery',
			spots: [{
				address: 'Main Street 1',
				latitude: 52.52,
				longitude: 13.405,
				radius: 200,
			}],
		}

		await client.getMutationCache().build(client, addTaskPlaceMutationOptions()).execute({
			taskId: 1,
			place,
		})

		expect(sdk.taskPlacesCreate).toHaveBeenCalledExactlyOnceWith({
			path: {task: 1},
			body: {place_id: 3},
		})
		// In the order the API uses
		expect(client.getQueryData<Task>(taskKeys.detail(1))?.places).toEqual([
			{
				id: 3,
				title: 'Bakery',
			},
			{
				id: 2,
				title: 'Supermarket',
			},
		])
	})

	it('removes a place from the cached task only once the server has', async () => {
		const client = new QueryClient()
		client.setQueryData(taskKeys.detail(1), task)
		const remove = () => client.getMutationCache().build(client, removeTaskPlaceMutationOptions()).execute({
			taskId: 1,
			placeId: 2,
		})

		sdk.taskPlacesDelete.mockRejectedValueOnce(new Error('nope'))
		await expect(remove()).rejects.toThrow('nope')
		expect(client.getQueryData<Task>(taskKeys.detail(1))?.places).toEqual(task.places)

		sdk.taskPlacesDelete.mockResolvedValueOnce({})
		await remove()
		expect(sdk.taskPlacesDelete).toHaveBeenLastCalledWith({
			path: {
				task: 1,
				place: 2,
			},
		})
		expect(client.getQueryData<Task>(taskKeys.detail(1))?.places).toEqual([])
	})
})
