const sdk = vi.hoisted(() => ({
	patchUserSettingsRead: vi.fn(),
	userShow: vi.fn(),
	userGetAvatarProvider: vi.fn(),
}))
vi.mock('@/client/generated', () => sdk)
vi.mock('@/message', () => ({
	error: vi.fn(),
	success: vi.fn(),
}))

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {nextTick} from 'vue'
import {createPinia, setActivePinia} from 'pinia'

import {queryClient} from '@/client/queryClient'
import {accountKeys, type UserInfoResponse} from '@/client/queries/account'
import {AUTH_TYPES} from '@/constants/auth'
import {removeToken, saveToken} from '@/helpers/auth'
import {defaultPlannerSettings} from '@/helpers/plannerSettings'
import {useAuthStore} from '@/stores/auth'
import {createCalendarSettings, PLANNER_SETTINGS_SAVE_DELAY_MS} from './useCalendarSettings'

type Instance = ReturnType<typeof createCalendarSettings>
let instance: Instance | undefined

function account(frontendSettings: object = {}) {
	return {
		id: 1,
		username: 'user1',
		name: 'User',
		is_admin: false,
		is_local_user: true,
		settings: {name: 'User', frontend_settings: frontendSettings},
	}
}

// The account query passes cache changes on in a task of its own.
function settle() {
	return new Promise(resolve => setTimeout(resolve, 0))
}

async function logIn(frontendSettings: object = {}) {
	saveToken(`header.${btoa(JSON.stringify({id: 1, type: AUTH_TYPES.USER}))}.signature`, false)
	const auth = useAuthStore()
	auth.setSession({id: 1, type: AUTH_TYPES.USER, exp: 0} as never)
	queryClient.setQueryData(accountKeys.user(1), account(frontendSettings))
	auth.setAuthenticated(true)
	sdk.userShow.mockImplementation(async () => ({data: queryClient.getQueryData(accountKeys.user(1))}))
	await settle()
}

function start(): Instance {
	instance = createCalendarSettings()
	return instance
}

function accountPlanner() {
	return (queryClient.getQueryData<UserInfoResponse>(accountKeys.user(1))?.settings?.frontend_settings as {planner?: object})?.planner
}

function sentBodies() {
	return sdk.patchUserSettingsRead.mock.calls.map(([options]) => options.body)
}

describe('useCalendarSettings', () => {
	beforeEach(() => {
		vi.clearAllMocks()
		queryClient.clear()
		localStorage.clear()
		removeToken()
		setActivePinia(createPinia())
		sdk.patchUserSettingsRead.mockResolvedValue({data: {}, response: {status: 200}})
		sdk.userGetAvatarProvider.mockResolvedValue({data: {avatar_provider: 'default'}})
	})

	afterEach(() => {
		instance?.stop()
		instance = undefined
		vi.useRealTimers()
	})

	it('reads the account\'s settings over the defaults, invalid values falling back', async () => {
		await logIn({planner: {slot_minutes: 15, week_shape: 'work', days_to_show: 99}})

		const {settings} = start()

		expect(settings.value).toStrictEqual({...defaultPlannerSettings(), slot_minutes: 15, week_shape: 'work'})
	})

	it('uses the defaults and saves nothing without a user session', async () => {
		vi.useFakeTimers()
		const {settings} = start()

		expect(settings.value).toStrictEqual(defaultPlannerSettings())
		settings.value.show_done = true
		vi.advanceTimersByTime(PLANNER_SETTINGS_SAVE_DELAY_MS * 2)

		expect(settings.value.show_done).toBe(true)
		expect(sdk.patchUserSettingsRead).not.toHaveBeenCalled()
	})

	it('saves changes to the account once they settle, showing them at once', async () => {
		await logIn({planner: {slot_minutes: 30}})
		vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
		const {settings} = start()

		settings.value.days_to_show = 1
		settings.value.days_to_show = 14
		settings.value.week_shape = 'days'
		vi.advanceTimersByTime(PLANNER_SETTINGS_SAVE_DELAY_MS - 1)
		expect(sdk.patchUserSettingsRead).not.toHaveBeenCalled()
		vi.advanceTimersByTime(1)
		vi.useRealTimers()

		await vi.waitFor(() => expect(sdk.patchUserSettingsRead).toHaveBeenCalledOnce())
		expect(sentBodies()).toEqual([{frontend_settings: {planner: {days_to_show: 14, week_shape: 'days'}}}])
		expect(accountPlanner()).toMatchObject({slot_minutes: 30, days_to_show: 14, week_shape: 'days'})
		expect(settings.value).toMatchObject({days_to_show: 14, week_shape: 'days'})
	})

	it('holds back a value being typed until it is valid', async () => {
		await logIn()
		const instance = start()

		instance.settings.value.slot_minutes = '' as unknown as number
		instance.flush()
		await nextTick()
		expect(sdk.patchUserSettingsRead).not.toHaveBeenCalled()

		instance.settings.value.slot_minutes = 15
		instance.flush()
		await vi.waitFor(() => expect(sentBodies()).toEqual([{frontend_settings: {planner: {slot_minutes: 15}}}]))
	})

	it('shows changes coming from the account', async () => {
		await logIn({planner: {show_done: false}})
		const {settings} = start()

		queryClient.setQueryData(accountKeys.user(1), account({planner: {show_done: true, slot_minutes: 60}}))
		await settle()

		expect(settings.value).toMatchObject({show_done: true, slot_minutes: 60})
		expect(sdk.patchUserSettingsRead).not.toHaveBeenCalled()
	})

	it('keeps a change not saved yet over an older value from the account', async () => {
		await logIn({planner: {slot_minutes: 30, show_done: false}})
		const {settings} = start()

		settings.value.slot_minutes = 15
		queryClient.setQueryData(accountKeys.user(1), account({planner: {slot_minutes: 30, show_done: true}}))
		await settle()

		expect(settings.value).toMatchObject({slot_minutes: 15, show_done: true})
	})

	it('reads the account again when the tab is shown again', async () => {
		await logIn({planner: {slot_minutes: 30}})
		const {settings} = start()
		sdk.userShow.mockResolvedValue({data: account({planner: {slot_minutes: 10}})})

		document.dispatchEvent(new Event('visibilitychange'))

		await vi.waitFor(() => expect(settings.value.slot_minutes).toBe(10))
	})

	it('goes back to the account\'s value when a save fails', async () => {
		await logIn({planner: {slot_minutes: 30}})
		sdk.patchUserSettingsRead.mockResolvedValue({error: {status: 500}, response: {status: 500}})
		const instance = start()

		instance.settings.value.slot_minutes = 15
		instance.flush()

		await vi.waitFor(() => expect(sdk.patchUserSettingsRead).toHaveBeenCalledOnce())
		await vi.waitFor(() => expect(instance.settings.value.slot_minutes).toBe(30))
	})

	describe('bringing over a device\'s own settings', () => {
		function storeLegacy() {
			localStorage.setItem('planner-settings', JSON.stringify({
				dayStart: '07:00',
				dayEnd: '16:00',
				fullWeek: false,
				daysToShow: 3,
				showDone: true,
			}))
			localStorage.setItem('planner-sidebar-sort', 'title:asc')
			localStorage.setItem('planner-settings-v2', '{}')
		}

		it('copies them into an account that has none yet, then removes them', async () => {
			storeLegacy()
			await logIn({sidebar_width: 300})

			const {settings} = start()

			expect(settings.value).toMatchObject({day_start: '07:00', week_shape: 'days', days_to_show: 3, sidebar_sort: 'title:asc'})
			await vi.waitFor(() => expect(localStorage.getItem('planner-settings')).toBeNull())
			expect(sentBodies()).toEqual([{
				frontend_settings: {
					planner: {
						day_start: '07:00',
						day_end: '16:00',
						days_to_show: 3,
						show_done: true,
						week_shape: 'days',
						sidebar_sort: 'title:asc',
					},
				},
			}])
			expect(localStorage.getItem('planner-sidebar-sort')).toBeNull()
			expect(localStorage.getItem('planner-settings-v2')).toBeNull()
		})

		it('only removes them when the account already has settings', async () => {
			storeLegacy()
			await logIn({planner: {slot_minutes: 45}})

			const {settings} = start()

			expect(settings.value).toStrictEqual({...defaultPlannerSettings(), slot_minutes: 45})
			expect(localStorage.getItem('planner-settings')).toBeNull()
			expect(localStorage.getItem('planner-sidebar-sort')).toBeNull()
			expect(sdk.patchUserSettingsRead).not.toHaveBeenCalled()
		})

		it('keeps them when the account could not take them', async () => {
			storeLegacy()
			sdk.patchUserSettingsRead.mockResolvedValue({error: {status: 500}, response: {status: 500}})
			await logIn()

			start()

			await vi.waitFor(() => expect(sdk.patchUserSettingsRead).toHaveBeenCalledOnce())
			await new Promise(resolve => setTimeout(resolve, 0))
			expect(localStorage.getItem('planner-settings')).not.toBeNull()
		})

		it('leaves them alone for a link share', () => {
			storeLegacy()
			const auth = useAuthStore()
			auth.setSession({id: 9, type: AUTH_TYPES.LINK_SHARE, exp: 0} as never)
			auth.setAuthenticated(true)

			const {settings} = start()

			expect(settings.value).toStrictEqual(defaultPlannerSettings())
			expect(localStorage.getItem('planner-settings')).not.toBeNull()
			expect(sdk.patchUserSettingsRead).not.toHaveBeenCalled()
		})
	})
})
