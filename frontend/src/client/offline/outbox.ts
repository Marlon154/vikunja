import {computed, readonly, ref} from 'vue'
import {createStore, del, get, set, type UseStore} from 'idb-keyval'
import isEqual from 'fast-deep-equal'
import type {QueryClient} from '@tanstack/vue-query'

import {patchTasksRead, tasksCreate, type Task, type TaskWritable} from '@/client/generated'
import {ApiError} from '@/client/problem'
import {normalizeTask, taskKeys, type TaskResponse} from '@/client/queries/tasks'
import {kanbanKeys, type BoardData} from '@/client/queries/kanban'
import {getCachedProject} from '@/client/queries/projects'
import {PERMISSIONS} from '@/constants/permissions'
import {
	findCachedTask,
	insertTaskIntoBoards,
	insertTaskIntoProjectLists,
	invalidateTaskMembership,
	mapTaskEverywhere,
	removeTaskEverywhere,
	replaceTaskEverywhere,
} from '@/client/queries/taskCache'
import {taskPatchBody, taskWriteBody} from '@/client/queries/taskWrite'
import {i18n} from '@/i18n'
import {error} from '@/message'
import {isBrowserOffline, OfflineError} from './network'
import {currentOfflineOwner} from './owner'

// Edits that are safe to replay field by field: a later edit elsewhere loses only the same field.
// Moves, positions, repeats, labels and the like need the server and fail offline instead.
export const QUEUEABLE_TASK_FIELDS: readonly (keyof TaskWritable)[] = [
	'title',
	'description',
	'done',
	'due_date',
	'start_date',
	'end_date',
	'priority',
	'percent_done',
	'hex_color',
]

// The detail views ask for these; a task created offline must open from the cache.
const DETAIL_EXPANSIONS = [
	[],
	['reactions', 'is_unread', 'buckets'],
	['reactions', 'is_unread', 'buckets', 'time_entries_count'],
] as const

type QueuedCreate = {
	kind: 'create'
	id: string
	owner: string
	// Negative until the server assigns the real id.
	taskId: number
	title: string
	task: TaskWritable & {project_id: number}
}

type QueuedUpdate = {
	kind: 'update'
	id: string
	owner: string
	taskId: number
	title: string
	changes: TaskWritable
}

export type OutboxEntry = QueuedCreate | QueuedUpdate

const ENTRIES_KEY = 'entries'

let idbStore: UseStore | undefined
function store() {
	idbStore ??= createStore('vikunja-outbox', 'outbox')
	return idbStore
}

function isAvailable() {
	return typeof indexedDB !== 'undefined'
}

const entries = ref<OutboxEntry[]>([])
export const pendingChanges = computed(() => entries.value.length)
export const outboxEntries = readonly(entries)

let writes = Promise.resolve()
function save(): Promise<void> {
	if (!isAvailable()) return Promise.resolve()
	const snapshot = JSON.parse(JSON.stringify(entries.value)) as OutboxEntry[]
	// Chained so an older snapshot can never land after a newer one.
	writes = writes
		.then(() => set(ENTRIES_KEY, snapshot, store()))
		.catch(e => console.warn('Could not save the offline changes', e))
	return writes
}

export async function loadOutbox(): Promise<void> {
	if (!isAvailable()) return
	try {
		entries.value = await get<OutboxEntry[]>(ENTRIES_KEY, store()) ?? []
	} catch (e) {
		console.warn('Could not load the offline changes', e)
	}
}

export async function clearOutbox(): Promise<void> {
	entries.value = []
	if (!isAvailable()) return
	try {
		await del(ENTRIES_KEY, store())
	} catch (e) {
		console.warn('Could not clear the offline changes', e)
	}
}

function requireOwner(): string {
	const owner = currentOfflineOwner()
	if (owner === null) throw new OfflineError()
	return owner
}

// Not crypto.randomUUID: it only exists in secure contexts, and Vikunja often runs on plain http.
function entryId(): string {
	return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

function nextTempId(): number {
	const lowest = Math.min(0, ...entries.value.map(entry => entry.taskId))
	return Math.min(-Date.now(), lowest - 1)
}

function seedDetails(client: QueryClient, task: TaskResponse) {
	for (const expand of DETAIL_EXPANSIONS) {
		client.setQueryData(taskKeys.detail(task.id, [...expand]), task)
	}
}

function sameValue(a: unknown, b: unknown): boolean {
	if (isEqual(a, b)) return true
	// The same instant written differently, e.g. with and without milliseconds.
	return typeof a === 'string' && typeof b === 'string'
		&& !Number.isNaN(Date.parse(a)) && Date.parse(a) === Date.parse(b)
}

function changedFields(before: TaskWritable, after: TaskWritable): TaskWritable {
	return Object.fromEntries(Object.entries(after)
		.filter(([field, value]) => !sameValue(value, before[field as keyof TaskWritable])))
}

// A card on a board carries the bucket it sits in there, which the task's other copies don't.
function sitsInBucket(client: QueryClient, taskId: number, bucketId: number): boolean {
	return client.getQueriesData<BoardData>({queryKey: kanbanKeys.all}).some(([, board]) =>
		board?.buckets.some(bucket => bucket.id === bucketId && bucket.tasks.some(task => task.id === taskId)) ?? false)
}

/**
 * Queues a task edit made offline and returns the task as it will look once sent.
 * Throws OfflineError when the edit touches a field that can't be queued.
 */
export function queueTaskUpdate(input: Task & {id: number}, client: QueryClient): TaskResponse {
	const owner = requireOwner()
	const cached = findCachedTask(client, input.id)
	if (!cached) throw new OfflineError()

	const before = taskWriteBody(cached)
	const after = taskWriteBody({...cached, ...input})
	// Only a bucket the task is not in yet is a move. An edit made on a board card must not
	// fail because the copy it is compared with came from a list and names no bucket.
	if (!after.bucket_id || sitsInBucket(client, input.id, after.bucket_id)) after.bucket_id = before.bucket_id
	const changes = changedFields(before, after)
	const fields = Object.keys(changes) as (keyof TaskWritable)[]
	if (fields.some(field => !QUEUEABLE_TASK_FIELDS.includes(field))) throw new OfflineError()
	if (fields.length === 0) return cached

	const updated = normalizeTask({...cached, ...changes, id: input.id})
	const pending = entries.value.find(entry => entry.taskId === input.id && entry.owner === owner)
	if (pending?.kind === 'create') {
		pending.task = {...pending.task, ...changes}
		pending.title = updated.title
	} else if (pending?.kind === 'update') {
		pending.changes = {...pending.changes, ...changes}
		pending.title = updated.title
	} else {
		entries.value.push({
			kind: 'update',
			id: entryId(),
			owner,
			taskId: input.id,
			title: updated.title,
			changes,
		})
	}
	void save()
	return updated
}

/**
 * Queues tasks created offline and returns them with temporary negative ids, in input order.
 */
export function queueTaskCreates(inputs: (Task & {project_id: number})[], client: QueryClient): TaskResponse[] {
	const owner = requireOwner()
	const now = new Date().toISOString()
	const created = inputs.map(input => {
		const body = {...taskWriteBody(input), project_id: input.project_id}
		const task: TaskResponse = {
			...normalizeTask({...body, id: nextTempId(), created: now, updated: now}),
			// Normally the server's answer; creating in the project already took write access.
			max_permission: getCachedProject(input.project_id, client)?.max_permission ?? PERMISSIONS.READ_WRITE,
		}
		entries.value.push({
			kind: 'create',
			id: entryId(),
			owner,
			taskId: task.id,
			title: task.title,
			task: body,
		})
		seedDetails(client, task)
		return task
	})
	// Back to front, so the first input ends up on top like the server orders it.
	;[...created].reverse().forEach(task => insertTaskIntoProjectLists(client, task))
	void save()
	return created
}

// The real ids of tasks created offline, for whoever still holds the temporary one.
const syncedIds = new Map<number, number>()

function hasQueuedChanges(taskId: number): boolean {
	const owner = currentOfflineOwner()
	return entries.value.some(entry => entry.taskId === taskId && entry.owner === owner)
}

/**
 * For an edit made online while older changes of the same task are still queued: those go
 * first, or the server would apply them over the newer edit. Returns the id to send the edit to,
 * which differs from the given one once a task created offline exists on the server.
 */
export async function sendQueuedChangesFirst(taskId: number, client: QueryClient): Promise<number> {
	if (hasQueuedChanges(taskId)) await flushOutbox(client)
	return syncedIds.get(taskId) ?? taskId
}

type SyncedListener = (tempId: number, task: TaskResponse) => void
const syncedListeners = new Set<SyncedListener>()

export function onQueuedTaskCreated(listener: SyncedListener): () => void {
	syncedListeners.add(listener)
	return () => syncedListeners.delete(listener)
}

// Lost connection, server trouble or an expired login clear up; anything else never will.
function isRetryable(cause: unknown): boolean {
	if (!(cause instanceof ApiError)) return true
	return cause.status >= 500 || [401, 408, 429].includes(cause.status)
}

async function send(entry: OutboxEntry, client: QueryClient) {
	if (entry.kind === 'create') {
		const {data} = await tasksCreate({
			path: {project: entry.task.project_id},
			body: entry.task,
		})
		const task = normalizeTask(data)
		syncedIds.set(entry.taskId, task.id)
		mapTaskEverywhere(client, entry.taskId, () => task)
		client.removeQueries({queryKey: [...taskKeys.details, entry.taskId]})
		insertTaskIntoBoards(client, task)
		seedDetails(client, task)
		syncedListeners.forEach(listener => listener(entry.taskId, task))
		return
	}
	const {data} = await patchTasksRead({
		path: {task: entry.taskId},
		body: taskPatchBody(entry.changes),
	})
	replaceTaskEverywhere(client, normalizeTask({...data, id: entry.taskId}))
}

function dropFailed(entry: OutboxEntry, cause: unknown, client: QueryClient) {
	if (entry.kind === 'create') {
		removeTaskEverywhere(client, entry.taskId)
	} else {
		void invalidateTaskMembership(client, entry.taskId)
	}
	error({
		message: i18n.global.t('offline.syncFailed', {
			title: entry.title,
			reason: cause instanceof Error ? cause.message : String(cause),
		}),
	})
}

let flushing: Promise<void> | null = null

/**
 * Sends queued changes in the order they were made. Stops at the first change that may
 * still go through later, so nothing is sent out of order.
 */
export function flushOutbox(client: QueryClient): Promise<void> {
	flushing ??= runFlush(client).finally(() => {
		flushing = null
	})
	return flushing
}

async function runFlush(client: QueryClient) {
	let sent = false
	for (;;) {
		const owner = currentOfflineOwner()
		if (owner === null || isBrowserOffline()) break
		const entry = entries.value.find(item => item.owner === owner)
		if (!entry) break
		try {
			await send(entry, client)
		} catch (cause) {
			if (isRetryable(cause)) break
			dropFailed(entry, cause, client)
		}
		entries.value = entries.value.filter(item => item.id !== entry.id)
		sent = true
		await save()
	}
	if (sent) await invalidateTaskMembership(client)
}
