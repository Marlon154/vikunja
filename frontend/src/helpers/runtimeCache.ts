import {getFullBaseUrl} from './getFullBaseUrl'

export function isApiRequest(url: URL) {
	return /\/api\//i.test(url.pathname)
}

// Map tiles from the same server: the cache would keep which areas someone looked at.
// The admin decides what their address looks like, but it always holds the zoom, the column and the row.
function isMapTile(url: URL) {
	return `${url.pathname}${url.search}`.split(/[^a-z\d]+/i).filter(part => /^\d+$/.test(part)).length >= 3
}

export function isCacheableAsset(url: URL, sameOrigin: boolean) {
	return sameOrigin && !isApiRequest(url) && !isMapTile(url) && /\.(css|json|js|svg|woff2|png|html|txt|wav)$/i.test(url.pathname)
}

interface RuntimeRoute {
	match: (options: {url: URL, sameOrigin: boolean}) => boolean,
	strategy: 'NetworkOnly' | 'StaleWhileRevalidate',
	options?: {fetchOptions: RequestInit},
}

// Order matters: the first matching route wins.
export const runtimeRoutes: readonly RuntimeRoute[] = [
	{
		match: ({url}) => isApiRequest(url),
		strategy: 'NetworkOnly',
		options: {fetchOptions: {cache: 'no-store'}},
	},
	{
		match: ({url, sameOrigin}) => isCacheableAsset(url, sameOrigin),
		strategy: 'StaleWhileRevalidate',
	},
]

export async function clearRuntimeCache() {
	try {
		const scope = new URL(getFullBaseUrl(), window.location.href).href
		await caches.delete(`workbox-runtime-${scope}`)
	} catch {
		// CacheStorage can be unavailable in private browsing.
	}
}
