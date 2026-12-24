import type {APIRequestContext, Page} from '@playwright/test'
import {expect} from '@playwright/test'

import {workerApiRootUrl} from './apiUrl'

export const TILE_HOST = 'tiles.example.org'

/** A stored spot. The third decimal differs from the positions below, which tells what a request contains. */
export const SUPERMARKET = {
	address: 'Marienplatz 1, München',
	latitude: 48.13743,
	longitude: 11.57549,
	radius: 200,
}

/** About 90 m from SUPERMARKET. */
export const NEAR_SUPERMARKET = {
	latitude: 48.138154321,
	longitude: 11.576134567,
	accuracy: 10,
}

/** About 9 km away from it. */
export const FAR_AWAY = {
	latitude: 48.217891234,
	longitude: 11.624567891,
	accuracy: 10,
}

/** Changes what the server says about address search and the map, which are off on the test server. */
export async function configurePlaces(page: Page, places: {search?: boolean, map?: boolean}) {
	await page.route('**/api/v2/info', async route => {
		const response = await route.fetch()
		await route.fulfill({
			response,
			json: {
				...await response.json(),
				places: {
					search_enabled: places.search ?? false,
					map_tile_url: places.map ? `https://${TILE_HOST}/{z}/{x}/{y}.png` : '',
					map_attribution: '© Test map',
				},
			},
		})
	})
}

const TILE = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkmPnvPwAE4QKLOqcSBAAAAABJRU5ErkJggg==',
	'base64',
)

/** Answers for the tile server and counts what it is asked for. Nothing else outside the test may be reached. */
export async function serveFakeTiles(page: Page): Promise<string[]> {
	const tiles: string[] = []
	await page.route(url => url.hostname !== '127.0.0.1' && url.hostname !== 'localhost', async route => {
		const url = new URL(route.request().url())
		tiles.push(url.href)
		if (url.hostname !== TILE_HOST) {
			await route.abort()
			return
		}
		await route.fulfill({
			body: TILE,
			contentType: 'image/png',
		})
	})
	return tiles
}

function decode(url: string): string {
	try {
		return decodeURIComponent(url.replaceAll('+', ' '))
	} catch {
		return url
	}
}

/**
 * Records everything the page sends. Call it before the first navigation.
 * Each entry has the method, the url, the decoded url and the rest on lines of their own.
 */
export async function recordRequests(page: Page): Promise<string[]> {
	const sent: string[] = []
	// Without a route Chromium reports no bodies for requests made from a Request object, as our client does.
	await page.route('**/*', route => route.fallback())
	page.on('request', request => {
		sent.push([
			request.method(),
			request.url(),
			decode(request.url()),
			JSON.stringify(request.headers()),
			request.postData() ?? '',
		].join('\n'))
	})
	page.on('websocket', socket => socket.on('framesent', ({payload}) => {
		sent.push(['WEBSOCKET', socket.url(), decode(socket.url()), '', String(payload)].join('\n'))
	}))
	return sent
}

/** Three decimals are about 100 m, so rounding the position would not get it past this. */
export function expectPositionNotSent(sent: string[], ...positions: {latitude: number, longitude: number}[]) {
	expect(sent.length).toBeGreaterThan(0)
	for (const {latitude, longitude} of positions) {
		for (const degrees of [latitude, longitude]) {
			const start = String(degrees).slice(0, String(degrees).indexOf('.') + 4)
			expect(sent.filter(request => request.includes(start)), `A request contains ${start}`).toEqual([])
		}
	}
}

export async function allowPosition(page: Page, position: {latitude: number, longitude: number, accuracy: number}) {
	await page.context().grantPermissions(['geolocation'], {
		origin: process.env.BASE_URL || 'http://127.0.0.1:4173',
	})
	await page.context().setGeolocation(position)
}

/** Moves the device and waits until the page has heard of it, for when nothing on the page would show it. */
export async function moveTo(page: Page, position: {latitude: number, longitude: number, accuracy: number}) {
	// Chromium tells a watch only about later changes while another one is running, so this one starts first.
	const arrival = await page.evaluateHandle(latitude => {
		const arrived = new Promise<void>(resolve => {
			const id = navigator.geolocation.watchPosition(({coords}) => {
				if (coords.latitude !== latitude) return
				navigator.geolocation.clearWatch(id)
				resolve()
			})
		})
		// In an object, or evaluateHandle would wait for it.
		return {arrived}
	}, position.latitude)
	await page.context().setGeolocation(position)
	await arrival.evaluate(({arrived}) => arrived)
}

/** Counts how often the page asks for the position. */
export async function countPositionCalls(page: Page): Promise<() => Promise<number>> {
	await page.addInitScript(() => {
		const counter = window as unknown as {positionCalls: number}
		counter.positionCalls = 0
		for (const name of ['getCurrentPosition', 'watchPosition'] as const) {
			const original = Geolocation.prototype[name]
			Geolocation.prototype[name] = function (this: Geolocation, ...args: Parameters<typeof original>) {
				counter.positionCalls++
				return original.apply(this, args) as never
			}
		}
	})
	return () => page.evaluate(() => (window as unknown as {positionCalls: number}).positionCalls)
}

/** The tests' API context points to v1, which has no places. */
export function apiV2(apiContext: APIRequestContext, token: string) {
	const url = (path: string) => `${workerApiRootUrl()}/api/v2/${path}`
	const headers = {Authorization: `Bearer ${token}`}
	return {
		get: (path: string) => apiContext.get(url(path), {headers}),
		post: (path: string, data: unknown) => apiContext.post(url(path), {
			headers,
			data,
		}),
	}
}
