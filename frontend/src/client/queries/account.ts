import {queryOptions, mutationOptions, useMutation, type QueryClient} from '@tanstack/vue-query'
import type {DeepReadonly} from 'vue'
import isEqual from 'fast-deep-equal'
import {
	userShow,
	patchUserSettingsRead,
	userTimezones,
	userGetAvatarProvider,
} from '@/client/generated'
import type {
	UserGeneralSettings,
	UserInfoBody,
} from '@/client/generated'
import {queryClient} from '@/client/queryClient'
import {contextMutationOptions} from './contextMutation'
import type {ClientRequestContext} from '@/client/requestContext'
import {AUTH_TYPES, type AuthType} from '@/constants/auth'
import {invalidateAvatarQueries} from './avatars'
import {
	defaultFrontendSettings,
	isNavigableUrl,
	type ExtraSettingsLink,
	type FrontendSettings,
	type UserSettings,
} from '@/helpers/userSettings'
import {resolvePlannerSettings} from '@/helpers/plannerSettings'
import {resolveQuickTimers} from '@/helpers/quickTimers'
import {getBrowserLanguage, i18n, setLanguage, type SupportedLocale} from '@/i18n'
import {DEFAULT_WORK_DAYS} from '@/helpers/repeat'
import {error} from '@/message'
import {isBrowserOffline} from '@/client/offline/network'
import {queueSettingsUpdate, sendQueuedSettingsFirst} from '@/client/offline/outbox'
import {
	mergeFrontendSettingsEdits,
	sendSettingsMergePatch,
	type FrontendSettingsEdits,
	type UserSettingsEdits,
} from './settingsPatch'

export {sendSettingsMergePatch, type FrontendSettingsEdits, type UserSettingsEdits}

export const accountKeys = {
	current: ['account', 'current'] as const,
	user: (id: number, type: AuthType = AUTH_TYPES.USER) => ['account', 'current', id, type] as const,
	timezones: ['account', 'timezones'] as const,
}

export type AccountIdentity = {
	id: number
	type: AuthType
}

export type UserInfoResponse = UserInfoBody &
	Required<Pick<UserInfoBody, 'id' | 'username' | 'name' | 'is_admin' | 'is_local_user'>>

export function normalizeUserInfo(user: UserInfoBody): UserInfoResponse {
	return {
		...user,
		id: user.id ?? 0,
		username: user.username ?? '',
		name: user.name ?? '',
		is_admin: user.is_admin ?? false,
		is_local_user: user.is_local_user ?? false,
	}
}

export function normalizeUserSettings(data: UserGeneralSettings = {}): UserSettings {
	const {planner, ...frontend} = typeof data.frontend_settings === 'object' && data.frontend_settings !== null
		? data.frontend_settings as Partial<FrontendSettings> : {}
	return {
		name: data.name ?? '',
		email_reminders_enabled: data.email_reminders_enabled ?? true,
		discoverable_by_name: data.discoverable_by_name ?? false,
		discoverable_by_email: data.discoverable_by_email ?? false,
		overdue_tasks_reminders_enabled: data.overdue_tasks_reminders_enabled ?? true,
		overdue_tasks_reminders_time: data.overdue_tasks_reminders_time ?? '09:00',
		default_project_id: data.default_project_id ?? 0,
		week_start: data.week_start ?? 0,
		// Monday to Friday, as the server reports when the user never set it.
		work_days: data.work_days || DEFAULT_WORK_DAYS,
		keep_subtasks_on_repeat: data.keep_subtasks_on_repeat ?? false,
		timezone: data.timezone ?? '',
		language: (data.language || getBrowserLanguage()) as SupportedLocale,
		extra_settings_links: Object.fromEntries(
			Object.entries(data.extra_settings_links ?? {}).filter((entry): entry is [string, ExtraSettingsLink] => {
				const value = entry[1]
				return !!value
					&& typeof value === 'object'
					&& 'text' in value
					&& typeof value.text === 'string'
					&& 'url' in value
					&& typeof value.url === 'string'
					&& isNavigableUrl(value.url)
			}),
		),
		frontend_settings: {
			...defaultFrontendSettings(),
			...frontend,
			quick_add_default_reminders: Array.isArray(frontend.quick_add_default_reminders)
				? frontend.quick_add_default_reminders.map(reminder => ({...reminder}))
				: [],
			// Left out while the account has none, so the planner knows to bring over a device's own.
			...(typeof planner === 'object' && planner !== null ? {planner: resolvePlannerSettings(planner)} : {}),
		},
	}
}

// The edit form mutates its copy, so it must not share nested objects with the read path.
export function createUserSettingsDraft(settings: DeepReadonly<UserSettings>): UserSettings {
	const {quick_timers, ...frontend} = settings.frontend_settings
	const quickTimers = resolveQuickTimers(quick_timers)
	return {
		...settings,
		extra_settings_links: {...settings.extra_settings_links},
		frontend_settings: {
			...frontend,
			...(quickTimers ? {quick_timers: quickTimers} : {}),
			quick_add_default_reminders: settings.frontend_settings.quick_add_default_reminders
				.map(reminder => ({...reminder})),
			...(settings.frontend_settings.planner ? {planner: {...settings.frontend_settings.planner}} : {}),
		},
	}
}

function changedEntries<T extends object>(initial: T, edited: T): Partial<T> {
	return Object.fromEntries(Object.entries(edited)
		.filter(([key, value]) => !isEqual(value, initial[key as keyof T]))) as Partial<T>
}

export function diffUserSettings(initial: UserSettings, edited: UserSettings): UserSettingsEdits {
	const {frontend_settings: {planner: initialPlanner, ...initialFrontend}, ...initialRest} = initial
	const {frontend_settings: {planner: editedPlanner, ...editedFrontend}, ...editedRest} = edited
	const frontend: FrontendSettingsEdits = changedEntries(initialFrontend, editedFrontend)
	// Key by key, so a save here does not undo a planner change made elsewhere meanwhile.
	const planner = editedPlanner
		? changedEntries(resolvePlannerSettings(initialPlanner), editedPlanner)
		: {}
	if (Object.keys(planner).length > 0) frontend.planner = planner
	return {
		...changedEntries(initialRest, editedRest),
		frontend_settings: frontend,
	}
}

function withSettingsEdits(settings: DeepReadonly<UserSettings>, edits: UserSettingsEdits): UserSettings {
	const draft = createUserSettingsDraft(settings)
	return {
		...draft,
		...edits,
		frontend_settings: withFrontendSettingsEdits(draft.frontend_settings, edits.frontend_settings),
	}
}

function withFrontendSettingsEdits(settings: FrontendSettings, edits: FrontendSettingsEdits | undefined): FrontendSettings {
	const {planner, ...merged} = mergeFrontendSettingsEdits(settings, edits)
	return {
		...settings,
		...merged,
		...(planner ? {planner: resolvePlannerSettings(planner)} : {}),
	}
}

export function currentUserQuery(id: number, type: AuthType = AUTH_TYPES.USER) {
	return queryOptions({
		queryKey: accountKeys.user(id, type),
		queryFn: async ({signal}) => normalizeUserInfo((await userShow({signal})).data),
	})
}

function freshCurrentUserQuery(id: number, type: AuthType) {
	return {
		...currentUserQuery(id, type),
		staleTime: 0,
		retry: false,
	}
}

// checkAuth has to see a fresh /user before the first navigation decides on it.
export function refreshCurrentUser(id: number, type: AuthType = AUTH_TYPES.USER) {
	return queryClient.fetchQuery(freshCurrentUserQuery(id, type))
}

export function timezonesQuery() {
	return queryOptions({
		queryKey: accountKeys.timezones,
		queryFn: async ({signal}) => (await userTimezones({signal})).data ?? [],
		staleTime: Infinity,
	})
}

function withAccountSettingsEdits(account: UserInfoResponse, edits: UserSettingsEdits): UserInfoResponse {
	return {
		...account,
		name: edits.name ?? account.name,
		settings: {
			...account.settings,
			...withSettingsEdits(normalizeUserSettings(account.settings), edits),
		},
	}
}

function applySettingsUpdate(
	edits: UserSettingsEdits,
	{id, type}: AccountIdentity,
	client: QueryClient,
) {
	const key = accountKeys.user(id, type)
	const previous = client.getQueryData<UserInfoResponse>(key)
	client.setQueryData<UserInfoResponse>(key, current => current ? withAccountSettingsEdits(current, edits) : current)
	if (edits.language) setLanguage(edits.language).catch(error)
	if (previous?.username && edits.name !== undefined && previous.name !== edits.name) {
		const {username} = previous
		void userGetAvatarProvider().then(({data}) => {
			if (data.avatar_provider === 'initials') invalidateAvatarQueries(username)
		}).catch(() => {})
	}
}

// The write already landed; a failed re-read must not fail the mutation.
// The account query is mounted for every user session, so the invalidation actually refetches.
export function reconcileAccount({id, type}: AccountIdentity, client: QueryClient) {
	return client.fetchQuery({
		...freshCurrentUserQuery(id, type),
		meta: {handlesError: true},
	}).catch(() => client.invalidateQueries({queryKey: accountKeys.user(id, type)}))
}

// The server applies a PATCH as read, merge, write, so overlapping ones could revert each other.
const ACCOUNT_SETTINGS_SCOPE = {id: 'account-settings'}

async function saveSettingsEdits(
	{id, type, edits}: AccountIdentity & {edits: UserSettingsEdits},
	{request, client}: {request: ClientRequestContext, client: QueryClient},
) {
	if (request.identity?.id !== id || request.identity.type !== type) {
		throw new DOMException('Account changed', 'AbortError')
	}
	// Applied at once and sent when back online; the result is what the server would merge.
	if (isBrowserOffline()) return queueSettingsUpdate(edits)
	// Settings changes still queued are older: sent after this one, they would undo it.
	await sendQueuedSettingsFirst(client)
	return sendSettingsMergePatch(edits, patchUserSettingsRead)
}

// Offline, the account cannot be read back; the queue does that once it has sent the change.
function reconcileSentAccount(identity: AccountIdentity, client: QueryClient) {
	return isBrowserOffline() ? Promise.resolve() : reconcileAccount(identity, client)
}

export function updateSettingsMutationOptions() {
	return mutationOptions({
		...contextMutationOptions({
			mutationFn: (input: AccountIdentity & {
				edits: UserSettingsEdits
				showMessage?: boolean
			}, context) => saveSettingsEdits(input, context),
			onSuccess: (patch, input, client) => applySettingsUpdate(patch, input, client),
			onSettled: reconcileSentAccount,
			successMessage: (_data, {showMessage}) => showMessage === false
				? undefined
				: i18n.global.t('user.settings.general.savedSuccess'),
		}),
		scope: ACCOUNT_SETTINGS_SCOPE,
	})
}

export function useUpdateSettingsMutation() {
	return useMutation(updateSettingsMutationOptions())
}

export function updateFrontendSettingsMutationOptions() {
	return mutationOptions({
		...contextMutationOptions({
			mutationFn: ({id, type, frontendSettings}: AccountIdentity & {
				frontendSettings: FrontendSettingsEdits
			}, context) => saveSettingsEdits({
				id,
				type,
				edits: {frontend_settings: frontendSettings},
			}, context),
			optimistic: {
				queryKeys: ({id, type}) => [accountKeys.user(id, type)],
				update: ({id, type, frontendSettings}, client) => {
					client.setQueryData<UserInfoResponse>(accountKeys.user(id, type), current => current
						? withAccountSettingsEdits(current, {frontend_settings: frontendSettings})
						: current)
				},
			},
			onSuccess: (patch, input, client) => applySettingsUpdate(patch, input, client),
			onSettled: reconcileSentAccount,
		}),
		scope: ACCOUNT_SETTINGS_SCOPE,
	})
}

export function useUpdateFrontendSettingsMutation() {
	return useMutation(updateFrontendSettingsMutationOptions())
}
