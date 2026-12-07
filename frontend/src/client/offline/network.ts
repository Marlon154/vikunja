import {i18n} from '@/i18n'

// The browser's own signal: TanStack's onlineManager stays offline until queued edits are sent.
export function isBrowserOffline(): boolean {
	if (import.meta.env.VITE_IS_ONLINE) return false
	return typeof navigator !== 'undefined' && navigator.onLine === false
}

export class OfflineError extends Error {
	constructor() {
		super(i18n.global.t('offline.writeUnavailable'))
		this.name = 'OfflineError'
	}
}
