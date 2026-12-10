vi.mock('@/i18n', () => ({i18n: {global: {t: (key: string) => key}}}))

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {
	checkServerReachable,
	isBrowserOffline,
	onServerReachabilityChange,
	resetServerReachability,
} from './network'

function answer(body: string, status = 200) {
	return new Response(body, {status, headers: {'Content-Type': 'application/json'}})
}

describe('whether the server can be reached', () => {
	const fetchMock = vi.fn()

	beforeEach(() => {
		window.API_URL = 'https://example.test'
		vi.useFakeTimers()
		fetchMock.mockReset()
		vi.stubGlobal('fetch', fetchMock)
	})

	afterEach(() => {
		resetServerReachability()
		vi.unstubAllGlobals()
		vi.useRealTimers()
	})

	it('takes the browser\'s word while nothing says otherwise', () => {
		expect(isBrowserOffline()).toBe(false)
	})

	it('counts as offline while the server does not answer, and asks again by itself', async () => {
		const changes: boolean[] = []
		const stop = onServerReachabilityChange(reachable => changes.push(reachable))
		fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))

		await expect(checkServerReachable()).resolves.toBe(false)

		expect(fetchMock).toHaveBeenCalledWith('https://example.test/api/v2/info', expect.objectContaining({cache: 'no-store'}))
		expect(isBrowserOffline()).toBe(true)
		expect(changes).toEqual([false])

		await vi.advanceTimersByTimeAsync(5_000)
		expect(fetchMock).toHaveBeenCalledTimes(2)
		// Less often the longer it lasts.
		await vi.advanceTimersByTimeAsync(5_000)
		expect(fetchMock).toHaveBeenCalledTimes(2)

		fetchMock.mockResolvedValue(answer('{"version":"v1"}'))
		await vi.advanceTimersByTimeAsync(5_000)

		expect(fetchMock).toHaveBeenCalledTimes(3)
		expect(isBrowserOffline()).toBe(false)
		expect(changes).toEqual([false, true])
		// And then leaves the server alone.
		await vi.advanceTimersByTimeAsync(120_000)
		expect(fetchMock).toHaveBeenCalledTimes(3)
		stop()
	})

	it.each([
		['a network\'s login page', () => new Response('<html>Sign in</html>', {status: 200, headers: {'Content-Type': 'text/html'}})],
		['a proxy without its server', () => answer('Bad Gateway', 502)],
		['json that is not the server\'s', () => answer('{"portal":true}')],
	])('does not take %s for the server', async (_, respond) => {
		fetchMock.mockImplementation(async () => respond())

		await expect(checkServerReachable()).resolves.toBe(false)

		expect(isBrowserOffline()).toBe(true)
	})

	it('asks once however many requests failed at the same time', async () => {
		fetchMock.mockResolvedValue(answer('{"version":"v1"}'))

		await Promise.all([checkServerReachable(), checkServerReachable(), checkServerReachable()])

		expect(fetchMock).toHaveBeenCalledOnce()
		expect(isBrowserOffline()).toBe(false)
	})
})
