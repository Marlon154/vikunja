const sdk = vi.hoisted(() => ({
	patchTasksRead: vi.fn(),
	patchUserSettingsRead: vi.fn(),
	tasksCreate: vi.fn(),
	userGetAvatarProvider: vi.fn(),
	userShow: vi.fn(),
}))
vi.mock('@/client/generated', () => sdk)
const message = vi.hoisted(() => ({
	error: vi.fn(),
	success: vi.fn(),
	translatedError: (text: string) => new Error(text),
}))
vi.mock('@/message', () => message)
const owner = vi.hoisted(() => ({current: 'api:1' as string | null}))
vi.mock('./owner', () => ({currentOfflineOwner: () => owner.current}))
vi.mock('@/helpers/auth', async importOriginal => ({
	...await importOriginal<typeof import('@/helpers/auth')>(),
	getTokenIdentity: () => ({id: 1, type: 1}),
}))

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {QueryClient} from '@tanstack/vue-query'

import {ApiError} from '@/client/problem'
import {
	accountKeys,
	normalizeUserSettings,
	updateFrontendSettingsMutationOptions,
	updateSettingsMutationOptions,
	type UserInfoResponse,
} from '@/client/queries/account'
import {createTaskMutationOptions} from '@/client/queries/taskMutations'
import {OfflineError} from './network'
import {clearOutbox, flushOutbox, outboxEntries, pendingChanges} from './outbox'

const ACCOUNT = {
	id: 1,
	username: 'user1',
	name: 'User',
	is_admin: false,
	is_local_user: true,
	settings: {
		name: 'User',
		frontend_settings: {sidebar_width: 300, planner: {slot_minutes: 30}},
	},
}

function seed() {
	const client = new QueryClient()
	client.setQueryData(accountKeys.user(1), structuredClone(ACCOUNT))
	return client
}

function run<TData, TInput>(client: QueryClient, options: object, input: TInput): Promise<TData> {
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	return client.getMutationCache().build(client, options as any).execute(input) as Promise<TData>
}

function changeFrontendSettings(client: QueryClient, frontendSettings: object) {
	return run(client, updateFrontendSettingsMutationOptions(), {id: 1, type: 1, frontendSettings})
}

function cachedSettings(client: QueryClient) {
	return normalizeUserSettings(client.getQueryData<UserInfoResponse>(accountKeys.user(1))?.settings)
}

function goOffline() {
	vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
}

describe('offline outbox: account settings', () => {
	beforeEach(async () => {
		vi.clearAllMocks()
		owner.current = 'api:1'
		sdk.patchUserSettingsRead.mockResolvedValue({data: {}, response: {status: 200}})
		sdk.userShow.mockResolvedValue({data: ACCOUNT})
		sdk.userGetAvatarProvider.mockResolvedValue({data: {avatar_provider: 'default'}})
		await clearOutbox()
	})

	afterEach(() => {
		vi.restoreAllMocks()
	})

	describe('queueing', () => {
		it('queues a frontend settings change and shows it right away', async () => {
			const client = seed()
			goOffline()

			await changeFrontendSettings(client, {planner: {slot_minutes: 15}})

			expect(sdk.patchUserSettingsRead).not.toHaveBeenCalled()
			expect(sdk.userShow).not.toHaveBeenCalled()
			expect(cachedSettings(client).frontend_settings).toMatchObject({sidebar_width: 300, planner: {slot_minutes: 15}})
			expect(outboxEntries.value).toMatchObject([{
				kind: 'settings',
				owner: 'api:1',
				edits: {frontend_settings: {planner: {slot_minutes: 15}}},
			}])
			expect(pendingChanges.value).toBe(1)
		})

		it('merges later settings changes into one queued change, the later one winning per key', async () => {
			const client = seed()
			goOffline()

			await changeFrontendSettings(client, {planner: {slot_minutes: 15, show_done: true}})
			await changeFrontendSettings(client, {sidebar_width: 420})
			await changeFrontendSettings(client, {planner: {slot_minutes: 45}, comment_sort_order: 'desc'})

			expect(pendingChanges.value).toBe(1)
			expect(outboxEntries.value[0]).toMatchObject({
				edits: {
					frontend_settings: {
						sidebar_width: 420,
						comment_sort_order: 'desc',
						planner: {slot_minutes: 45, show_done: true},
					},
				},
			})
			expect(cachedSettings(client).frontend_settings).toMatchObject({
				sidebar_width: 420,
				comment_sort_order: 'desc',
				planner: {slot_minutes: 45, show_done: true},
			})
		})

		it('queues a save of the general settings page alongside', async () => {
			const client = seed()
			goOffline()

			await changeFrontendSettings(client, {filter_editor_mode: 'advanced'})
			await run(client, updateSettingsMutationOptions(), {
				id: 1,
				type: 1,
				edits: {week_start: 1, frontend_settings: {planner: {day_start: '07:00'}}},
				showMessage: false,
			})

			expect(outboxEntries.value).toMatchObject([{
				kind: 'settings',
				edits: {
					week_start: 1,
					frontend_settings: {filter_editor_mode: 'advanced', planner: {day_start: '07:00'}},
				},
			}])
			expect(cachedSettings(client).week_start).toBe(1)
		})

		it('counts settings among the other queued changes', async () => {
			const client = seed()
			goOffline()

			await run(client, createTaskMutationOptions(), {title: 'New', project_id: 1})
			await changeFrontendSettings(client, {sidebar_width: 250})

			expect(pendingChanges.value).toBe(2)
		})

		it('refuses without an account to queue for', async () => {
			const client = seed()
			goOffline()
			owner.current = null

			await expect(changeFrontendSettings(client, {sidebar_width: 250})).rejects.toBeInstanceOf(OfflineError)
			expect(pendingChanges.value).toBe(0)
			// The optimistic change is rolled back.
			expect(cachedSettings(client).frontend_settings.sidebar_width).toBe(300)
		})
	})

	describe('flushing', () => {
		it('sends queued settings in order with the other changes and reads the account back', async () => {
			const client = seed()
			goOffline()
			await changeFrontendSettings(client, {planner: {slot_minutes: 15}})
			await run(client, createTaskMutationOptions(), {title: 'New', project_id: 1})
			vi.restoreAllMocks()
			const order: string[] = []
			sdk.patchUserSettingsRead.mockImplementation(async () => {
				order.push('settings')
				return {data: {}, response: {status: 200}}
			})
			sdk.tasksCreate.mockImplementation(async () => {
				order.push('create')
				return {data: {id: 42, project_id: 1, title: 'New'}}
			})
			const refetch = vi.spyOn(client, 'invalidateQueries')

			await flushOutbox(client)

			expect(order).toEqual(['settings', 'create'])
			expect(sdk.patchUserSettingsRead).toHaveBeenCalledWith(expect.objectContaining({
				body: {frontend_settings: {planner: {slot_minutes: 15}}},
				headers: {'Content-Type': 'application/merge-patch+json'},
			}))
			expect(refetch).toHaveBeenCalledWith({queryKey: ['account', 'current']})
			expect(pendingChanges.value).toBe(0)
		})

		it('sends queued settings before a newer settings change made online', async () => {
			const client = seed()
			goOffline()
			await changeFrontendSettings(client, {planner: {slot_minutes: 15}})
			vi.restoreAllMocks()
			const bodies: unknown[] = []
			sdk.patchUserSettingsRead.mockImplementation(async ({body}: {body: unknown}) => {
				bodies.push(body)
				return {data: {}, response: {status: 200}}
			})

			await changeFrontendSettings(client, {planner: {slot_minutes: 60}})

			expect(bodies).toEqual([
				{frontend_settings: {planner: {slot_minutes: 15}}},
				{frontend_settings: {planner: {slot_minutes: 60}}},
			])
			expect(pendingChanges.value).toBe(0)
		})

		it('keeps settings queued while the server cannot be reached', async () => {
			const client = seed()
			goOffline()
			await changeFrontendSettings(client, {sidebar_width: 250})
			vi.restoreAllMocks()
			sdk.patchUserSettingsRead.mockRejectedValue(new TypeError('Failed to fetch'))

			await flushOutbox(client)

			expect(pendingChanges.value).toBe(1)
		})

		it('drops settings the server refuses, tells the user and reads the account back', async () => {
			const client = seed()
			goOffline()
			await changeFrontendSettings(client, {sidebar_width: 250})
			vi.restoreAllMocks()
			sdk.patchUserSettingsRead.mockResolvedValue({
				error: new ApiError({status: 400, detail: 'Invalid'}),
				response: {status: 400},
			})
			const refetch = vi.spyOn(client, 'invalidateQueries')

			await flushOutbox(client)

			expect(message.error).toHaveBeenCalledTimes(1)
			expect(refetch).toHaveBeenCalledWith({queryKey: ['account', 'current']})
			expect(pendingChanges.value).toBe(0)
		})

		it('does not send another account\'s settings', async () => {
			const client = seed()
			goOffline()
			await changeFrontendSettings(client, {sidebar_width: 250})
			vi.restoreAllMocks()
			owner.current = 'api:2'

			await flushOutbox(client)

			expect(sdk.patchUserSettingsRead).not.toHaveBeenCalled()
			expect(pendingChanges.value).toBe(1)
		})
	})
})
