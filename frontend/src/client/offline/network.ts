import {readonly, ref, watch} from 'vue'

import {i18n} from '@/i18n'
import {getApiBaseUrl} from '@/helpers/apiUrl'

const FIRST_RETRY_MS = 5_000
const LONGEST_RETRY_MS = 60_000
const ANSWER_TIMEOUT_MS = 8_000

// The browser calls itself online as soon as it has a network, which says nothing
// about the server: behind a captive portal, on a dead Wi-Fi or with the server
// down every request fails all the same. So a request that got no answer makes
// the app ask the server directly, and while that stays silent too it counts
// as offline.
const unreachable = ref(false)
export const serverUnreachable = readonly(unreachable)

/**
 * Whether there is no way to the server right now. The browser's own signal plus
 * what checkServerReachable found: TanStack's onlineManager stays offline longer,
 * until queued edits are sent.
 */
export function isBrowserOffline(): boolean {
	if (import.meta.env.VITE_IS_ONLINE) return false
	return unreachable.value || (typeof navigator !== 'undefined' && navigator.onLine === false)
}

/** Calls back whenever the server stops or starts answering; returns a function that stops it. */
export function onServerReachabilityChange(listener: (reachable: boolean) => void): () => void {
	return watch(unreachable, value => listener(!value), {flush: 'sync'})
}

// A login page or a proxy's error page answers too, so only the server's own answer counts.
async function serverAnswers(): Promise<boolean> {
	const controller = new AbortController()
	const timeout = setTimeout(() => controller.abort(), ANSWER_TIMEOUT_MS)
	try {
		const response = await fetch(`${getApiBaseUrl()}/info`, {
			cache: 'no-store',
			// As the app's own requests go, or a proxy that wants its cookie would hide the server.
			credentials: 'include',
			signal: controller.signal,
		})
		if (!response.ok) return false
		const body = await response.json() as {version?: unknown} | null
		return typeof body?.version !== 'undefined'
	} catch {
		return false
	} finally {
		clearTimeout(timeout)
	}
}

let checking: Promise<boolean> | null = null
let retry: ReturnType<typeof setTimeout> | undefined
let retryDelay = FIRST_RETRY_MS

/**
 * Asks the server whether it is there. Call it when a request got no answer.
 * While the server stays silent the app counts as offline and this asks again
 * by itself, less and less often, until the server answers.
 */
export function checkServerReachable(): Promise<boolean> {
	if (import.meta.env.VITE_IS_ONLINE) return Promise.resolve(true)
	checking ??= serverAnswers().then(reachable => {
		checking = null
		clearTimeout(retry)
		if (reachable) {
			retryDelay = FIRST_RETRY_MS
		} else {
			retry = setTimeout(() => void checkServerReachable(), retryDelay)
			retryDelay = Math.min(retryDelay * 2, LONGEST_RETRY_MS)
		}
		unreachable.value = !reachable
		return reachable
	})
	return checking
}

/** For tests: back to a server that answers, with nothing scheduled. */
export function resetServerReachability(): void {
	clearTimeout(retry)
	checking = null
	retryDelay = FIRST_RETRY_MS
	unreachable.value = false
}

export class OfflineError extends Error {
	constructor() {
		super(i18n.global.t('offline.writeUnavailable'))
		this.name = 'OfflineError'
	}
}
