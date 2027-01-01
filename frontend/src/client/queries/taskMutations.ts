import {useMutation, type QueryClient} from '@tanstack/vue-query'
import {
	tasksCreate,
	patchTasksRead,
	tasksDelete,
	tasksBulkCreate,
	tasksBulkUpdate,
	tasksDuplicate,
	tasksMarkRead,
	taskAssigneesCreate,
	taskAssigneesDelete,
	taskLabelsCreate,
	taskLabelsDelete,
	taskPlacesCreate,
	taskPlacesDelete,
	tasksRelationsCreate,
	tasksRelationsDelete,
	tasksPositionUpdate,
	taskBucketUpdate,
	type Task,
	type TaskWritable,
	type BulkTaskLabelChanges,
	type BulkTaskSelector,
	type User,
	type Label,
	type TaskPlaceReference,
	type TaskRelationWritable,
	type TasksRelationsDeleteData,
	type TaskPositionWritable,
	type Bucket,
} from '@/client/generated'
import {
	assertClientRequestContext,
	captureClientRequestContext,
	type ClientRequestContext,
} from '@/client/requestContext'
import {contextMutationOptions} from './contextMutation'
import {allTasksQuery, selectorScope, taskKeys, type PaginatedTaskResponse, type TaskResponse} from './tasks'
import {bucketKeys, kanbanKeys, normalizeBucket, type BoardData} from './kanban'
import {
	insertTaskIntoBoards,
	invalidateAfterRepeat,
	invalidateTaskMembership,
	mapTaskEverywhere,
	removeTaskEverywhere,
	replaceTaskEverywhere,
	setRelationsEverywhere,
	taskQueryKeys,
} from './taskCache'
import {getCachedProject, projectKeys} from './projects'
import {labelKeys} from './labels'
import {invalidateAfterTrashChange} from './trash'
import {getDefaultBucketId, moveTaskToBucket} from '@/helpers/task'
import {moveTaskTo} from '@/helpers/taskDates'
import type {RelationEdge} from '@/helpers/taskRelations'
import {translatedError} from '@/message'
import {parseDateOrNull} from '@/helpers/parseDateOrNull'
import {isBrowserOffline, OfflineError} from '@/client/offline/network'
import {outboxEntries, queueTaskCreates, queueTaskUpdate, sendQueuedChangesFirst} from '@/client/offline/outbox'
import {currentOfflineOwner} from '@/client/offline/owner'
import {taskPatchBody, taskWriteBody} from './taskWrite'
import {sortTaskPlaces} from '@/helpers/places'
import {i18n} from '@/i18n'

export {taskWriteBody}

type TaskWithId = Task & {id: number}
const hasId = (task: Task): task is TaskWithId => task.id !== undefined

// Takes the response as it is: normalized, the fields it leaves out would empty those of the card.
function reconcileDoneBuckets(client: QueryClient, task: TaskWithId) {
	const handled = new Set<number>()
	for (const [key, board] of client.getQueriesData<BoardData>({queryKey: kanbanKeys.all})) {
		const project = kanbanKeys.projectOf(key)
		const viewId = kanbanKeys.viewOf(key)
		if (!board || project === undefined || viewId === undefined) continue
		const view = getCachedProject(project, client)?.views?.find(item => item.id === viewId)
		if (!view?.done_bucket_id) continue
		const source = board.buckets.find(bucket => bucket.tasks.some(item => item.id === task.id))
		if (!source) continue
		handled.add(viewId)
		const target = task.done
			? view.done_bucket_id
			: source.id === view.done_bucket_id
				? getDefaultBucketId(view, board.buckets)
				: source.id
		if (target === undefined) continue
		const buckets = moveTaskToBucket(board.buckets, task, target)
		if (buckets === board.buckets) continue
		client.setQueryData(key, {...board, buckets: buckets.map(normalizeBucket)})
		reconcileTaskBuckets(client, {project, view: viewId, bucket: target, task: task.id})
	}
	reconcileDoneBucketsWithoutBoard(client, task, handled)
}

// Without a board holding the card, the detail's own buckets array is the only record of where it sits.
function reconcileDoneBucketsWithoutBoard(client: QueryClient, task: TaskWithId, handled: Set<number>) {
	const project = task.project_id
	if (!project) return
	for (const view of getCachedProject(project, client)?.views ?? []) {
		if (view.id === undefined || handled.has(view.id) || !view.done_bucket_id) continue
		const source = cachedTaskBucketId(client, task.id, view.id)
		if (source === undefined) continue
		const target = task.done
			? view.done_bucket_id
			: source === view.done_bucket_id
				? getDefaultBucketId(view, cachedViewBuckets(client, project, view.id) ?? [])
				: undefined
		if (target === undefined || target === source) continue
		reconcileTaskBuckets(client, {
			project,
			view: view.id,
			bucket: target,
			task: task.id,
		})
	}
}

function cachedTaskBucketId(client: QueryClient, task: number, view: number): number | undefined {
	for (const [, detail] of client.getQueriesData<TaskResponse>({queryKey: taskKeys.details})) {
		if (detail?.id !== task) continue
		const bucket = detail.buckets?.find(item => item.project_view_id === view)
		if (bucket?.id !== undefined) return bucket.id
	}
	return undefined
}

function cachedViewBuckets(client: QueryClient, project: number, view: number) {
	const board = client.getQueriesData<BoardData>({queryKey: kanbanKeys.view(project, view)})
		.find(([, data]) => data)?.[1]
	return board?.buckets ?? client.getQueryData<Bucket[]>(bucketKeys.list(project, view))
}

export function createTaskMutationOptions() {
	return contextMutationOptions({
		mutationFn: async (task: Task & Required<Pick<Task, 'project_id'>>, {client}): Promise<Task> => {
			if (isBrowserOffline()) return queueTaskCreates([task], client)[0]
			return (await tasksCreate({
				path: {project: task.project_id},
				body: taskWriteBody(task),
			})).data
		},
		onSuccess: (task, _input, client) => insertTaskIntoBoards(client, task),
		onSettled: (_task, client) => invalidateTaskMembership(client, undefined, 'active'),
	})
}

// The server reads the whole task, applies the patch and writes the task back, so of two patches at
// the same time one is lost. The next one for a task waits for the answer to the one before.
const updatesInFlight = new Map<number, Promise<unknown>>()

async function afterUpdateInFlight<T>(taskId: number, send: () => Promise<T>): Promise<T> {
	// Whether the one before was saved or failed, its own caller hears about it.
	const sent = updatesInFlight.get(taskId)?.then(send, send) ?? send()
	updatesInFlight.set(taskId, sent)
	try {
		return await sent
	} finally {
		if (updatesInFlight.get(taskId) === sent) updatesInFlight.delete(taskId)
	}
}

// Offline a change is queued or refused at once, so it overlaps with nothing.
const taskRollbackKey = ({id}: {id: number}) => isBrowserOffline() ? undefined : `task-${id}`

// An edit queued offline while a request hung: what came of that request knows nothing of the edit.
function showQueuedEdit(client: QueryClient, id: number) {
	const owner = currentOfflineOwner()
	for (const entry of outboxEntries.value) {
		if (entry.kind === 'update' && entry.taskId === id && entry.owner === owner) {
			replaceTaskEverywhere(client, {...entry.changes as TaskWritable, id})
		}
	}
}

export function updateTaskMutationOptions(optimistic = false) {
	return contextMutationOptions({
		mutationFn: async (task: Task & Required<Pick<Task, 'id'>>, {client, request}): Promise<Task> => {
			// Before waiting: the request in flight may hang for as long as the connection is gone.
			if (isBrowserOffline()) return queueTaskUpdate(task, client)
			return afterUpdateInFlight(task.id, async () => {
				assertClientRequestContext(request)
				if (isBrowserOffline()) {
					// The cache already shows the edit, so the queue would find nothing changed and drop it.
					if (optimistic) throw new OfflineError()
					return queueTaskUpdate(task, client)
				}
				return (await patchTasksRead({
					path: {task: await sendQueuedChangesFirst(task.id, client)},
					body: taskPatchBody(task),
				})).data
			})
		},
		rollbackKey: taskRollbackKey,
		optimistic: optimistic ? {
			queryKeys: ({id}, client) => taskQueryKeys(client, id),
			// Offline the queue answers at once, and it diffs the edit against the cache it would overwrite.
			update: (task, client) => isBrowserOffline() ? undefined : replaceTaskEverywhere(client, task),
		} : undefined,
		onSuccess: (task, input, client) => {
			replaceTaskEverywhere(client, task)
			reconcileDoneBuckets(client, {...task, id: input.id})
			// Sent done but still open: the task repeated, which may have reopened
			// its subtasks. The response doesn't carry them, so fetch what is shown.
			if (input.done && task.done === false) void invalidateAfterRepeat(client)
		},
		onSettled: ({id}, client) => {
			showQueuedEdit(client, id)
			return invalidateTaskMembership(client, id)
		},
	})
}

export function deleteTaskMutationOptions() {
	return contextMutationOptions({
		mutationFn: async (id: number) => { await tasksDelete({path: {task: id}}) },
		onSuccess: (_data, id, client) => removeTaskEverywhere(client, id),
		onSettled: (_id, client) => invalidateAfterTrashChange(client),
	})
}

export function bulkCreateTasksMutationOptions() {
	return contextMutationOptions({
		mutationFn: async (input: Task[], {client}) => {
			if (isBrowserOffline()) {
				const queued = queueTaskCreates(input.map(task => ({...task, project_id: task.project_id ?? 0})), client)
				return {tasks: queued as (Task | null)[], error: null as unknown}
			}
			const context = captureClientRequestContext()
			const tasks: (Task | null)[] = Array(input.length).fill(null)
			let error: unknown = null
			const groups = new Map<number, {task: Task, index: number}[]>()
			input.forEach((task, index) => {
				const project = task.project_id ?? 0
				groups.set(project, [...(groups.get(project) ?? []), {task, index}])
			})
			for (const [project, entries] of groups) {
				const batches = []
				for (let index = 0; index < entries.length; index += 100) batches.push(entries.slice(index, index + 100))
				// The API inserts batches at the top, so submit the last batch first.
				for (const batch of batches.reverse()) {
					assertClientRequestContext(context)
					try {
						const {data} = await tasksBulkCreate({
							path: {project},
							body: {tasks: batch.map(({task}) => taskWriteBody(task))},
						})
						if (data.tasks?.length !== batch.length) throw translatedError('task.bulkCreateUnexpectedResponse')
						data.tasks!.forEach((task, index) => { tasks[batch[index].index] = task })
					} catch (cause) {
						error ??= cause
						break
					}
				}
			}
			return {tasks, error}
		},
		// The backend keeps the input order top to bottom, so insert back to front.
		onSuccess: ({tasks}, _input, client) => [...tasks].reverse().forEach(task => {
			if (task) insertTaskIntoBoards(client, task)
		}),
		onSettled: (_input, client) => invalidateTaskMembership(client, undefined, 'active'),
	})
}

export type TaskSelectionTarget =
	| {kind: 'ids', taskIds: number[]}
	| {kind: 'query', selector: BulkTaskSelector, total: number}

export type BulkUpdateTasksInput = {
	target: TaskSelectionTarget
	values: TaskWritable & {assignees?: User[]}
	labelChanges?: BulkTaskLabelChanges
	/** The tasks the ids stand for. With them a new due date moves their plans too. */
	tasks?: TaskResponse[]
}

// A new due date moves the whole task, so its plan moves along: by a number of days of its own,
// which the one request for all tasks can't say.
async function movePlansAlong(
	before: TaskResponse[],
	due: Date,
	request: ClientRequestContext,
): Promise<Map<number, Task>> {
	const moved = new Map<number, Task>()
	for (const task of before) {
		const {due_date: _due, ...plan} = moveTaskTo(task, due)
		if (Object.keys(plan).length > 0) {
			moved.set(task.id, await afterUpdateInFlight(task.id, async () => {
				assertClientRequestContext(request)
				return (await patchTasksRead({path: {task: task.id}, body: taskPatchBody(plan)})).data
			}))
		}
	}
	return moved
}

export function bulkUpdateTasksMutationOptions() {
	return contextMutationOptions({
		mutationFn: async ({target, values, labelChanges, tasks}: BulkUpdateTasksInput, {client, request}): Promise<Task[]> => {
			// Offline a query waits for the connection, so fetching the tasks below would hang and then
			// send the change whenever that is back.
			if (isBrowserOffline()) throw new OfflineError()
			const {assignees} = values
			const due = parseDateOrNull(values.due_date)
			const before = due && target.kind === 'query'
				? await client.fetchQuery({...allTasksQuery(selectorScope(target.selector)), staleTime: 0})
				: tasks ?? []
			const body = {
				...(target.kind === 'ids' ? {task_ids: target.taskIds} : {selector: target.selector}),
				fields: Object.keys(values),
				label_changes: labelChanges,
				values: {...taskWriteBody(values), ...(assignees && {assignees})},
			}
			const updated = (await tasksBulkUpdate({body})).data.tasks ?? []
			if (!due) return updated
			const moved = await movePlansAlong(before, due, request)
			return updated.map(task => moved.get(task.id ?? 0) ?? task)
		},
		onSuccess: (tasks, _input, client) => tasks.forEach(task => {
			replaceTaskEverywhere(client, task)
			if (hasId(task)) reconcileDoneBuckets(client, task)
		}),
		onSettled: async ({target, values, labelChanges}, client) => {
			await invalidateTaskMembership(client, undefined, 'active')
			// A selector does not name the tasks it touched, so any cached detail may be stale.
			const detailKeys = target.kind === 'ids'
				? target.taskIds.map(id => [...taskKeys.details, id])
				: [taskKeys.details]
			await Promise.all(detailKeys.map(queryKey => client.invalidateQueries({queryKey})))
			if (labelChanges?.remove?.length) await client.invalidateQueries({queryKey: labelKeys.all})
			if ('is_favorite' in values) await client.invalidateQueries({queryKey: projectKeys.list()})
		},
		successMessage: (tasks, {target}) => {
			const count = target.kind === 'ids' ? target.taskIds.length : tasks.length
			return i18n.global.t('task.bulkEdit.success', {count}, count)
		},
	})
}

export function duplicateTaskMutationOptions() {
	return contextMutationOptions({
		mutationFn: async (id: number) => (await tasksDuplicate({path: {task: id}})).data.duplicated_task!,
		onSuccess: (task, _id, client) => insertTaskIntoBoards(client, task),
		onSettled: (_id, client) => invalidateTaskMembership(client, undefined, 'active'),
	})
}

export function favoriteTaskMutationOptions() {
	return contextMutationOptions({
		mutationFn: async (task: Task & Required<Pick<Task, 'id'>>, {request}) => {
			// Before waiting for a request that may hang while the connection is gone.
			if (isBrowserOffline()) throw new OfflineError()
			return afterUpdateInFlight(task.id, async () => {
				assertClientRequestContext(request)
				return (await patchTasksRead({
					path: {task: task.id},
					body: taskPatchBody({is_favorite: !task.is_favorite}),
				})).data
			})
		},
		rollbackKey: taskRollbackKey,
		optimistic: {
			queryKeys: ({id}, client) => taskQueryKeys(client, id),
			update: (task, client) => mapTaskEverywhere(client, task.id, current => ({
				...current,
				is_favorite: !task.is_favorite,
			})),
		},
		onSuccess: (task, _input, client) => replaceTaskEverywhere(client, task),
		onSettled: async ({id}, client) => {
			showQueuedEdit(client, id)
			await invalidateTaskMembership(client, id)
			await client.invalidateQueries({queryKey: projectKeys.list()})
		},
	})
}

export function markTaskReadMutationOptions() {
	return contextMutationOptions({
		mutationFn: async (id: number) => { await tasksMarkRead({path: {task: id}}) },
		onSuccess: (_data, id, client) => mapTaskEverywhere(client, id, task => ({...task, is_unread: false})),
		onSettled: (id, client) => invalidateTaskMembership(client, id),
	})
}

type AssigneeInput = {taskId: number, user: User & Required<Pick<User, 'id'>>}
export function addTaskAssigneeMutationOptions() {
	return contextMutationOptions({
		mutationFn: async ({taskId, user}: AssigneeInput) =>
			(await taskAssigneesCreate({path: {task: taskId}, body: {user_id: user.id}})).data,
		onSuccess: (_data, {taskId, user}, client) => mapTaskEverywhere(client, taskId, task => ({
			...task,
			assignees: [...task.assignees.filter(item => item.id !== user.id), user],
		})),
		onSettled: ({taskId}, client) => invalidateTaskMembership(client, taskId),
	})
}
export function removeTaskAssigneeMutationOptions() {
	return contextMutationOptions({
		mutationFn: async ({taskId, user}: AssigneeInput) => {
			await taskAssigneesDelete({path: {task: taskId, user: user.id}})
		},
		onSuccess: (_data, {taskId, user}, client) => mapTaskEverywhere(client, taskId, task => ({
			...task,
			assignees: task.assignees.filter(item => item.id !== user.id),
		})),
		onSettled: ({taskId}, client) => invalidateTaskMembership(client, taskId),
	})
}

type LabelInput = {taskId: number, label: Label & Required<Pick<Label, 'id'>>}
export function addTaskLabelMutationOptions() {
	return contextMutationOptions({
		mutationFn: async ({taskId, label}: LabelInput) =>
			(await taskLabelsCreate({path: {task: taskId}, body: {label_id: label.id}})).data,
		onSuccess: (_data, {taskId, label}, client) => mapTaskEverywhere(client, taskId, task => ({
			...task,
			labels: [...task.labels.filter(item => item.id !== label.id), label],
		})),
		onSettled: ({taskId}, client) => invalidateTaskMembership(client, taskId),
	})
}
export function removeTaskLabelMutationOptions() {
	return contextMutationOptions({
		mutationFn: async ({taskId, label}: LabelInput) => {
			await taskLabelsDelete({path: {task: taskId, label: label.id}})
		},
		onSuccess: (_data, {taskId, label}, client) => mapTaskEverywhere(client, taskId, task => ({
			...task,
			labels: task.labels.filter(item => item.id !== label.id),
		})),
		onSettled: ({taskId}, client) => invalidateTaskMembership(client, taskId),
	})
}

export type TaskPlaceInput = {
	taskId: number,
	place: Required<Pick<TaskPlaceReference, 'id' | 'title'>>,
}
export function addTaskPlaceMutationOptions() {
	return contextMutationOptions({
		mutationFn: async ({taskId, place}: TaskPlaceInput) => {
			await taskPlacesCreate({
				path: {task: taskId},
				body: {place_id: place.id},
			})
		},
		// Only id and title: a whole place would put its coordinates into the cached task.
		onSuccess: (_data, {taskId, place: {id, title}}, client) => mapTaskEverywhere(client, taskId, task => ({
			...task,
			places: sortTaskPlaces([
				...task.places.filter(item => item.id !== id),
				{
					id,
					title,
				},
			]),
		})),
		onSettled: ({taskId}, client) => invalidateTaskMembership(client, taskId),
	})
}
export function removeTaskPlaceMutationOptions() {
	return contextMutationOptions({
		mutationFn: async ({taskId, placeId}: {taskId: number, placeId: number}) => {
			await taskPlacesDelete({
				path: {
					task: taskId,
					place: placeId,
				},
			})
		},
		onSuccess: (_data, {taskId, placeId}, client) => mapTaskEverywhere(client, taskId, task => ({
			...task,
			places: task.places.filter(item => item.id !== placeId),
		})),
		onSettled: ({taskId}, client) => invalidateTaskMembership(client, taskId),
	})
}

export function createTaskRelationMutationOptions() {
	return contextMutationOptions({
		mutationFn: async ({taskId, ...body}: TaskRelationWritable & {taskId: number}) =>
			(await tasksRelationsCreate({path: {task: taskId}, body})).data,
		onSuccess: (_data, {taskId, other_task_id, relation_kind}, client) => {
			if (!other_task_id || !relation_kind) return
			setRelationsEverywhere(client, {
				add: [{
					task: taskId,
					kind: relation_kind as RelationEdge['kind'],
					other: other_task_id,
				}],
				remove: [],
			})
		},
		onSettled: async ({taskId, other_task_id}, client) => {
			await invalidateTaskMembership(client, taskId, 'active')
			if (other_task_id) await invalidateTaskMembership(client, other_task_id, 'active')
		},
	})
}
export function deleteTaskRelationMutationOptions() {
	return contextMutationOptions({
		mutationFn: async (path: TasksRelationsDeleteData['path']) => {
			await tasksRelationsDelete({path})
		},
		onSuccess: (_data, {task, relationKind, otherTask}, client) => setRelationsEverywhere(client, {
			add: [],
			remove: [{
				task,
				kind: relationKind as RelationEdge['kind'],
				other: otherTask,
			}],
		}),
		onSettled: async ({task, otherTask}, client) => {
			await invalidateTaskMembership(client, task, 'active')
			await invalidateTaskMembership(client, otherTask, 'active')
		},
	})
}

export type RelationChange = {add: RelationEdge[], remove: RelationEdge[]}

// Several relations as one step, e.g. moving a subtask to another parent.
export function changeTaskRelationsMutationOptions() {
	const taskIds = ({add, remove}: RelationChange) =>
		[...new Set([...add, ...remove].flatMap(edge => [edge.task, edge.other]))]
	return contextMutationOptions({
		mutationFn: async ({add, remove}: RelationChange, {request}) => {
			// Added first: when the server refuses one (a cycle), the task keeps its old parent.
			// One at a time, SQLite cannot take concurrent writes.
			for (const {task, kind, other} of add) {
				assertClientRequestContext(request)
				await tasksRelationsCreate({
					path: {task},
					body: {
						other_task_id: other,
						relation_kind: kind,
					},
				})
			}
			for (const {task, kind, other} of remove) {
				assertClientRequestContext(request)
				await tasksRelationsDelete({
					path: {
						task,
						relationKind: kind,
						otherTask: other,
					},
				})
			}
		},
		optimistic: {
			queryKeys: (change, client) => taskIds(change).flatMap(id => taskQueryKeys(client, id)),
			update: (change, client) => setRelationsEverywhere(client, change),
		},
		onSettled: (change, client) => Promise.all([
			invalidateTaskMembership(client, undefined, 'active'),
			...taskIds(change).map(id => client.invalidateQueries({queryKey: [...taskKeys.details, id]})),
		]),
	})
}

export function updateTaskPositionMutationOptions() {
	return contextMutationOptions({
		mutationFn: async ({taskId, ...body}: TaskPositionWritable & {taskId: number}) =>
			(await tasksPositionUpdate({path: {task: taskId}, body})).data,
		onSuccess: (data, {taskId, project_view_id}, client) => {
			for (const [key, list] of client.getQueriesData<PaginatedTaskResponse>({queryKey: taskKeys.lists})) {
				const params = taskKeys.paramsOf(key)
				if (!list || !params || taskKeys.viewOf(key) !== project_view_id) continue
				const direction = params.order_by?.[0] === 'desc' ? -1 : 1
				const items = list.items.map(task => task.id === taskId
					? {...task, position: data.position ?? task.position}
					: task)
				client.setQueryData(key, {
					...list,
					items: params.sort_by?.[0] === 'position'
						? items.sort((a, b) => direction * (a.position - b.position))
						: items,
				})
			}
			for (const [key, board] of client.getQueriesData<BoardData>({queryKey: kanbanKeys.all})) {
				if (board && kanbanKeys.viewOf(key) === project_view_id) client.setQueryData(key, {
					...board,
					buckets: board.buckets.map(bucket => ({
						...bucket,
						tasks: bucket.tasks
							.map(task => task.id === taskId
								? {...task, position: data.position ?? task.position}
								: task)
							.sort((a, b) => a.position - b.position),
					})),
				})
			}
		},
		onSettled: ({taskId}, client) => invalidateTaskMembership(client, taskId),
	})
}

// The detail's buckets array is the only source of the bucket label and nothing refetches it.
function reconcileTaskBuckets(
	client: QueryClient,
	{project, view, bucket, task}: {project: number, view: number, bucket: number, task: number},
) {
	const target = cachedViewBuckets(client, project, view)?.find(item => item.id === bucket)
	if (!target) {
		void client.invalidateQueries({queryKey: [...taskKeys.details, task], refetchType: 'active'})
		return
	}
	const {tasks: _tasks, ...entry} = target
	mapTaskEverywhere(client, task, current => current.buckets
		? {
			...current,
			buckets: current.buckets.map(item => item.project_view_id === view
				? {...entry, project_view_id: view}
				: item),
		}
		: current)
}

export function moveTaskMutationOptions() {
	return contextMutationOptions({
		mutationFn: async ({project, view, bucket, task}: {
			project: number,
			view: number,
			bucket: number,
			task: Task,
		}) => (await taskBucketUpdate({path: {project, view, bucket}, body: {task_id: task.id}})).data,
		optimistic: {
			queryKeys: ({project, view}) => [kanbanKeys.view(project, view)],
			update: ({project, view, bucket, task}, client) => client.setQueriesData<BoardData>(
				{queryKey: kanbanKeys.view(project, view)},
				current => current ? {
					...current,
					buckets: moveTaskToBucket(current.buckets, task, bucket).map(normalizeBucket),
				} : current,
			),
		},
		onSuccess: (data, {project, view, bucket, task}, client) => {
			const target = data.bucket_id ?? bucket
			if (data.task) replaceTaskEverywhere(client, data.task)
			client.setQueriesData<BoardData>(
				{queryKey: kanbanKeys.view(project, view)},
				current => current ? {
					...current,
					buckets: moveTaskToBucket(current.buckets, data.task ?? task, target).map(normalizeBucket),
				} : current,
			)
			const id = data.task?.id ?? task.id
			if (id !== undefined) reconcileTaskBuckets(client, {project, view, bucket: target, task: id})
			// Dropped on the done bucket but put elsewhere: the task repeated, which
			// may have reopened its subtasks.
			if (target !== bucket) void invalidateAfterRepeat(client)
		},
		onSettled: ({task}, client) => invalidateTaskMembership(client, task.id),
	})
}

export function useCreateTaskMutation() {
	return useMutation(createTaskMutationOptions())
}

export function useUpdateTaskMutation(optimistic = false) {
	return useMutation(updateTaskMutationOptions(optimistic))
}

export function useDeleteTaskMutation() {
	return useMutation(deleteTaskMutationOptions())
}

export function useBulkCreateTasksMutation() {
	return useMutation(bulkCreateTasksMutationOptions())
}

export function useBulkUpdateTasksMutation() {
	return useMutation(bulkUpdateTasksMutationOptions())
}

export function useDuplicateTaskMutation() {
	return useMutation(duplicateTaskMutationOptions())
}

export function useFavoriteTaskMutation() {
	return useMutation(favoriteTaskMutationOptions())
}

export function useMarkTaskReadMutation() {
	return useMutation(markTaskReadMutationOptions())
}

export function useAddTaskAssigneeMutation() {
	return useMutation(addTaskAssigneeMutationOptions())
}

export function useRemoveTaskAssigneeMutation() {
	return useMutation(removeTaskAssigneeMutationOptions())
}

export function useAddTaskLabelMutation() {
	return useMutation(addTaskLabelMutationOptions())
}

export function useRemoveTaskLabelMutation() {
	return useMutation(removeTaskLabelMutationOptions())
}

export function useAddTaskPlaceMutation() {
	return useMutation(addTaskPlaceMutationOptions())
}

export function useRemoveTaskPlaceMutation() {
	return useMutation(removeTaskPlaceMutationOptions())
}

export function useCreateTaskRelationMutation() {
	return useMutation(createTaskRelationMutationOptions())
}

export function useDeleteTaskRelationMutation() {
	return useMutation(deleteTaskRelationMutationOptions())
}

export function useChangeTaskRelationsMutation() {
	return useMutation(changeTaskRelationsMutationOptions())
}

export function useUpdateTaskPositionMutation() {
	return useMutation(updateTaskPositionMutationOptions())
}

export function useMoveTaskMutation() {
	return useMutation(moveTaskMutationOptions())
}
