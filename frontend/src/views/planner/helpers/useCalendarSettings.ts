import {computed, effectScope, onScopeDispose, ref, watch, type Ref} from 'vue'
import {useMutation} from '@tanstack/vue-query'
import {useEventListener} from '@vueuse/core'
import isEqual from 'fast-deep-equal'

import {queryClient} from '@/client/queryClient'
import {updateFrontendSettingsMutationOptions} from '@/client/queries/account'
import {AUTH_TYPES} from '@/constants/auth'
import {
	defaultPlannerSettings,
	isValidPlannerSetting,
	LEGACY_PLANNER_SETTINGS_KEY,
	LEGACY_PLANNER_SIDEBAR_SORT_KEY,
	LEGACY_PLANNER_STORAGE_KEYS,
	PLANNER_SETTING_KEYS,
	PLANNER_WEEK_SHAPES,
	plannerSettingsFromLegacy,
	type PlannerSettingKey,
	type PlannerSettings,
	type PlannerWeekShape,
} from '@/helpers/plannerSettings'
import {useAuthStore} from '@/stores/auth'

export {defaultPlannerSettings, PLANNER_WEEK_SHAPES, type PlannerSettings, type PlannerWeekShape}

// Typing in a number field must not save every keystroke.
export const PLANNER_SETTINGS_SAVE_DELAY_MS = 500

function removeLegacySettings() {
	for (const key of LEGACY_PLANNER_STORAGE_KEYS) localStorage.removeItem(key)
}

/**
 * The planner's settings as one reactive object, kept in the account's frontend settings.
 *
 * What the account holds shows up here, merged over the defaults. A change made here shows
 * at once and is saved to the account a moment later (optimistically, and queued while
 * offline). Until a save has come back, the account's older value does not overwrite it.
 * Without a user session (logged out, link share) the defaults apply and nothing is saved.
 *
 * The first time the planner opens on a device of an account that has no planner settings
 * yet, the settings this device kept locally are copied into the account. Either way the
 * local copies are removed afterwards.
 */
export function createCalendarSettings() {
	const scope = effectScope(true)
	const state = scope.run(() => {
		const auth = useAuthStore()
		const {mutateAsync} = useMutation(updateFrontendSettingsMutationOptions(), queryClient)

		const settings = ref<PlannerSettings>(defaultPlannerSettings())
		// What `settings` held after the last change this module took note of.
		let known = defaultPlannerSettings()
		// Changed here, not handed to a save yet. A key whose value is not valid (a field
		// being typed into) stays here until it is.
		const unsent = new Set<PlannerSettingKey>()
		// Saves on their way, per key.
		const sending = new Map<PlannerSettingKey, number>()
		let applyingAccount = false
		let timer: ReturnType<typeof setTimeout> | undefined

		const identity = computed(() => auth.authUser && auth.session?.type === AUTH_TYPES.USER
			? {id: auth.session.id, type: auth.session.type}
			: null)
		const accountPlanner = computed(() => auth.settings.frontend_settings.planner)

		function applyAccount() {
			const account = accountPlanner.value ?? defaultPlannerSettings()
			applyingAccount = true
			try {
				for (const key of PLANNER_SETTING_KEYS) {
					if (unsent.has(key) || sending.has(key)) continue
					if (!isEqual(settings.value[key], account[key])) {
						(settings.value as Record<PlannerSettingKey, unknown>)[key] = account[key]
					}
				}
			} finally {
				applyingAccount = false
			}
			known = {...settings.value}
		}

		function startSending(keys: PlannerSettingKey[]) {
			for (const key of keys) sending.set(key, (sending.get(key) ?? 0) + 1)
		}

		function doneSending(keys: PlannerSettingKey[]) {
			for (const key of keys) {
				const left = (sending.get(key) ?? 1) - 1
				if (left > 0) {
					sending.set(key, left)
				} else {
					sending.delete(key)
				}
			}
			// Saved, the account holds the value; failed, its rollback brings back the old one.
			applyAccount()
		}

		function save(planner: Partial<PlannerSettings>): Promise<unknown> {
			const who = identity.value
			const keys = Object.keys(planner) as PlannerSettingKey[]
			if (!who || keys.length === 0) return Promise.resolve()
			startSending(keys)
			return mutateAsync({...who, frontendSettings: {planner}})
				.finally(() => doneSending(keys))
		}

		function flush() {
			clearTimeout(timer)
			timer = undefined
			if (!identity.value) return
			const changes: Partial<PlannerSettings> = {}
			for (const key of unsent) {
				const value = settings.value[key]
				if (!isValidPlannerSetting(key, value)) continue
				(changes as Record<PlannerSettingKey, unknown>)[key] = value
				unsent.delete(key)
			}
			// The mutation shows the error.
			save(changes).catch(() => {})
		}

		watch(settings, value => {
			if (applyingAccount) return
			for (const key of PLANNER_SETTING_KEYS) {
				if (!isEqual(value[key], known[key])) unsent.add(key)
			}
			known = {...value}
			if (unsent.size === 0 || !identity.value) return
			clearTimeout(timer)
			timer = setTimeout(flush, PLANNER_SETTINGS_SAVE_DELAY_MS)
		}, {deep: true, flush: 'sync'})

		watch(accountPlanner, applyAccount, {immediate: true})

		// Changes waiting for another account must not reach this one.
		watch(() => identity.value && `${identity.value.id}:${identity.value.type}`, () => {
			clearTimeout(timer)
			timer = undefined
			unsent.clear()
			applyAccount()
		})

		let importChecked = false
		function importLegacySettings() {
			const who = identity.value
			if (importChecked || !who || !auth.currentAccount) return
			importChecked = true
			if (accountPlanner.value !== undefined) {
				removeLegacySettings()
				return
			}
			const legacy = plannerSettingsFromLegacy(
				localStorage.getItem(LEGACY_PLANNER_SETTINGS_KEY),
				localStorage.getItem(LEGACY_PLANNER_SIDEBAR_SORT_KEY),
			)
			for (const key of Object.keys(legacy) as PlannerSettingKey[]) {
				// A change made here meanwhile is newer.
				if (unsent.has(key)) delete legacy[key]
			}
			if (Object.keys(legacy).length === 0) {
				removeLegacySettings()
				return
			}
			applyingAccount = true
			try {
				Object.assign(settings.value, legacy)
			} finally {
				applyingAccount = false
			}
			known = {...settings.value}
			// Kept until the account has them; a failed save tries again on the next start.
			save(legacy).then(removeLegacySettings, () => {})
		}
		watch(() => [identity.value, auth.currentAccount], importLegacySettings, {immediate: true})

		if (typeof document !== 'undefined') {
			useEventListener(document, 'visibilitychange', () => {
				if (document.visibilityState === 'hidden') {
					// A tab closed right after a change still saves it.
					if (timer !== undefined) flush()
				} else if (identity.value && unsent.size === 0 && sending.size === 0) {
					// Back from another tab or device, which may have changed the settings.
					// Already logged; the settings shown stay as they are.
					auth.refreshUserInfo().catch(() => {})
				}
			})
		}

		onScopeDispose(() => clearTimeout(timer))

		return {settings, flush}
	})!
	return {
		settings: state.settings as Ref<PlannerSettings>,
		/** Saves waiting changes now. */
		flush: state.flush,
		stop: () => scope.stop(),
	}
}

let shared: ReturnType<typeof createCalendarSettings> | undefined

export function useCalendarSettings() {
	// Module-level so every caller shares the same reactive ref within the tab.
	shared ??= createCalendarSettings()
	return {settings: shared.settings}
}
