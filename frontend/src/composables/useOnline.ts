import {computed, ref} from 'vue'
import {useOnline as useNetworkOnline} from '@vueuse/core'
import type {ConfigurableWindow} from '@vueuse/core'

import {serverUnreachable} from '@/client/offline/network'

export function useOnline(options?: ConfigurableWindow) {
	const isOnline = useNetworkOnline(options)
	const fakeOnlineState = Boolean(import.meta.env.VITE_IS_ONLINE)
	if (isOnline.value === false && fakeOnlineState) {
		console.log('Setting fake online state', fakeOnlineState)
		return ref(true)
	}
	// A network without the server behind it is as good as none.
	return computed(() => isOnline.value && !serverUnreachable.value)
}
