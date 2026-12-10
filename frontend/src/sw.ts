import {getFullBaseUrl} from './helpers/getFullBaseUrl'

declare let self: ServiceWorkerGlobalScope & {
	__precacheManifest?: Parameters<typeof precacheAndRoute>[0],
}
declare const workbox: {
	core: typeof import('workbox-core'),
	routing: typeof import('workbox-routing'),
	strategies: typeof import('workbox-strategies'),
	precaching: typeof import('workbox-precaching'),
	setConfig(options: {modulePathPrefix: string}): void,
}
declare const __WORKBOX_VERSION__: string

const fullBaseUrl = getFullBaseUrl()
const workboxVersion = __WORKBOX_VERSION__

importScripts(`${fullBaseUrl}workbox-${workboxVersion}/workbox-sw.js`)
workbox.setConfig({
	modulePathPrefix: `${fullBaseUrl}workbox-${workboxVersion}`,
})

import { matchPrecache, precacheAndRoute } from 'workbox-precaching'
precacheAndRoute(self.__WB_MANIFEST)

// Cache assets
workbox.routing.registerRoute(
	// This regexp matches all files in precache-manifest
	new RegExp('.+\\.(css|json|js|svg|woff2|png|html|txt|wav)$'),
	new workbox.strategies.StaleWhileRevalidate(),
)

function escapeRegExp(value: string) {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const apiRoutePattern = new RegExp(`${escapeRegExp(fullBaseUrl)}api\\/v[12]\\/.*$`)
// Always send api requests through the network and bypass the browser's HTTP cache
workbox.routing.registerRoute(
	apiRoutePattern,
	new workbox.strategies.NetworkOnly({
		fetchOptions: {
			cache: 'no-store',
		},
	}),
)

// Every app url serves the same index.html, so all navigations share one cache entry.
// The server injects API_URL and other config into it, which the precached build copy lacks:
// that copy is only the fallback for a first offline start after an update.
const APP_SHELL_CACHE = 'app-shell'
const appShellCacheKey = `${fullBaseUrl}index.html`
workbox.routing.registerRoute(
	new workbox.routing.NavigationRoute(
		new workbox.strategies.NetworkFirst({
			cacheName: APP_SHELL_CACHE,
			networkTimeoutSeconds: 5,
			plugins: [{
				cacheKeyWillBeUsed: async () => appShellCacheKey,
				// Only the app's own page may become the shell: a file download or an error page
				// opened as a navigation would otherwise be served for every app url while offline.
				cacheWillUpdate: async ({response}) => response.status === 200
					&& (response.headers.get('content-type') ?? '').includes('text/html') ? response : null,
				handlerDidError: async () => await matchPrecache('index.html') ?? Response.error(),
			}],
		}),
		// The denylist sees only path and query.
		{denylist: [new RegExp(`^${escapeRegExp(new URL(fullBaseUrl, self.location.href).pathname)}(api|dav)\\/`)]},
	),
)

// A shell kept from the previous version points at assets the new precache no longer holds.
self.addEventListener('activate', (event) => {
	event.waitUntil(caches.delete(APP_SHELL_CACHE))
})

// This code listens for the user's confirmation to update the app.
self.addEventListener('message', (e) => {
	if (!e.data) {
		return
	}

	switch (e.data) {
		case 'skipWaiting':
			self.skipWaiting()
			break
		default:
			// NOOP
			break
	}
})

// Notification action
self.addEventListener('notificationclick', function (event) {
	const taskId = event.notification.data.taskId
	event.notification.close()

	switch (event.action) {
		case 'show-task':
			self.clients.openWindow(`${fullBaseUrl}tasks/${taskId}`)
			break
	}
})

workbox.core.clientsClaim()
// The precaching code provided by Workbox.
self.__precacheManifest = [...(self.__precacheManifest ?? [])]
workbox.precaching.precacheAndRoute(self.__precacheManifest, {})

