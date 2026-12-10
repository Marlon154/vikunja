import {onlineManager, type QueryClient} from '@tanstack/vue-query'

import {flushOutbox} from './outbox'
import {checkServerReachable, isBrowserOffline, onServerReachabilityChange, serverUnreachable} from './network'

/**
 * Drives TanStack's online state from the browser instead of its default, which assumes online
 * at start. Reconnecting sends queued changes before queries may refetch: a refetch first would
 * briefly show the server's older state. The session is rechecked after that, because checkAuth
 * reads the user through a query and would wait for the queries to resume; the client already
 * renews an expired token on its own.
 *
 * A server that stopped answering counts like a lost connection; see network.ts.
 */
export function startOfflineSync(client: QueryClient, renewSession: () => Promise<unknown>): void {
	onlineManager.setEventListener(setOnline => {
		let reconnecting = 0
		const offline = () => {
			reconnecting++
			setOnline(false)
		}
		const online = async () => {
			// The browser only vouches for its network. Once the server was lost, only its answer brings it back.
			if (serverUnreachable.value) {
				void checkServerReachable()
				return
			}
			const attempt = ++reconnecting
			try {
				await flushOutbox(client)
			} catch (e) {
				console.warn('Could not send the offline changes after reconnecting', e)
			}
			// Dropped again meanwhile: that event owns the state now.
			if (attempt !== reconnecting || isBrowserOffline()) return
			setOnline(true)
			try {
				await renewSession()
			} catch (e) {
				console.warn('Could not recheck the session after reconnecting', e)
			}
		}
		const retryWhenVisible = () => {
			if (document.visibilityState !== 'visible') return
			if (serverUnreachable.value) void checkServerReachable()
			if (onlineManager.isOnline()) void flushOutbox(client)
		}
		const stopFollowingServer = onServerReachabilityChange(reachable => {
			if (!reachable) {
				offline()
			} else if (!isBrowserOffline()) {
				void online()
			}
		})

		setOnline(!isBrowserOffline())
		window.addEventListener('offline', offline)
		window.addEventListener('online', online)
		document.addEventListener('visibilitychange', retryWhenVisible)
		return () => {
			stopFollowingServer()
			window.removeEventListener('offline', offline)
			window.removeEventListener('online', online)
			document.removeEventListener('visibilitychange', retryWhenVisible)
		}
	})
}
