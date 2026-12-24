const idb = vi.hoisted(() => {
	const data = new Map<string, unknown>()
	return {
		data,
		createStore: vi.fn(() => ({})),
		get: vi.fn(async (key: string) => data.get(key)),
		set: vi.fn(async (key: string, value: unknown) => { data.set(key, value) }),
		del: vi.fn(async (key: string) => { data.delete(key) }),
	}
})
vi.mock('idb-keyval', () => idb)

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {QueryClient} from '@tanstack/vue-query'

import {
	clearPersistedQueryCache,
	persistQueryCache,
	restoreQueryCache,
} from './persistQueryCache'

const taskKey = ['tasks', 'detail', 1, []]

function savedQueryKeys(): unknown[] {
	const raw = idb.data.get('query-cache') as string | undefined
	if (!raw) return []
	return JSON.parse(raw).clientState.queries.map((query: {queryKey: unknown}) => query.queryKey)
}

async function saveFrom(client: QueryClient, owner: string | null) {
	const stop = persistQueryCache(client, () => owner)
	client.setQueryData(taskKey, {id: 1, title: 'Saved'})
	await vi.advanceTimersByTimeAsync(1000)
	stop()
}

describe('persistQueryCache', () => {
	beforeEach(() => {
		vi.useFakeTimers()
		idb.data.clear()
		vi.stubGlobal('indexedDB', {})
	})

	afterEach(() => {
		vi.useRealTimers()
		vi.unstubAllGlobals()
	})

	it('restores the cache for the owner that saved it', async () => {
		await saveFrom(new QueryClient(), 'api:1')

		const client = new QueryClient()
		await restoreQueryCache(client, 'api:1')

		expect(client.getQueryData(taskKey)).toEqual({id: 1, title: 'Saved'})
	})

	it('marks restored data stale so the next view refetches it', async () => {
		await saveFrom(new QueryClient(), 'api:1')

		const client = new QueryClient({defaultOptions: {queries: {staleTime: 60_000}}})
		await restoreQueryCache(client, 'api:1')

		expect(client.getQueryState(taskKey)?.isInvalidated).toBe(true)
	})

	it('does not restore another owner\'s cache', async () => {
		await saveFrom(new QueryClient(), 'api:1')

		const client = new QueryClient()
		await restoreQueryCache(client, 'api:2')

		expect(client.getQueryData(taskKey)).toBeUndefined()
		expect(idb.data.has('query-cache')).toBe(false)
	})

	it('drops the saved cache when nobody is logged in at start', async () => {
		await saveFrom(new QueryClient(), 'api:1')

		await restoreQueryCache(new QueryClient(), null)

		expect(idb.data.has('query-cache')).toBe(false)
	})

	it('keeps the saved cache while there is no session to save for', async () => {
		await saveFrom(new QueryClient(), 'api:1')

		await saveFrom(new QueryClient(), null)

		expect(savedQueryKeys()).toEqual([taskKey])
	})

	it('saves only task data, not other queries', async () => {
		const client = new QueryClient()
		const stop = persistQueryCache(client, () => 'api:1')
		client.setQueryData(taskKey, {id: 1})
		client.setQueryData(['api-tokens', 'list'], [{token: 'secret'}])
		client.setQueryData(['avatars', 'user', 64], 'blob:avatar')
		await vi.advanceTimersByTimeAsync(1000)
		stop()

		expect(savedQueryKeys()).toEqual([taskKey])
	})

	it('leaves out queries which ask for it', async () => {
		const client = new QueryClient()
		const stop = persistQueryCache(client, () => 'api:1')
		client.setQueryData(taskKey, {id: 1})
		await client.fetchQuery({
			queryKey: ['tasks', 'secret'],
			queryFn: () => [{id: 2}],
			meta: {persist: false},
		})
		await vi.advanceTimersByTimeAsync(1000)
		stop()

		expect(savedQueryKeys()).toEqual([taskKey])
	})

	it('reads the owner when saving, not when starting', async () => {
		let owner = 'api:1'
		const client = new QueryClient()
		const stop = persistQueryCache(client, () => owner)
		owner = 'api:2'
		client.setQueryData(taskKey, {id: 1})
		await vi.advanceTimersByTimeAsync(1000)
		stop()

		const restored = new QueryClient()
		await restoreQueryCache(restored, 'api:1')
		expect(restored.getQueryData(taskKey)).toBeUndefined()
	})

	it('clears the saved cache', async () => {
		await saveFrom(new QueryClient(), 'api:1')

		await clearPersistedQueryCache()

		expect(idb.data.has('query-cache')).toBe(false)
	})
})
