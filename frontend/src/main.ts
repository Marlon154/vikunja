import './client/inviteLink'
import {createApp, watch} from 'vue'
import {VueQueryPlugin} from '@tanstack/vue-query'

import pinia from './pinia'
import router from './router'
import App from './App.vue'
import {error, success} from './message'
import {configureApiClient} from './client/http'
import {normalizeApiUrl} from './helpers/apiUrl'
import {queryClient} from './client/queryClient'
import {persistQueryCache, restoreQueryCache} from './client/offline/persistQueryCache'
import {currentOfflineOwner, offlineOwner} from './client/offline/owner'
import {flushOutbox, followOtherTabs, loadOutbox, onQueuedTaskCreated} from './client/offline/outbox'
import {startOfflineSync} from './client/offline/sync'
import {useAuthStore} from './stores/auth'

// Notifications
import Notifications from '@kyvg/vue3-notification'

// PWA
import './registerServiceWorker'

// i18n
import {getBrowserLanguage, i18n, setLanguage} from './i18n'

declare global {
	interface Window {
		API_URL: string;
		SENTRY_ENABLED?: boolean;
		SENTRY_DSN?: string;
		CUSTOM_LOGO_URL?: string;
		CUSTOM_LOGO_URL_DARK?: string;
	}
}

const apiUrlFromStorage = localStorage.getItem('API_URL')
window.API_URL = normalizeApiUrl(apiUrlFromStorage ?? window.API_URL)
if (apiUrlFromStorage !== null && apiUrlFromStorage !== window.API_URL) {
	localStorage.setItem('API_URL', window.API_URL)
}
configureApiClient()

// directives
import focus from '@/directives/focus'
import tooltip from '@/directives/tooltip'
import 'floating-vue/dist/style.css'
import shortcut from '@/directives/shortcut'
import testid from '@/directives/testid'

// global components
import FontAwesomeIcon from '@/components/misc/Icon'
import Button from '@/components/input/Button.vue'
import Modal from '@/components/misc/Modal.vue'
import Card from '@/components/misc/Card.vue'

import {setupKeyboardModality} from '@/helpers/keyboardModality'
import {handleChunkLoadErrors} from '@/helpers/handleChunkLoadErrors'

setupKeyboardModality()
handleChunkLoadErrors()

let authStore: ReturnType<typeof useAuthStore> | undefined
// Before anything queries: offline, queries must pause instead of failing over the saved data.
startOfflineSync(queryClient, async () => authStore?.checkAuth())

// We're loading the language before creating the app so that it won't fail to load when the user's 
// language file is not yet loaded.
const browserLanguage = getBrowserLanguage()
Promise.all([
	setLanguage(browserLanguage),
	// Restored data has to be in place when the first view reads it.
	restoreQueryCache(queryClient, currentOfflineOwner()),
	loadOutbox(),
]).then(() => {
	const app = createApp(App)

	if (window.SENTRY_ENABLED) {
		try {
			import('./sentry').then(sentry => sentry.default(app, router))
		} catch (e) {
			console.error('Could not enable Sentry tracking', e)
		}
	}

	app.use(Notifications)
	app.use(VueQueryPlugin, {queryClient})

	app.directive('focus', focus)
	app.directive('tooltip', tooltip)
	app.directive('shortcut', shortcut)
	app.directive('cy', testid)

	app.component('Icon', FontAwesomeIcon)
	app.component('XButton', Button as import('vue').Component)
	app.component('Modal', Modal)
	app.component('Card', Card)

	app.config.errorHandler = (err, vm, info) => {
		if (import.meta.env.DEV) {
			console.error(err, vm, info)
		}
		error(err)
	}

	if (import.meta.env.DEV) {
		app.config.warnHandler = (msg) => {
			error(msg)
			throw msg
		}

		// https://stackoverflow.com/a/52076738/15522256
		window.addEventListener('error', (err) => {
			error(err)
			throw err
		})


		window.addEventListener('unhandledrejection', (err) => {
			// event.promise contains the promise object
			// event.reason contains the reason for the rejection
			error(err)
			throw err
		})
	}

	app.config.globalProperties.$message = {
		error,
		success,
	}

	app.use(pinia)
	app.use(router)
	app.use(i18n)

	const auth = useAuthStore()
	authStore = auth
	persistQueryCache(queryClient, () => offlineOwner(auth.session))
	// Changes left from an earlier visit, or from before logging in again.
	watch(() => auth.authenticated, authenticated => {
		if (authenticated) void flushOutbox(queryClient)
	}, {immediate: true})
	followOtherTabs(queryClient)
	onQueuedTaskCreated((tempId, task) => {
		const route = router.currentRoute.value
		if (route.name === 'task.detail' && Number(route.params.id) === tempId) {
			void router.replace({
				name: route.name,
				params: {...route.params, id: task.id},
				query: route.query,
				hash: route.hash,
			})
		}
	})

	app.mount('#app')
})
