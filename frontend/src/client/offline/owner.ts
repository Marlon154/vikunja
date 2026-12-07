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
