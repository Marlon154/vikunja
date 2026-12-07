import {computed} from 'vue'

import {getQuickAddPrefixes} from '@/helpers/userSettings'
import {useAuthStore} from '@/stores/auth'

/** The current user's quick add magic prefixes, or null when quick add magic is off. */
export function useQuickAddPrefixes() {
	const authStore = useAuthStore()
	return computed(() => getQuickAddPrefixes(authStore.settings.frontend_settings))
}
