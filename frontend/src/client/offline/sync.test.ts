const outbox = vi.hoisted(() => ({flushOutbox: vi.fn()}))
vi.mock('./outbox', () => outbox)

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {onlineManager, QueryClient} from '@tanstack/vue-query'

import {checkServerReachable, resetServerReachability} from './network'
import {startOfflineSync} from './sync'

function setBrowserOnline(online: boolean) {
	vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online)
	window.dispatchEvent(new Event(online ? 'online' : 'offline'))
}

describe('startOfflineSync', () => {
	beforeEach(() => {
		outbox.flushOutbox.mockReset()
	})

	afterEach(() => {
		resetServerReachability()
		vi.unstubAllGlobals()
		vi.restoreAllMocks()
	})

	it('starts offline when the browser is offline', () => {
		vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)

		startOfflineSync(new QueryClient(), vi.fn())

		expect(onlineManager.isOnline()).toBe(false)
	})

	it('sends queued changes before queries resume, then rechecks the session', async () => {
		const order: string[] = []
		let finishFlush = () => {}
		outbox.flushOutbox.mockImplementation(() => new Promise<void>(resolve => {
			order.push(`flush while ${onlineManager.isOnline() ? 'online' : 'offline'}`)
			finishFlush = resolve
		}))
		const renewSession = vi.fn(async () => {
			order.push(`renew while ${onlineManager.isOnline() ? 'online' : 'offline'}`)
		})
		vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
		startOfflineSync(new QueryClient(), renewSession)

		setBrowserOnline(true)
		await vi.waitFor(() => expect(outbox.flushOutbox).toHaveBeenCalled())
		expect(onlineManager.isOnline()).toBe(false)

		finishFlush()
		await vi.waitFor(() => expect(renewSession).toHaveBeenCalled())

		expect(order).toEqual(['flush while offline', 'renew while online'])
		expect(onlineManager.isOnline()).toBe(true)
	})

	it('stays offline when the connection drops again during the flush', async () => {
		let finishFlush = () => {}
		outbox.flushOutbox.mockImplementation(() => new Promise<void>(resolve => {
			finishFlush = resolve
		}))
		const renewSession = vi.fn()
		vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
		startOfflineSync(new QueryClient(), renewSession)

		setBrowserOnline(true)
		await vi.waitFor(() => expect(outbox.flushOutbox).toHaveBeenCalled())
		setBrowserOnline(false)
		finishFlush()
		await new Promise(resolve => setTimeout(resolve, 0))

		expect(onlineManager.isOnline()).toBe(false)
		expect(renewSession).not.toHaveBeenCalled()
	})

	// The browser reports its network, not the server: a captive portal or a server that is down.
	it('treats a server that stopped answering like a lost connection, and reconnects when it answers', async () => {
		window.API_URL = 'https://example.test'
		outbox.flushOutbox.mockResolvedValue(undefined)
		const renewSession = vi.fn()
		const fetchMock = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
		vi.stubGlobal('fetch', fetchMock)
		startOfflineSync(new QueryClient(), renewSession)
		expect(onlineManager.isOnline()).toBe(true)

		await checkServerReachable()
		expect(onlineManager.isOnline()).toBe(false)

		// The network coming back is no answer from the server: it is asked, nothing is sent yet.
		window.dispatchEvent(new Event('online'))
		await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
		await new Promise(resolve => setTimeout(resolve, 0))
		expect(outbox.flushOutbox).not.toHaveBeenCalled()
		expect(onlineManager.isOnline()).toBe(false)

		fetchMock.mockResolvedValue(new Response('{"version":"v1"}', {status: 200}))
		await checkServerReachable()

		await vi.waitFor(() => expect(renewSession).toHaveBeenCalled())
		expect(outbox.flushOutbox).toHaveBeenCalledOnce()
		expect(onlineManager.isOnline()).toBe(true)
	})
})
