import {beforeEach, expect, it, vi} from 'vitest'
import {QueryClient} from '@tanstack/vue-query'
import {
	deleteIntegrationAccountMutationOptions,
	importIntegrationIssuesMutationOptions,
	integrationAccountKeys,
	integrationCalendarsQuery,
	integrationIssuesQuery,
	saveIntegrationAccountMutationOptions,
} from './integrationAccounts'
import {kanbanKeys} from './kanban'
import {projectIntegrationKeys} from './projectIntegrations'
import {taskKeys} from './tasks'
import {error} from '@/message'

const sdk = vi.hoisted(() => ({
	integrationAccountsCalendars: vi.fn(),
	integrationAccountsCreate: vi.fn(),
	integrationAccountsDelete: vi.fn(),
	integrationAccountsImport: vi.fn(),
	integrationAccountsIssues: vi.fn(),
	integrationAccountsUpdate: vi.fn(),
}))
vi.mock('@/client/generated', async importOriginal => ({...await importOriginal<object>(), ...sdk}))
vi.mock('@/message', () => ({
	success: vi.fn(),
	error: vi.fn(),
}))
beforeEach(() => vi.clearAllMocks())

const issue = {
	id: 'gitea.example.com#7',
	repository: 'https://gitea.example.com/me/garden',
	number: 3,
	title: 'Water the plants',
}

function page(items: object[]) {
	return {
		items,
		page: 1,
		per_page: 30,
		total: items.length,
		total_pages: 1,
	}
}

function isInvalidated(client: QueryClient, key: readonly unknown[]) {
	return client.getQueryState(key)?.isInvalidated
}

it('asks for the issues once, because the service limits the requests', async () => {
	const client = new QueryClient({defaultOptions: {queries: {retry: 3}}})
	const filter = {
		page: 2,
		project: 7,
		owner: 'me',
	}
	sdk.integrationAccountsIssues.mockRejectedValue(new Error('rate limited'))
	await expect(client.fetchQuery(integrationIssuesQuery(1, filter))).rejects.toThrow('rate limited')
	expect(sdk.integrationAccountsIssues).toHaveBeenCalledTimes(1)
	expect(sdk.integrationAccountsIssues).toHaveBeenCalledWith(expect.objectContaining({
		path: {account: 1},
		query: filter,
	}))
})

it('asks for the calendars once, because servers block users after wrong passwords', async () => {
	const client = new QueryClient({defaultOptions: {queries: {retry: 3}}})
	sdk.integrationAccountsCalendars.mockRejectedValue(new Error('auth failed'))
	await expect(client.fetchQuery(integrationCalendarsQuery(1))).rejects.toThrow('auth failed')
	expect(sdk.integrationAccountsCalendars).toHaveBeenCalledTimes(1)
	expect(sdk.integrationAccountsCalendars).toHaveBeenCalledWith(expect.objectContaining({path: {account: 1}}))
})

it('forgets what an old token could read', async () => {
	const client = new QueryClient()
	const changed = integrationAccountKeys.issueList(1, {page: 1})
	const other = integrationAccountKeys.issueList(2, {page: 1})
	const calendars = integrationAccountKeys.calendars(1)
	client.setQueryData(calendars, [])
	client.setQueryData(changed, page([issue]))
	client.setQueryData(other, page([issue]))
	client.setQueryData(projectIntegrationKeys.list(7, 1), page([]))
	sdk.integrationAccountsUpdate.mockResolvedValue({data: {id: 1}})
	await client.getMutationCache().build(client, saveIntegrationAccountMutationOptions()).execute({
		id: 1,
		body: {
			provider: 'gitea',
			credential: 'token',
		},
	})
	expect(sdk.integrationAccountsCreate).not.toHaveBeenCalled()
	expect(client.getQueryData(changed)).toBeUndefined()
	expect(client.getQueryData(calendars)).toBeUndefined()
	expect(client.getQueryData(other)).toBeDefined()
	expect(isInvalidated(client, projectIntegrationKeys.list(7, 1))).toBe(true)
})

it('removes a deleted account', async () => {
	const client = new QueryClient()
	client.setQueryData(integrationAccountKeys.list(1), page([{id: 1}, {id: 2}]))
	client.setQueryData(integrationAccountKeys.complete, [{id: 1}, {id: 2}])
	sdk.integrationAccountsDelete.mockResolvedValue({})
	await client.getMutationCache().build(client, deleteIntegrationAccountMutationOptions()).execute(1)
	expect(client.getQueryData(integrationAccountKeys.list(1))).toMatchObject({
		items: [{id: 2}],
		total: 1,
	})
	expect(client.getQueryData(integrationAccountKeys.complete)).toEqual([{id: 2}])
})

it('imports issues and refreshes what shows them', async () => {
	const client = new QueryClient()
	const keys = [
		integrationAccountKeys.issueList(1, {page: 1}),
		projectIntegrationKeys.list(7, 1),
		taskKeys.list({project: 7}),
		kanbanKeys.board(7, 1),
	]
	keys.forEach(key => client.setQueryData(key, page([])))
	client.setQueryData(integrationAccountKeys.repositories(1), [])
	sdk.integrationAccountsImport.mockResolvedValue({data: {imported: 1}})
	await client.getMutationCache().build(client, importIntegrationIssuesMutationOptions()).execute({
		accountId: 1,
		projectId: 7,
		issues: [issue],
	})
	expect(sdk.integrationAccountsImport).toHaveBeenCalledWith({
		path: {account: 1},
		body: {
			project_id: 7,
			issues: [{
				repository: issue.repository,
				number: 3,
			}],
		},
	})
	expect(keys.map(key => isInvalidated(client, key))).toEqual([true, true, true, true])
	expect(isInvalidated(client, integrationAccountKeys.repositories(1))).toBe(false)
})

it('leaves a failed import to the page', async () => {
	const client = new QueryClient()
	sdk.integrationAccountsImport.mockRejectedValue(new Error('not found'))
	await expect(client.getMutationCache().build(client, importIntegrationIssuesMutationOptions()).execute({
		accountId: 1,
		projectId: 7,
		issues: [issue],
	})).rejects.toThrow('not found')
	expect(error).not.toHaveBeenCalled()
})
