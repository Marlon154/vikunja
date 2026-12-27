import {describe, it, expect} from 'vitest'
import {isApiRequest, isCacheableAsset, runtimeRoutes} from './runtimeCache'

describe('service worker routes', () => {
	it.each(['/api/v1/user?x=.json', '/base/api/v2/tasks/file.png', '/api/v3/user.json'])('keeps %s on the network', path => {
		const url = new URL(path, 'https://example.com')
		expect(isApiRequest(url)).toBe(true)
		expect(isCacheableAsset(url, true)).toBe(false)
	})

	it('only caches same-origin asset paths', () => {
		const asset = new URL('https://example.com/app.js?v=1')
		expect(isCacheableAsset(asset, true)).toBe(true)
		expect(isCacheableAsset(asset, false)).toBe(false)
		expect(isCacheableAsset(new URL('https://example.com/user?x=.json'), true)).toBe(false)
	})

	it.each([
		'/tiles/16/35210/21493.png',
		'/tiles/16/35210/21493@2x.png',
		'/maps/styles/basic-preview/16/35210/21493.png?key=abc',
		'/tiles/16-35210-21493.png',
		'/tiles/16/35210/21493/tile.png',
		'/tile.png?z=16&x=35210&y=21493',
	])('does not keep the map tile %s', path => {
		expect(isCacheableAsset(new URL(path, 'https://example.com'), true)).toBe(false)
	})
})

describe('service worker assets', () => {
	it.each(['/images/icons/android-chrome-192x192.png', '/assets/llama-Cg7SOh2S.svg'])('keeps %s, which is no map tile', path => {
		expect(isCacheableAsset(new URL(path, 'https://example.com'), true)).toBe(true)
	})
})

describe('service worker route order', () => {
	it.each(['/api/v1/user?x=.json', '/base/api/v2/tasks/file.png'])('never caches %s', path => {
		const url = new URL(path, 'https://example.com')
		const index = runtimeRoutes.findIndex(({match}) => match({url, sameOrigin: true}))
		expect(index).toBe(0)
		expect(runtimeRoutes[index].strategy).toBe('NetworkOnly')
		expect(runtimeRoutes[index].options?.fetchOptions.cache).toBe('no-store')
	})

	it('caches same-origin assets only', () => {
		const url = new URL('https://example.com/app.js')
		expect(runtimeRoutes.find(({match}) => match({url, sameOrigin: true}))?.strategy).toBe('StaleWhileRevalidate')
		expect(runtimeRoutes.find(({match}) => match({url, sameOrigin: false}))).toBeUndefined()
	})
})
