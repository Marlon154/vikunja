import {getApiBaseUrl} from '@/helpers/apiUrl'
import {getToken, getTokenIdentity} from '@/helpers/auth'
import {AUTH_TYPES} from '@/constants/auth'

// Names user and server. Offline data never crosses accounts; link shares keep none.
export function offlineOwner(identity: {id?: number, type?: number} | null | undefined): string | null {
	return identity?.type === AUTH_TYPES.USER && identity.id !== undefined
		? `${getApiBaseUrl()}:${identity.id}`
		: null
}

export function currentOfflineOwner(): string | null {
	return offlineOwner(getTokenIdentity(getToken()))
}

let restoredOwner: string | null = null

/** Remembers whose saved cache was put into memory at start. */
export function setRestoredCacheOwner(owner: string | null): void {
	restoredOwner = owner
}

/** Whether the cache restored at start belongs to this identity; nobody else may get to see it. */
export function ownsRestoredCache(identity: {id?: number, type?: number} | null | undefined): boolean {
	const owner = offlineOwner(identity)
	return owner !== null && owner === restoredOwner
}
