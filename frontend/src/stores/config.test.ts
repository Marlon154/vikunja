const sdk = vi.hoisted(() => ({info: vi.fn()}))
vi.mock('@/client/generated', () => sdk)
const network = vi.hoisted(() => ({checkServerReachable: vi.fn(async () => true)}))
vi.mock('@/client/offline/network', async importOriginal => ({
	...await importOriginal<typeof import('@/client/offline/network')>(),
	checkServerReachable: network.checkServerReachable,
}))

import {describe, it, expect, beforeEach, vi} from 'vitest'
import {setActivePinia, createPinia} from 'pinia'
import {computed} from 'vue'

import {useConfigStore} from './config'
import {InvalidApiUrlProvidedError} from '@/helpers/apiUrl'
import {ApiError} from '@/client/problem'
import {removeToken, saveToken} from '@/helpers/auth'

describe('config store', () => {
	beforeEach(() => {
		setActivePinia(createPinia())
		// An earlier test's answer would stand in for a server that does not answer.
		localStorage.clear()
		network.checkServerReachable.mockClear()
	})

	describe('isProFeatureEnabled', () => {
		it('returns true when the feature is in the enabled_pro_features list', () => {
			const store = useConfigStore()
			store.enabled_pro_features = ['admin_panel']
			expect(store.isProFeatureEnabled('admin_panel')).toBe(true)
		})

		it('returns false for features not present in the list', () => {
			const store = useConfigStore()
			store.enabled_pro_features = ['admin_panel']
			expect(store.isProFeatureEnabled('time_tracking')).toBe(false)
		})

		it('returns false when the list is empty (free mode)', () => {
			const store = useConfigStore()
			store.enabled_pro_features = []
			expect(store.isProFeatureEnabled('admin_panel')).toBe(false)
		})

		it('reacts to store updates when wrapped in computed', () => {
			const store = useConfigStore()
			store.enabled_pro_features = []
			const enabled = computed(() => store.isProFeatureEnabled('admin_panel'))
			expect(enabled.value).toBe(false)
			store.enabled_pro_features = ['admin_panel']
			expect(enabled.value).toBe(true)
		})
	})

	describe('public configuration transport', () => {
		beforeEach(() => {
			window.API_URL = 'https://example.test'
		})

		it('keeps wire fields', async () => {
			sdk.info.mockResolvedValue({
				data: {
					version: 'v2',
					enabled_pro_features: ['admin_panel'],
				},
			})
			const store = useConfigStore()

			await store.update()

			expect(sdk.info).toHaveBeenCalledWith(expect.objectContaining({baseUrl: 'https://example.test/api/v2'}))
			expect(store.version).toBe('v2')
			expect(store.enabled_pro_features).toEqual(['admin_panel'])
		})

		it('normalizes null collections to empty arrays', async () => {
			sdk.info.mockResolvedValue({
				data: {
					version: 'v2',
					enabled_pro_features: null,
					available_migrators: null,
					enabled_background_providers: null,
					auth: {
						openid_connect: {
							enabled: true,
							providers: null,
						},
					},
				},
			})
			const store = useConfigStore()

			await store.update()

			expect(store.version).toBe('v2')
			expect(store.enabled_pro_features).toEqual([])
			expect(store.available_migrators).toEqual([])
			expect(store.enabled_background_providers).toEqual([])
			expect(store.auth.openid_connect.enabled).toBe(true)
			expect(store.auth.openid_connect.providers).toEqual([])
		})

		it('fills missing provider fields with defaults', async () => {
			sdk.info.mockResolvedValue({
				data: {
					version: 'v2',
					auth: {
						openid_connect: {
							enabled: true,
							providers: [{key: 'x'}],
						},
					},
				},
			})
			const store = useConfigStore()

			await store.update()

			expect(store.auth.openid_connect.providers).toEqual([
				{
					key: 'x',
					name: '',
					auth_url: '',
					client_id: '',
					logout_url: '',
					scope: 'openid email profile',
				},
			])
		})

		it('rejects when the response carries no version', async () => {
			sdk.info.mockResolvedValue({data: {}})
			const store = useConfigStore()

			await expect(store.update()).rejects.toBeInstanceOf(InvalidApiUrlProvidedError)
		})

		it('normalizes a non-Error rejection into InvalidApiUrlProvidedError', async () => {
			sdk.info.mockRejectedValue({
				code: 4001,
				message: 'not found',
			})
			const store = useConfigStore()

			await expect(store.update()).rejects.toBeInstanceOf(InvalidApiUrlProvidedError)
		})

		it('passes an Error rejection through unwrapped', async () => {
			const failure = new TypeError('Failed to fetch')
			sdk.info.mockRejectedValue(failure)
			const store = useConfigStore()

			await expect(store.update()).rejects.toBe(failure)
		})

		describe('offline start', () => {
			beforeEach(() => {
				localStorage.clear()
				vi.restoreAllMocks()
			})

			async function cacheAnswerFrom(apiUrl: string) {
				window.API_URL = apiUrl
				sdk.info.mockResolvedValueOnce({data: {version: 'v-cached', motd: 'cached'}})
				await useConfigStore().update()
				setActivePinia(createPinia())
			}

			it('uses the last answer from the same server while offline', async () => {
				await cacheAnswerFrom('https://example.test')
				vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
				sdk.info.mockRejectedValueOnce(new TypeError('Failed to fetch'))
				const store = useConfigStore()

				await expect(store.update()).resolves.toBe(true)

				expect(store.version).toBe('v-cached')
				expect(store.motd).toBe('cached')
			})

			it('ignores an answer cached from another server', async () => {
				await cacheAnswerFrom('https://other.test')
				window.API_URL = 'https://example.test'
				vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
				const failure = new TypeError('Failed to fetch')
				sdk.info.mockRejectedValueOnce(failure)

				await expect(useConfigStore().update()).rejects.toBe(failure)
			})

			// The browser reports its network, not the server: behind a captive portal or with
			// the server down it still calls itself online.
			it('uses the last answer when the browser is online but nothing answers', async () => {
				await cacheAnswerFrom('https://example.test')
				sdk.info.mockRejectedValueOnce(new TypeError('Failed to fetch'))
				const store = useConfigStore()

				await expect(store.update()).resolves.toBe(true)

				expect(store.version).toBe('v-cached')
				// Whether the server is really gone is then asked of the server.
				expect(network.checkServerReachable).toHaveBeenCalledOnce()
			})

			it('uses the last answer when something else answers in the server\'s place', async () => {
				await cacheAnswerFrom('https://example.test')
				const store = useConfigStore()

				// A network's login page.
				sdk.info.mockResolvedValueOnce({data: '<html>Sign in to Wi-Fi</html>'})
				await expect(store.update()).resolves.toBe(true)
				// A proxy whose server is down.
				sdk.info.mockRejectedValueOnce(new ApiError({status: 502, detail: 'Bad Gateway'}))
				await expect(store.update()).resolves.toBe(true)

				expect(store.version).toBe('v-cached')
			})

			it('does not fall back when the server itself turns the request down', async () => {
				await cacheAnswerFrom('https://example.test')
				sdk.info.mockRejectedValueOnce(new ApiError({status: 404, detail: 'Not Found'}))

				await expect(useConfigStore().update()).rejects.toBeInstanceOf(InvalidApiUrlProvidedError)
				expect(network.checkServerReachable).not.toHaveBeenCalled()
			})
		})

		it('blanks legal and provider urls that are not http', async () => {
			sdk.info.mockResolvedValue({
				data: {
					version: 'v2',
					legal: {
						links: [
							{
								text: 'Imprint',
								url: 'javascript:alert(1)',
							},
							{
								text: 'Privacy Policy',
								url: 'https://example.test/privacy',
							},
						],
					},
					auth: {
						openid_connect: {
							enabled: true,
							providers: [{
								key: 'x',
								auth_url: 'javascript:alert(2)',
								logout_url: 'http://example.test/logout',
							}],
						},
					},
				},
			})
			const store = useConfigStore()

			await store.update()

			expect(store.legal.links).toEqual([{
				text: 'Privacy Policy',
				url: 'https://example.test/privacy',
			}])
			expect(store.auth.openid_connect.providers[0].auth_url).toBe('')
			expect(store.auth.openid_connect.providers[0].logout_url).toBe('http://example.test/logout')
		})

		it('builds legal links from the deprecated urls when the API sends no links', async () => {
			sdk.info.mockResolvedValue({
				data: {
					version: 'v2',
					legal: {
						imprint_url: 'https://example.test/imprint',
						privacy_policy_url: 'javascript:alert(1)',
					},
				},
			})
			const store = useConfigStore()

			await store.update()

			expect(store.legal.links).toEqual([{
				text: 'Imprint',
				url: 'https://example.test/imprint',
			}])
		})

		it('does not apply a response for an API that is no longer configured', async () => {
			sdk.info.mockImplementation(async () => {
				window.API_URL = 'https://other.test'
				return {data: {version: 'v2'}}
			})
			const store = useConfigStore()

			await expect(store.update()).resolves.toBe(false)

			expect(store.version).toBe('')
		})

		it('applies the response when the session is dropped while it loads', async () => {
			saveToken(`header.${btoa(JSON.stringify({
				id: 1,
				type: 1,
				exp: 1,
			}))}.signature`, true)
			sdk.info.mockImplementation(async () => {
				removeToken()
				return {data: {version: 'v2'}}
			})
			const store = useConfigStore()

			await expect(store.update()).resolves.toBe(true)

			expect(store.version).toBe('v2')
		})
	})

	describe('map tiles', () => {
		it.each([
			['', '/tiles/{z}/{x}/{y}.png', 'http://localhost:3000/tiles/{z}/{x}/{y}.png'],
			['/prefix', '/tiles/{z}/{x}/{y}.png', 'http://localhost:3000/tiles/{z}/{x}/{y}.png'],
			['https://x/prefix', '/tiles/{z}/{x}/{y}.png', 'https://x/tiles/{z}/{x}/{y}.png'],
			['https://x', 'https://{s}.tiles.example/{z}/{x}/{y}.png', 'https://{s}.tiles.example/{z}/{x}/{y}.png'],
			['https://x', '', ''],
		])('with the server at %o come for %o from %o', (apiUrl, configured, expected) => {
			window.API_URL = apiUrl
			const store = useConfigStore()
			store.setConfig({places: {map_tile_url: configured}} as Parameters<typeof store.setConfig>[0])
			expect(store.places.map_tile_url).toBe(expected)
		})
	})

	describe('apiBase', () => {
		it.each([
			['', 'http://localhost:3000'],
			['/prefix', 'http://localhost:3000/prefix'],
			['https://x', 'https://x'],
			['https://x/prefix/', 'https://x/prefix'],
			['https://x/prefix/api/v1', 'https://x/prefix'],
		])('resolves %o to an absolute base for non-API links', (apiUrl, base) => {
			window.API_URL = apiUrl
			expect(useConfigStore().apiBase).toBe(base)
		})
	})
})
