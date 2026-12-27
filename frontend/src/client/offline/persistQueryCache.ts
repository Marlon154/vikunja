import {createStore, del, get, set, type UseStore} from 'idb-keyval'
import {
	persistQueryClientRestore,
	persistQueryClientSave,
	type PersistedClient,
	type Persister,
} from '@tanstack/query-persist-client-core'
import type {Query, QueryClient} from '@tanstack/vue-query'

import {VERSION} from '@/version.json'
import {setRestoredCacheOwner} from './owner'

// Only what reading tasks offline needs; blobs (avatars, attachments) and settings screens stay out.
export const PERSISTED_QUERY_ROOTS: readonly string[] = [
	'account',
	'projects',
	'tasks',
	'kanban',
	'buckets',
	'labels',
	'places',
	'saved-filters',
	'comments',
]

export const PERSISTED_QUERY_MAX_AGE = 7 * 24 * 60 * 60 * 1000
// Bump when cached data changes shape in a way older entries would break.
const CACHE_FORMAT = 2
const CACHE_KEY = 'query-cache'
const SAVE_DELAY = 1000

let idbStore: UseStore | undefined
function store() {
	idbStore ??= createStore('vikunja-query-cache', 'query-cache')
	return idbStore
}

// JSON instead of structured clone: a reactive proxy in query data would make the whole save throw.
const persister: Persister = {
	persistClient: client => set(CACHE_KEY, JSON.stringify(client), store()),
	restoreClient: async () => {
		const raw = await get<string>(CACHE_KEY, store())
		return raw ? JSON.parse(raw) as PersistedClient : undefined
	},
	removeClient: () => del(CACHE_KEY, store()),
}

function isAvailable() {
	return typeof indexedDB !== 'undefined'
}

export function shouldPersistQuery(query: Pick<Query, 'queryKey' | 'state' | 'meta'>): boolean {
	return query.state.status === 'success'
		&& query.meta?.persist !== false
		&& typeof query.queryKey[0] === 'string'
		&& PERSISTED_QUERY_ROOTS.includes(query.queryKey[0])
}

function buster(owner: string) {
	return `${CACHE_FORMAT}:${VERSION}:${owner}`
}

// The owner names user and server: a cache saved for one account must never restore for another.
export async function restoreQueryCache(client: QueryClient, owner: string | null): Promise<void> {
	if (!isAvailable()) return
	// Unused entries would otherwise leave memory, and so the saved cache, after the default five minutes.
	for (const root of PERSISTED_QUERY_ROOTS) {
		client.setQueryDefaults([root], {gcTime: PERSISTED_QUERY_MAX_AGE})
	}
	setRestoredCacheOwner(null)
	try {
		if (owner === null) {
			await persister.removeClient()
			return
		}
		// Before the data arrives: a session set meanwhile must already know whose it is.
		setRestoredCacheOwner(owner)
		await persistQueryClientRestore({
			queryClient: client,
			persister,
			maxAge: PERSISTED_QUERY_MAX_AGE,
			buster: buster(owner),
		})
		// Restored data stands in until fresh data arrives; a reload must still refetch what it shows.
		await client.invalidateQueries({refetchType: 'none'})
	} catch (e) {
		console.warn('Could not restore the saved query cache', e)
	}
}

// Read at save time, not at start: the session can change while the app runs.
export function persistQueryCache(client: QueryClient, owner: () => string | null): () => void {
	if (!isAvailable()) return () => {}

	let timer: ReturnType<typeof setTimeout> | undefined
	const save = () => {
		clearTimeout(timer)
		timer = undefined
		const current = owner()
		// No session yet at start, or a link share: keep what is saved until a user session owns the cache.
		if (current === null) return
		persistQueryClientSave({
			queryClient: client,
			persister,
			buster: buster(current),
			dehydrateOptions: {
				shouldDehydrateQuery: shouldPersistQuery,
				shouldDehydrateMutation: () => false,
			},
		}).catch(e => console.warn('Could not save the query cache', e))
	}
	const schedule = () => {
		timer ??= setTimeout(save, SAVE_DELAY)
	}
	// Mobile browsers kill a backgrounded app without warning.
	const flushWhenHidden = () => {
		if (document.visibilityState === 'hidden' && timer !== undefined) save()
	}

	const unsubscribe = client.getQueryCache().subscribe(event => {
		if (event.type === 'added' || event.type === 'removed' || event.type === 'updated') schedule()
	})
	document.addEventListener('visibilitychange', flushWhenHidden)

	return () => {
		unsubscribe()
		clearTimeout(timer)
		document.removeEventListener('visibilitychange', flushWhenHidden)
	}
}

export async function clearPersistedQueryCache(): Promise<void> {
	if (!isAvailable()) return
	try {
		await persister.removeClient()
	} catch (e) {
		console.warn('Could not clear the saved query cache', e)
	}
}
