import {computed, readonly, ref} from 'vue'
import {clear, createStore, del, entries as storedEntries, set, setMany, type UseStore} from 'idb-keyval'
import isEqual from 'fast-deep-equal'
import type {QueryClient} from '@tanstack/vue-query'

import {patchTasksRead, patchUserSettingsRead, tasksCreate, type Task, type TaskWritable} from '@/client/generated'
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
import {
	mergeSettingsEdits,
	sendSettingsMergePatch,
	settingsMergePatch,
	type UserSettingsEdits,
} from '@/client/queries/settingsPatch'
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
	'duration',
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
	// Orders the queue across tabs; see queuedAt().
	queuedAt: number
	// Negative until the server assigns the real id.
	taskId: number
	title: string
	task: TaskWritable & {project_id: number}
}

type QueuedUpdate = {
	kind: 'update'
	id: string
	owner: string
	queuedAt: number
	taskId: number
	title: string
	changes: TaskWritable
}

// Account settings: a merge patch, sent as it is. Several changes made offline become one.
type QueuedSettings = {
	kind: 'settings'
	id: string
	owner: string
	queuedAt: number
	edits: UserSettingsEdits
}

type QueuedTaskChange = QueuedCreate | QueuedUpdate
export type OutboxEntry = QueuedTaskChange | QueuedSettings

function isTaskChange(entry: OutboxEntry): entry is QueuedTaskChange {
	return entry.kind !== 'settings'
}

// accountKeys.current; importing the account queries here would make an import cycle.
const ACCOUNT_QUERY_KEY = ['account', 'current'] as const

// Every tab of the app shares this queue, so each change is a record of its own:
// one tab saving must not write over what another queued. Older versions kept
// the whole queue as a list under this key.
const LEGACY_ENTRIES_KEY = 'entries'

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

function inQueueOrder(a: OutboxEntry, b: OutboxEntry): number {
	return a.queuedAt - b.queuedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

let lastQueuedAt = 0
// The time, but never the same twice in one tab: changes are sent in this order.
function queuedAt(): number {
	lastQueuedAt = Math.max(Date.now(), lastQueuedAt + 1)
	return lastQueuedAt
}

// As the server answered: normalized, the fields it leaves out would empty those of the cached task.
type SentTask = Task & {id: number}

// Tells the other tabs that the saved queue changed, and what became of a change that was sent.
type OutboxMessage =
	| {type: 'changed'}
	| {type: 'sent', entry: OutboxEntry, task: SentTask | null}
	| {type: 'dropped', entry: OutboxEntry}

let channel: BroadcastChannel | null | undefined
function tabs(): BroadcastChannel | null {
	if (channel === undefined) {
		channel = isAvailable() && typeof BroadcastChannel !== 'undefined'
			? new BroadcastChannel('vikunja-outbox')
			: null
	}
	return channel
}

function announce(message: OutboxMessage) {
	try {
		tabs()?.postMessage(JSON.parse(JSON.stringify(message)))
	} catch (e) {
		console.warn('Could not tell the other tabs about the offline changes', e)
	}
}

// Changes whose write or removal has not reached the database yet. What the
// database says about these is older than what this tab knows.
const unsaved = new Map<string, number>()
// Changes another tab reported as dealt with. They leave the saved queue a moment later.
const settledElsewhere = new Set<string>()
let writes = Promise.resolve()

function write(id: string, run: () => Promise<void>): Promise<void> {
	if (!isAvailable()) return Promise.resolve()
	unsaved.set(id, (unsaved.get(id) ?? 0) + 1)
	// Chained so an older write can never land after a newer one.
	writes = writes
		.then(run)
		.catch(e => console.warn('Could not save the offline changes', e))
		.then(() => {
			const left = (unsaved.get(id) ?? 1) - 1
			if (left > 0) {
				unsaved.set(id, left)
			} else {
				unsaved.delete(id)
			}
			announce({type: 'changed'})
		})
	return writes
}

function save(entry: OutboxEntry): Promise<void> {
	const snapshot = JSON.parse(JSON.stringify(entry)) as OutboxEntry
	return write(entry.id, () => set(entry.id, snapshot, store()))
}

function forget(entry: OutboxEntry): Promise<void> {
	entries.value = entries.value.filter(item => item.id !== entry.id)
	return write(entry.id, () => del(entry.id, store()))
}

async function readSaved(): Promise<OutboxEntry[]> {
	const saved: OutboxEntry[] = []
	let legacy: (Omit<OutboxEntry, 'queuedAt'> & {queuedAt?: number})[] | null = null
	for (const [key, value] of await storedEntries<IDBValidKey, OutboxEntry | OutboxEntry[]>(store())) {
		if (key === LEGACY_ENTRIES_KEY) {
			legacy = Array.isArray(value) ? value : []
		} else if (!Array.isArray(value)) {
			saved.push(value)
		}
	}
	if (legacy !== null) {
		// Their place in the list was their order, and they are older than anything queued since.
		const moved = legacy
			.filter(entry => !saved.some(item => item.id === entry.id))
			.map((entry, index) => ({...entry, queuedAt: entry.queuedAt ?? index}) as OutboxEntry)
		await setMany(moved.map(entry => [entry.id, entry]), store())
		await del(LEGACY_ENTRIES_KEY, store())
		saved.push(...moved)
	}
	return saved
}

/**
 * Brings this tab's queue in line with the saved one, which other tabs add to
 * and send from. Returns whether the saved queue could be read.
 */
async function refresh(): Promise<boolean> {
	if (!isAvailable()) return true
	try {
		await writes
		const saved = await readSaved()
		// Whatever this tab changed while that was read is newer than what was read.
		const mine = entries.value.filter(entry => unsaved.has(entry.id))
		for (const id of settledElsewhere) {
			if (!saved.some(entry => entry.id === id)) settledElsewhere.delete(id)
		}
		entries.value = [
			...saved.filter(entry => !unsaved.has(entry.id) && !settledElsewhere.has(entry.id)),
			...mine,
		].sort(inQueueOrder)
		return true
	} catch (e) {
		console.warn('Could not load the offline changes', e)
		return false
	}
}

export async function loadOutbox(): Promise<void> {
	await refresh()
}

export async function clearOutbox(): Promise<void> {
	entries.value = []
	if (!isAvailable()) return
	try {
		await writes
		await clear(store())
		announce({type: 'changed'})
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
	const lowest = Math.min(0, ...entries.value.filter(isTaskChange).map(entry => entry.taskId))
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
	const pending = entries.value.filter(isTaskChange).find(entry => entry.taskId === input.id && entry.owner === owner)
	if (pending?.kind === 'create') {
		pending.task = {...pending.task, ...changes}
		pending.title = updated.title
		void save(pending)
	} else if (pending?.kind === 'update') {
		pending.changes = {...pending.changes, ...changes}
		pending.title = updated.title
		void save(pending)
	} else {
		const entry: OutboxEntry = {
			kind: 'update',
			id: entryId(),
			owner,
			queuedAt: queuedAt(),
			taskId: input.id,
			title: updated.title,
			changes,
		}
		entries.value.push(entry)
		void save(entry)
	}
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
		const entry: OutboxEntry = {
			kind: 'create',
			id: entryId(),
			owner,
			queuedAt: queuedAt(),
			taskId: task.id,
			title: task.title,
			task: body,
		}
		entries.value.push(entry)
		void save(entry)
		seedDetails(client, task)
		return task
	})
	// Back to front, so the first input ends up on top like the server orders it.
	;[...created].reverse().forEach(task => insertTaskIntoProjectLists(client, task))
	return created
}

/**
 * Queues a change of the account's settings made offline and returns the patch it will send.
 * A change already queued takes it in: per key, the later one wins.
 */
export function queueSettingsUpdate(edits: UserSettingsEdits): UserSettingsEdits {
	const owner = requireOwner()
	const patch = settingsMergePatch(edits)
	if (Object.keys(patch).length === 0) return patch
	const pending = entries.value.find((entry): entry is QueuedSettings => entry.kind === 'settings' && entry.owner === owner)
	if (pending) {
		pending.edits = settingsMergePatch(mergeSettingsEdits(pending.edits, patch))
		void save(pending)
	} else {
		const entry: OutboxEntry = {
			kind: 'settings',
			id: entryId(),
			owner,
			queuedAt: queuedAt(),
			edits: patch,
		}
		entries.value.push(entry)
		void save(entry)
	}
	return patch
}

/**
 * For a settings change made online while older ones are still queued: those go first,
 * or sent later they would undo the newer change.
 */
export async function sendQueuedSettingsFirst(client: QueryClient): Promise<void> {
	const owner = currentOfflineOwner()
	if (entries.value.some(entry => entry.kind === 'settings' && entry.owner === owner)) await flushOutbox(client)
}

// The real ids of tasks created offline, for whoever still holds the temporary one.
const syncedIds = new Map<number, number>()

function hasQueuedChanges(taskId: number): boolean {
	const owner = currentOfflineOwner()
	return entries.value.some(entry => isTaskChange(entry) && entry.taskId === taskId && entry.owner === owner)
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

// What a change that reached the server means for this tab's copy of the task.
function applySent(entry: OutboxEntry, sent: SentTask | null, client: QueryClient) {
	if (entry.kind === 'settings' || sent === null) {
		// The settings already show the change; what the server made of it comes with the account.
		void client.invalidateQueries({queryKey: ACCOUNT_QUERY_KEY})
		return
	}
	if (entry.kind === 'create') {
		const task = normalizeTask(sent)
		syncedIds.set(entry.taskId, task.id)
		mapTaskEverywhere(client, entry.taskId, () => task)
		client.removeQueries({queryKey: [...taskKeys.details, entry.taskId]})
		insertTaskIntoBoards(client, task)
		seedDetails(client, task)
		syncedListeners.forEach(listener => listener(entry.taskId, task))
		return
	}
	replaceTaskEverywhere(client, sent)
}

async function send(entry: OutboxEntry): Promise<SentTask | null> {
	if (entry.kind === 'settings') {
		await sendSettingsMergePatch(entry.edits, patchUserSettingsRead)
		return null
	}
	if (entry.kind === 'create') {
		const {data} = await tasksCreate({
			path: {project: entry.task.project_id},
			body: entry.task,
		})
		return normalizeTask(data)
	}
	const {data} = await patchTasksRead({
		path: {task: entry.taskId},
		body: taskPatchBody(entry.changes),
	})
	return {
		...data,
		id: entry.taskId,
	}
}

// What a change the server refused for good means for this tab's copy of the task.
function applyDropped(entry: OutboxEntry, client: QueryClient) {
	if (entry.kind === 'settings') {
		void client.invalidateQueries({queryKey: ACCOUNT_QUERY_KEY})
	} else if (entry.kind === 'create') {
		removeTaskEverywhere(client, entry.taskId)
	} else {
		void invalidateTaskMembership(client, entry.taskId)
	}
}

function dropFailed(entry: OutboxEntry, cause: unknown, client: QueryClient) {
	applyDropped(entry, client)
	error({
		message: i18n.global.t('offline.syncFailed', {
			title: isTaskChange(entry) ? entry.title : i18n.global.t('user.settings.title'),
			reason: cause instanceof Error ? cause.message : String(cause),
		}),
	})
}

/**
 * Follows what other tabs do with the queue: the changes they add show up as
 * pending here, and those they send or drop leave this tab's data the way they
 * left their own. Returns a function that stops it.
 */
export function followOtherTabs(client: QueryClient): () => void {
	const other = tabs()
	if (!other) return () => {}
	const onMessage = (event: MessageEvent<OutboxMessage>) => {
		const message = event.data
		if (message.type !== 'changed') {
			settledElsewhere.add(message.entry.id)
			entries.value = entries.value.filter(entry => entry.id !== message.entry.id)
		}
		if (message.type !== 'changed' && message.entry.owner === currentOfflineOwner()) {
			if (message.type === 'sent') {
				applySent(message.entry, message.task, client)
			} else {
				applyDropped(message.entry, client)
			}
			if (isTaskChange(message.entry)) void invalidateTaskMembership(client)
		}
		void refresh()
	}
	other.addEventListener('message', onMessage)
	return () => other.removeEventListener('message', onMessage)
}

// One tab sends at a time, or two would send the same change. Browsers without
// locks (and pages served over plain http) still check each change against the
// saved queue right before sending it.
function withSendLock<T>(run: () => Promise<T>): Promise<T> {
	const locks = typeof navigator === 'undefined' ? undefined : navigator.locks
	return locks ? locks.request('vikunja-outbox-send', run) : run()
}

let flushing: Promise<void> | null = null

/**
 * Sends queued changes in the order they were made. Stops at the first change that may
 * still go through later, so nothing is sent out of order.
 */
export function flushOutbox(client: QueryClient): Promise<void> {
	flushing ??= withSendLock(() => runFlush(client)).finally(() => {
		flushing = null
	})
	return flushing
}

async function runFlush(client: QueryClient) {
	let sentTasks = false
	for (;;) {
		const owner = currentOfflineOwner()
		if (owner === null || isBrowserOffline()) break
		// Another tab may have sent what this one still lists, or queued something older.
		if (!await refresh()) break
		const entry = entries.value.find(item => item.owner === owner)
		if (!entry) break
		try {
			const task = await send(entry)
			applySent(entry, task, client)
			announce({type: 'sent', entry, task})
		} catch (cause) {
			if (isRetryable(cause)) break
			dropFailed(entry, cause, client)
			announce({type: 'dropped', entry})
		}
		if (isTaskChange(entry)) sentTasks = true
		await forget(entry)
	}
	if (sentTasks) await invalidateTaskMembership(client)
}
