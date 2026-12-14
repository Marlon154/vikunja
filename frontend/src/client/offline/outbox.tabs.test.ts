const sdk = vi.hoisted(() => ({
	patchTasksRead: vi.fn(),
	tasksBulkCreate: vi.fn(),
	tasksCreate: vi.fn(),
}))
vi.mock('@/client/generated', () => sdk)
vi.mock('@/message', () => ({error: vi.fn(), success: vi.fn()}))
vi.mock('@/i18n', () => ({i18n: {global: {t: (key: string) => key}}}))
vi.mock('./owner', () => ({currentOfflineOwner: () => 'api:1'}))

// One database for every "tab", as in a browser.
const saved = vi.hoisted(() => new Map<unknown, unknown>())
vi.mock('idb-keyval', () => ({
	createStore: () => ({}),
	set: async (key: unknown, value: unknown) => void saved.set(key, structuredClone(value)),
	setMany: async (pairs: [unknown, unknown][]) => pairs.forEach(([key, value]) => saved.set(key, structuredClone(value))),
	del: async (key: unknown) => void saved.delete(key),
	clear: async () => saved.clear(),
	entries: async () => [...saved.entries()].map(([key, value]) => [key, structuredClone(value)]),
}))

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {QueryClient} from '@tanstack/vue-query'

import {taskKeys, type PaginatedTaskResponse, type TaskResponse} from '@/client/queries/tasks'

// Delivers to every other channel of the same name, like the real one does between tabs.
class Channel {
	static open = new Set<Channel>()
	listeners = new Set<(event: {data: unknown}) => void>()
	constructor(public name: string) {
		Channel.open.add(this)
	}
	postMessage(data: unknown) {
		for (const other of Channel.open) {
			if (other !== this && other.name === this.name) {
				other.listeners.forEach(listener => queueMicrotask(() => listener({data: structuredClone(data)})))
			}
		}
	}
	addEventListener(_: string, listener: (event: {data: unknown}) => void) {
		this.listeners.add(listener)
	}
	removeEventListener(_: string, listener: (event: {data: unknown}) => void) {
		this.listeners.delete(listener)
	}
}

const listKey = taskKeys.list({project: 1, view: 2})

// A tab is its own copy of the module and its own query cache.
async function openTab() {
	vi.resetModules()
	const outbox = await import('./outbox')
	const client = new QueryClient()
	client.setQueryData<PaginatedTaskResponse>(listKey, {items: [], page: 1, per_page: 50, total: 0, total_pages: 1})
	await outbox.loadOutbox()
	return {...outbox, client, titles: () => outbox.outboxEntries.value.map(entry => 'title' in entry ? entry.title : entry.kind)}
}

function create(tab: Awaited<ReturnType<typeof openTab>>, title: string) {
	return tab.queueTaskCreates([{title, project_id: 1}], tab.client)[0]
}

function isSaved(...titles: string[]) {
	return vi.waitFor(() => expect([...saved.values()].map(entry => (entry as {title: string}).title).sort())
		.toEqual([...titles].sort()))
}

describe('the offline queue across tabs', () => {
	beforeEach(() => {
		saved.clear()
		Channel.open.clear()
		vi.stubGlobal('indexedDB', {})
		vi.stubGlobal('BroadcastChannel', Channel)
		let nextId = 100
		sdk.tasksCreate.mockReset().mockImplementation(async ({body}: {body: {title: string}}) => ({
			data: {id: nextId++, project_id: 1, title: body.title},
		}))
	})

	afterEach(() => {
		vi.unstubAllGlobals()
		vi.restoreAllMocks()
	})

	it('keeps what another tab queued when this one queues too', async () => {
		const first = await openTab()
		const second = await openTab()

		create(first, 'From the first tab')
		await isSaved('From the first tab')
		// The second tab was opened before that and never heard of it.
		create(second, 'From the second tab')
		await isSaved('From the first tab', 'From the second tab')

		const third = await openTab()
		expect(third.titles()).toEqual(['From the first tab', 'From the second tab'])
	})

	it('does not send a change another tab already sent', async () => {
		const first = await openTab()
		create(first, 'Buy milk')
		await isSaved('Buy milk')
		const second = await openTab()
		expect(second.titles()).toEqual(['Buy milk'])

		await first.flushOutbox(first.client)
		await second.flushOutbox(second.client)

		expect(sdk.tasksCreate).toHaveBeenCalledOnce()
		expect(second.titles()).toEqual([])
		expect(saved.size).toBe(0)
	})

	it('lets one tab send at a time where the browser has locks', async () => {
		let held = Promise.resolve() as Promise<unknown>
		vi.spyOn(navigator, 'locks', 'get').mockReturnValue({
			request: (_: string, run: () => Promise<unknown>) => held = held.then(run),
		} as unknown as LockManager)
		const first = await openTab()
		create(first, 'Buy milk')
		await isSaved('Buy milk')
		const second = await openTab()

		await Promise.all([first.flushOutbox(first.client), second.flushOutbox(second.client)])

		expect(sdk.tasksCreate).toHaveBeenCalledOnce()
	})

	it('shows what another tab queued as pending, and its task under the real id once sent', async () => {
		const first = await openTab()
		const second = await openTab()
		second.followOtherTabs(second.client)

		const temporary = create(first, 'Buy milk')
		await vi.waitFor(() => expect(second.titles()).toEqual(['Buy milk']))

		// The second tab holds the temporary task too, e.g. restored from the saved cache.
		second.client.setQueryData<PaginatedTaskResponse>(listKey, old => ({...old!, items: [temporary as TaskResponse]}))
		await first.flushOutbox(first.client)

		await vi.waitFor(() => expect(second.titles()).toEqual([]))
		expect(second.client.getQueryData<PaginatedTaskResponse>(listKey)?.items.map(task => task.id)).toEqual([100])
		await second.flushOutbox(second.client)
		expect(sdk.tasksCreate).toHaveBeenCalledOnce()
	})

	it('takes over a queue an older version saved as one list', async () => {
		saved.set('entries', [
			{kind: 'create', id: 'b', owner: 'api:1', taskId: -2, title: 'Older', task: {title: 'Older', project_id: 1}},
			{kind: 'create', id: 'a', owner: 'api:1', taskId: -3, title: 'Newer', task: {title: 'Newer', project_id: 1}},
		])

		const tab = await openTab()

		expect(tab.titles()).toEqual(['Older', 'Newer'])
		expect(saved.has('entries')).toBe(false)
		expect([...saved.keys()].sort()).toEqual(['a', 'b'])

		// Anything queued from now on comes after them.
		create(tab, 'Newest')
		await tab.flushOutbox(tab.client)
		expect(sdk.tasksCreate.mock.calls.map(([options]) => options.body.title)).toEqual(['Older', 'Newer', 'Newest'])
	})
})
