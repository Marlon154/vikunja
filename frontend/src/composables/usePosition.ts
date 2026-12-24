import {computed, readonly, ref, shallowReadonly, shallowRef, watch} from 'vue'
import {createGlobalState, useDocumentVisibility, useEventListener} from '@vueuse/core'

import type {DevicePosition} from '@/helpers/geo'
import {useAuthStore} from '@/stores/auth'

// The position never leaves this module except in memory: don't log it, don't put it into an
// error, a url, a query key or storage.

export type PositionErrorKind = 'denied' | 'insecure' | 'unavailable' | 'timeout'

export class PositionError extends Error {
	constructor(readonly kind: PositionErrorKind) {
		super(`Position not available: ${kind}`)
		this.name = 'PositionError'
	}
}

/** Holds the id of the user who turned it on, so nobody else on this device inherits it. Logging out clears it. */
export const POSITION_OPT_IN_KEY = 'positionOptInUser'

const MAX_POSITION_AGE = 5 * 60 * 1000

function unsupportedReason(): PositionErrorKind | null {
	// Browsers answer "denied" on plain http, which would send people looking for a permission.
	if (window.isSecureContext === false) return 'insecure'
	return navigator.geolocation ? null : 'unavailable'
}

function errorKind({code}: Pick<GeolocationPositionError, 'code'>): PositionErrorKind {
	switch (code) {
		case 1:
			return 'denied'
		case 3:
			return 'timeout'
		default:
			return 'unavailable'
	}
}

function toDevicePosition({coords: {latitude, longitude, accuracy}}: GeolocationPosition): DevicePosition {
	return {
		latitude,
		longitude,
		accuracy,
	}
}

/** Asks for the position once, whether the opt-in is on or not. Call it only when the user asked for it. */
export function getCurrentPosition(): Promise<DevicePosition> {
	return new Promise((resolve, reject) => {
		const unsupported = unsupportedReason()
		if (unsupported) {
			reject(new PositionError(unsupported))
			return
		}
		navigator.geolocation.getCurrentPosition(
			position => resolve(toDevicePosition(position)),
			error => reject(new PositionError(errorKind(error))),
			{
				enableHighAccuracy: true,
				timeout: 20_000,
				maximumAge: 10_000,
			},
		)
	})
}

function readOptIn(): string | null {
	try {
		return localStorage.getItem(POSITION_OPT_IN_KEY)
	} catch {
		return null
	}
}

/**
 * The position of the device while the user has allowed Vikunja to follow it. All callers share
 * one watch, which runs only while the user is logged in and the page is visible.
 */
export const usePosition = createGlobalState(() => {
	const authStore = useAuthStore()
	const visibility = useDocumentVisibility()

	const optInUser = ref(readOptIn())
	const position = shallowRef<DevicePosition | null>(null)
	const error = ref<PositionErrorKind | null>(null)
	let updatedAt = 0
	let stopWatching: (() => void) | null = null

	const userId = computed(() => authStore.authUser && authStore.info?.id ? String(authStore.info.id) : null)
	const isEnabled = computed(() => userId.value !== null && optInUser.value === userId.value)
	const isLocating = computed(() => isEnabled.value && position.value === null && error.value === null)

	function forgetOldPosition() {
		if (Date.now() - updatedAt > MAX_POSITION_AGE) {
			position.value = null
		}
	}

	function start() {
		stop()
		forgetOldPosition()
		error.value = unsupportedReason()
		if (error.value) return

		let isCurrent = true
		const id = navigator.geolocation.watchPosition(
			update => {
				if (!isCurrent) return
				position.value = toDevicePosition(update)
				updatedAt = Date.now()
				error.value = null
			},
			reason => {
				if (!isCurrent) return
				error.value = errorKind(reason)
				if (error.value === 'denied') position.value = null
				else forgetOldPosition()
			},
			{
				enableHighAccuracy: true,
				timeout: 30_000,
				maximumAge: 30_000,
			},
		)
		stopWatching = () => {
			isCurrent = false
			navigator.geolocation.clearWatch(id)
		}
	}

	function stop() {
		stopWatching?.()
		stopWatching = null
	}

	watch(() => isEnabled.value && visibility.value === 'visible', shouldWatch => {
		if (shouldWatch) start()
		else stop()
	}, {
		immediate: true,
		flush: 'sync',
	})

	watch(isEnabled, enabled => {
		if (enabled) return
		position.value = null
		error.value = null
	}, {flush: 'sync'})

	// Logging out clears the storage, which this tab gets no event for. Forgetting the value right
	// away keeps the next login from starting the watch before it has read the storage again.
	watch(userId, id => {
		optInUser.value = id === null ? null : readOptIn()
	}, {flush: 'sync'})
	useEventListener(window, 'storage', ({key}: StorageEvent) => {
		if (key === null || key === POSITION_OPT_IN_KEY) optInUser.value = readOptIn()
	})

	function setEnabled(enabled: boolean) {
		const value = enabled ? userId.value : null
		try {
			if (value === null) localStorage.removeItem(POSITION_OPT_IN_KEY)
			else localStorage.setItem(POSITION_OPT_IN_KEY, value)
		} catch {
			// Without storage it lasts until the next reload.
		}
		optInUser.value = value
	}

	/** For after the user has changed the permission: a denied watch stays silent for good. */
	function retry() {
		if (isEnabled.value) start()
	}

	return {
		isEnabled,
		setEnabled,
		position: shallowReadonly(position),
		error: readonly(error),
		isLocating,
		retry,
	}
})
