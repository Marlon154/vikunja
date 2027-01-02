import {computed, reactive, toRefs} from 'vue'
import {acceptHMRUpdate, defineStore} from 'pinia'

import {getApiBaseUrl, getApiRootUrl, InvalidApiUrlProvidedError} from '@/helpers/apiUrl'
import {canonicalApiBaseUrl} from '@/client/requestContext'
import {info, type VikunjaInfos, type AuthInfo, type LegalLink, type PlacesInfo} from '@/client/generated'
import {publicClient} from '@/client/publicClient'
import {ApiError} from '@/client/problem'
import {checkServerReachable, isBrowserOffline} from '@/client/offline/network'

import type {IProvider} from '@/types/IProvider'
import type {ProFeature} from '@/constants/proFeatures'

export type ConfigState = Required<Omit<VikunjaInfos,
	'$schema' |
	'auth' |
	'legal' |
	'places' |
	'available_migrators' |
	'enabled_background_providers' |
	'enabled_pro_features'
>> & {
	available_migrators: string[]
	enabled_background_providers: string[]
	enabled_pro_features: string[]
	places: Required<PlacesInfo>
	legal: {
		links: Required<LegalLink>[],
	}
	auth: {
		local: Required<NonNullable<AuthInfo['local']>>
		ldap: Required<NonNullable<AuthInfo['ldap']>>
		openid_connect: {
			enabled: boolean,
			providers: IProvider[],
		}
	}
}

// These reach window.location.href (redirectToProvider) and :href, where a javascript: value
// would run on our own origin.
const NAVIGABLE_URL_SCHEMES = [
	'http:',
	'https:',
]

export function navigableUrl(url: string | undefined): string {
	if (!url) {
		return ''
	}
	try {
		return NAVIGABLE_URL_SCHEMES.includes(new URL(url, window.location.origin).protocol) ? url : ''
	} catch {
		return ''
	}
}

function legalLinks(legal: VikunjaInfos['legal']): ConfigState['legal']['links'] {
	// APIs from before legal.links only send the deprecated urls.
	const links = legal?.links ?? [
		{
			text: 'Imprint',
			url: legal?.imprint_url,
		},
		{
			text: 'Privacy Policy',
			url: legal?.privacy_policy_url,
		},
	]
	return links
		.map(link => ({
			text: link.text ?? '',
			url: navigableUrl(link.url),
		}))
		.filter(link => link.text !== '' && link.url !== '')
}

function defaultConfig(): ConfigState {
	return {
		version: '',
		email_reminders_enabled: true,
		frontend_url: '',
		motd: '',
		link_sharing_enabled: true,
		max_file_size: '20MB',
		max_items_per_page: 50,
		available_migrators: [],
		task_attachments_enabled: true,
		totp_enabled: true,
		enabled_background_providers: [],
		legal: {
			links: [],
		},
		caldav_enabled: false,
		user_deletion_enabled: true,
		task_comments_enabled: true,
		demo_mode_enabled: false,
		webhooks_enabled: false,
		integrations_enabled: false,
		integration_providers: [],
		auth: {
			local: {
				enabled: true,
				registration_enabled: true,
			},
			ldap: {
				enabled: false,
			},
			openid_connect: {
				enabled: false,
				providers: [],
			},
		},
		public_teams_enabled: false,
		allow_icon_changes: true,
		enabled_pro_features: [],
		fork_features: [],
		concurrent_writes: false,
		places: {
			search_enabled: false,
			map_tile_url: '',
			map_attribution: '',
		},
	}
}

// The server's last /info answer, so the app can start without a connection.
const CACHED_INFO_KEY = 'cachedServerInfo'

/** What local storage holds about the server and not about an account; logging out keeps it. */
export const SERVER_STORAGE_KEYS = ['API_URL', CACHED_INFO_KEY] as const

function readCachedInfo(apiBaseUrl: string): VikunjaInfos | null {
	try {
		type CachedInfo = {apiBaseUrl?: string, info?: VikunjaInfos} | null
		const cached = JSON.parse(localStorage.getItem(CACHED_INFO_KEY) ?? 'null') as CachedInfo
		return cached?.apiBaseUrl === apiBaseUrl && cached.info ? cached.info : null
	} catch {
		return null
	}
}

function writeCachedInfo(apiBaseUrl: string, info: VikunjaInfos) {
	try {
		localStorage.setItem(CACHED_INFO_KEY, JSON.stringify({apiBaseUrl, info}))
	} catch {
		// A full storage only costs the offline start.
	}
}

// A path is one on the server, which is not where the desktop app loads its pages from.
function absoluteTileUrl(tileUrl: string): string {
	return tileUrl.startsWith('/')
		? new URL(getApiRootUrl() || '/', window.location.origin).origin + tileUrl
		: tileUrl
}

export const useConfigStore = defineStore('config', () => {
	const state: ConfigState = reactive(defaultConfig())

	const migratorsEnabled = computed(() => state.available_migrators?.length > 0)
	const apiBase = computed(() => new URL(`${getApiRootUrl()}/`, window.location.origin).href.replace(/\/$/, ''))

	function setConfig(config: VikunjaInfos) {
		const {$schema: _schema, ...wire} = config
		Reflect.deleteProperty(wire, '__proto__')
		const defaults = defaultConfig()

		Object.assign(state, wire, {
			available_migrators: config.available_migrators ?? [],
			enabled_background_providers: config.enabled_background_providers ?? [],
			enabled_pro_features: config.enabled_pro_features ?? [],
			places: {
				...defaults.places,
				...config.places,
				map_tile_url: absoluteTileUrl(config.places?.map_tile_url ?? ''),
			},
			legal: {
				links: legalLinks(config.legal),
			},
			auth: {
				local: {...defaults.auth.local, ...config.auth?.local},
				ldap: {...defaults.auth.ldap, ...config.auth?.ldap},
				openid_connect: {
					enabled: config.auth?.openid_connect?.enabled ?? false,
					providers: (config.auth?.openid_connect?.providers ?? []).map(provider => ({
						...provider,
						name: provider.name ?? '',
						key: provider.key ?? '',
						auth_url: navigableUrl(provider.auth_url),
						client_id: provider.client_id ?? '',
						logout_url: navigableUrl(provider.logout_url),
						scope: provider.scope ?? 'openid email profile',
					})),
				},
			},
		})
	}

	function isProFeatureEnabled(name: ProFeature): boolean {
		return state.enabled_pro_features?.includes(name) ?? false
	}

	async function update(): Promise<boolean> {
		const apiBaseUrl = getApiBaseUrl()
		const baseUrl = canonicalApiBaseUrl(apiBaseUrl)
		let config: VikunjaInfos | null = null
		let failure: unknown
		try {
			const response = await info({
				client: publicClient,
				baseUrl,
			})
			if (typeof response.data?.version === 'undefined') {
				failure = new InvalidApiUrlProvidedError()
			} else {
				config = response.data
				writeCachedInfo(baseUrl, config)
			}
		} catch (e) {
			failure = e
		}

		if (config === null) {
			// The server itself turning the request down means the url is wrong. Anything else
			// (no connection, a login page of the network, a proxy without its server) says
			// nothing about a server that answered here before, so its last answer stands in.
			// Not only when the browser reports itself offline: it reports its network, not the server.
			const refused = failure instanceof ApiError && failure.status < 500
			const cached = refused ? null : readCachedInfo(baseUrl)
			if (cached === null) {
				throw failure instanceof Error && !(failure instanceof ApiError) ? failure : new InvalidApiUrlProvidedError()
			}
			config = cached
			if (!isBrowserOffline()) void checkServerReachable()
		}

		// A newer probe already owns window.API_URL; writing this answer would stomp it.
		// Only the URL counts: /info is public, and an expired session may be dropped while it loads.
		if (getApiBaseUrl() !== apiBaseUrl) {
			return false
		}

		setConfig(config)
		return !!config
	}

	return {
		...toRefs(state),

		migratorsEnabled,
		apiBase,
		setConfig,
		isProFeatureEnabled,
		update,
	}

})

// support hot reloading
if (import.meta.hot) {
	import.meta.hot.accept(acceptHMRUpdate(useConfigStore, import.meta.hot))
}
