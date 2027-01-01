import {it, expect, vi, beforeEach} from 'vitest'
import {QueryClient, QueryObserver} from '@tanstack/vue-query'
import {
	addCalendarsMutationOptions,
	allProjectIntegrationsQuery,
	deleteProjectIntegrationMutationOptions,
	isSyncPending,
	projectIntegrationKeys,
	projectIntegrationsQuery,
	projectIntegrationSyncedMutationOptions,
	saveProjectIntegrationMutationOptions,
} from './projectIntegrations'
import {kanbanKeys} from './kanban'
import {taskKeys} from './tasks'
const sdk = vi.hoisted(() => ({
	projectIntegrationsList: vi.fn(),
	projectIntegrationsCreate: vi.fn(),
	projectIntegrationsUpdate: vi.fn(),
	projectIntegrationsDelete: vi.fn(),
	projectIntegrationsSync: vi.fn(),
}))
vi.mock('@/client/generated', async importOriginal => ({...await importOriginal<object>(), ...sdk}))
vi.mock('@/message', () => ({success: vi.fn(), error: vi.fn()}))
beforeEach(() => vi.clearAllMocks())

const PAST = '2020-01-01T00:00:00Z'
const FUTURE = '2999-01-01T00:00:00Z'

function page(items: object[]) {
	return {
		items,
		page: 1,
		per_page: 50,
		total: items.length,
		total_pages: 1,
	}
}

it('treats only enabled integrations which are due as syncing', () => {
	const base = {provider: 'github'}
	expect(isSyncPending({...base, next_sync_at: PAST})).toBe(true)
	expect(isSyncPending({...base, next_sync_at: FUTURE})).toBe(false)
	expect(isSyncPending({...base, next_sync_at: PAST, disabled: true})).toBe(false)
	// Paused until someone enters a new token.
	expect(isSyncPending({...base, last_error: 'auth_failed'})).toBe(false)
	expect(isSyncPending({...base, next_sync_at: '0001-01-01T00:00:00Z'})).toBe(false)
})

it('refreshes the list until a running sync is done', async () => {
	vi.useFakeTimers()
	const client = new QueryClient()
	sdk.projectIntegrationsList
		.mockResolvedValueOnce({data: page([{id: 1, next_sync_at: PAST}])})
		.mockResolvedValue({data: page([{id: 1, next_sync_at: FUTURE}])})
	const unsubscribe = new QueryObserver(client, {
		...projectIntegrationsQuery(7, 1),
		enabled: true,
	}).subscribe(() => {})
	try {
		await vi.advanceTimersByTimeAsync(0)
		expect(sdk.projectIntegrationsList).toHaveBeenCalledTimes(1)
		await vi.advanceTimersByTimeAsync(5000)
		expect(sdk.projectIntegrationsList).toHaveBeenCalledTimes(2)
		await vi.advanceTimersByTimeAsync(60_000)
		expect(sdk.projectIntegrationsList).toHaveBeenCalledTimes(2)
	} finally {
		unsubscribe()
		vi.useRealTimers()
	}
})

it('creates without and updates with an id', async () => {
	const client = new QueryClient()
	const body = {
		provider: 'github',
		credential: 'token',
	}
	sdk.projectIntegrationsCreate.mockResolvedValue({data: {id: 1}})
	sdk.projectIntegrationsUpdate.mockResolvedValue({data: {id: 1}})
	const save = (id?: number) => client.getMutationCache().build(client, saveProjectIntegrationMutationOptions()).execute({
		projectId: 7,
		id,
		body,
	})
	await save()
	expect(sdk.projectIntegrationsCreate).toHaveBeenCalledWith({
		path: {project: 7},
		body,
	})
	expect(sdk.projectIntegrationsUpdate).not.toHaveBeenCalled()
	await save(1)
	expect(sdk.projectIntegrationsUpdate).toHaveBeenCalledWith({
		path: {
			project: 7,
			integration: 1,
		},
		body,
	})
	expect(sdk.projectIntegrationsCreate).toHaveBeenCalledTimes(1)
})

it('reads all pages to know which calendars a project has', async () => {
	sdk.projectIntegrationsList.mockImplementation(async ({query}: {query: {page: number}}) => ({
		data: {
			...page([{id: query.page}]),
			total_pages: 2,
		},
	}))
	expect(await new QueryClient().fetchQuery(allProjectIntegrationsQuery(7))).toEqual([{id: 1}, {id: 2}])
})

it('adds calendars one after another and shows the ones from before an error', async () => {
	const client = new QueryClient()
	const keys = [projectIntegrationKeys.list(7, 1), projectIntegrationKeys.complete(7)]
	const other = projectIntegrationKeys.complete(8)
	for (const key of [...keys, other]) client.setQueryData(key, [])
	const configs = ['a', 'b', 'c'].map(name => ({
		url: `https://cloud.example.com/${name}/`,
		username: 'alice',
		import_events: true,
		import_tasks: true,
	}))
	sdk.projectIntegrationsCreate
		.mockResolvedValueOnce({data: {id: 1}})
		.mockRejectedValueOnce(new Error('offline'))

	await expect(client.getMutationCache().build(client, addCalendarsMutationOptions()).execute({
		projectId: 7,
		accountId: 3,
		configs,
	})).rejects.toThrow('offline')

	expect(sdk.projectIntegrationsCreate.mock.calls.map(([call]) => call)).toEqual(configs.slice(0, 2).map(config => ({
		path: {project: 7},
		body: {
			provider: 'caldav',
			account_id: 3,
			config,
		},
	})))
	expect(keys.map(key => client.getQueryState(key)?.isInvalidated)).toEqual([true, true])
	expect(client.getQueryState(other)?.isInvalidated).toBe(false)
})

it('removes a deleted integration from its project only', async () => {
	const client = new QueryClient()
	client.setQueryData(projectIntegrationKeys.list(7, 1), page([{id: 1}, {id: 2}]))
	client.setQueryData(projectIntegrationKeys.list(8, 1), page([{id: 1}]))
	sdk.projectIntegrationsDelete.mockResolvedValue({})
	await client.getMutationCache().build(client, deleteProjectIntegrationMutationOptions()).execute({
		projectId: 7,
		id: 1,
	})
	expect(client.getQueryData(projectIntegrationKeys.list(7, 1))).toMatchObject({items: [{id: 2}], total: 1})
	expect(client.getQueryData(projectIntegrationKeys.list(8, 1))).toMatchObject({items: [{id: 1}], total: 1})
})

it('refreshes tasks and boards after a sync', async () => {
	const client = new QueryClient()
	const keys = [taskKeys.list({project: 7}), kanbanKeys.board(7, 1)]
	keys.forEach(key => client.setQueryData(key, {}))
	await client.getMutationCache().build(client, projectIntegrationSyncedMutationOptions()).execute(undefined)
	expect(keys.map(key => client.getQueryState(key)?.isInvalidated)).toEqual([true, true])
})
