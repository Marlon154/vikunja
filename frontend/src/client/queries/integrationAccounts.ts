import {
	keepPreviousData,
	queryOptions,
	useMutation,
	type QueryClient,
} from '@tanstack/vue-query'
import {
	integrationAccountsCalendars,
	integrationAccountsCreate,
	integrationAccountsDelete,
	integrationAccountsImport,
	integrationAccountsIssues,
	integrationAccountsList,
	integrationAccountsRepositories,
	integrationAccountsUpdate,
} from '@/client/generated'
import type {
	IntegrationAccount,
	IntegrationAccountWritable,
	IntegrationCalendar,
	IntegrationIssue,
} from '@/client/generated'
import {i18n} from '@/i18n'
import {contextMutationOptions} from './contextMutation'
import {fetchAllPages} from './fetchAllPages'
import {kanbanKeys} from './kanban'
import {
	removeFromPages,
	toPaginated,
	type Paginated,
} from './pagination'
import {projectIntegrationKeys} from './projectIntegrations'
import {projectKeys} from './projects'
import {useSecretMutation} from './secretMutation'
import {taskKeys} from './tasks'

export type AccountProvider = 'github' | 'gitea' | 'caldav'

export type IntegrationIssueFilter = {
	page: number,
	project?: number,
	q?: string,
	repository?: string,
	owner?: string,
}

export const integrationAccountKeys = {
	all: ['integration-accounts'] as const,
	lists: ['integration-accounts', 'list'] as const,
	list: (page: number) => [...integrationAccountKeys.lists, page] as const,
	complete: ['integration-accounts', 'complete'] as const,
	// Everything which was read with the credential of the account.
	external: (id: number) => ['integration-accounts', 'external', id] as const,
	calendars: (id: number) => [...integrationAccountKeys.external(id), 'calendars'] as const,
	repositories: (id: number) => [...integrationAccountKeys.external(id), 'repositories'] as const,
	issues: (id: number) => [...integrationAccountKeys.external(id), 'issues'] as const,
	issueList: (id: number, filter: IntegrationIssueFilter) => [...integrationAccountKeys.issues(id), filter] as const,
}

export function integrationAccountsQuery(page = 1) {
	return queryOptions({
		queryKey: integrationAccountKeys.list(page),
		queryFn: async ({signal}): Promise<Paginated<IntegrationAccount>> => {
			const {data} = await integrationAccountsList({
				query: {page},
				signal,
			})
			return toPaginated(data, page)
		},
		placeholderData: keepPreviousData,
	})
}

export function allIntegrationAccountsQuery() {
	return queryOptions({
		queryKey: integrationAccountKeys.complete,
		queryFn: ({signal}) => fetchAllPages(async page => (await integrationAccountsList({
			query: {page},
			signal,
		})).data),
	})
}

// All of these ask another service. Trying again uses up its request limit, or the attempts it allows with a wrong
// password. The page shows their errors.

export function integrationCalendarsQuery(id: number) {
	return queryOptions({
		queryKey: integrationAccountKeys.calendars(id),
		queryFn: async ({signal}): Promise<IntegrationCalendar[]> => {
			const {data} = await integrationAccountsCalendars({
				path: {account: id},
				signal,
			})
			return data.calendars ?? []
		},
		retry: false,
		meta: {
			handlesError: true,
			persist: false,
		},
	})
}

export function integrationRepositoriesQuery(id: number) {
	return queryOptions({
		queryKey: integrationAccountKeys.repositories(id),
		queryFn: async ({signal}): Promise<string[]> => {
			const {data} = await integrationAccountsRepositories({
				path: {account: id},
				signal,
			})
			return data.repositories ?? []
		},
		retry: false,
		meta: {
			handlesError: true,
			persist: false,
		},
	})
}

export function integrationIssuesQuery(id: number, filter: IntegrationIssueFilter) {
	return queryOptions({
		queryKey: integrationAccountKeys.issueList(id, filter),
		queryFn: async ({signal}): Promise<Paginated<IntegrationIssue>> => {
			const {data} = await integrationAccountsIssues({
				path: {account: id},
				query: filter,
				signal,
			})
			return toPaginated(data, filter.page)
		},
		placeholderData: (previous, previousQuery) => previousQuery?.queryKey[2] === id ? previous : undefined,
		// Deleting a task or an integration changes which issues are imported.
		staleTime: 0,
		retry: false,
		meta: {
			handlesError: true,
			persist: false,
		},
	})
}

function invalidateAccounts(client: QueryClient) {
	return Promise.all([
		client.invalidateQueries({queryKey: integrationAccountKeys.lists}),
		client.invalidateQueries({queryKey: integrationAccountKeys.complete}),
		client.invalidateQueries({queryKey: projectIntegrationKeys.all}),
	])
}

type SaveInput = {
	// Creates a new account if empty.
	id?: number,
	body: IntegrationAccountWritable,
}

export function saveIntegrationAccountMutationOptions() {
	return contextMutationOptions({
		mutationFn: async ({id, body}: SaveInput) => (await (id === undefined
			? integrationAccountsCreate({body})
			: integrationAccountsUpdate({
				path: {account: id},
				body,
			}))).data,
		onSuccess: (_data, {id}, client) => {
			if (id !== undefined) {
				client.removeQueries({queryKey: integrationAccountKeys.external(id)})
			}
		},
		// A new token also starts the integrations again which use the account.
		onSettled: (_input, client) => invalidateAccounts(client),
	})
}

export function deleteIntegrationAccountMutationOptions() {
	return contextMutationOptions({
		mutationFn: async (id: number) => (await integrationAccountsDelete({path: {account: id}})).data,
		onSuccess: (_data, id, client) => {
			client.setQueryData<IntegrationAccount[]>(integrationAccountKeys.complete, current =>
				current?.filter(account => account.id !== id))
			removeFromPages<IntegrationAccount>(client, integrationAccountKeys.lists, account => account.id === id)
			client.removeQueries({queryKey: integrationAccountKeys.external(id)})
		},
		onSettled: (_input, client) => invalidateAccounts(client),
		successMessage: () => i18n.global.t('user.settings.integrations.deleteSuccess'),
	})
}

type ImportInput = {
	accountId: number,
	projectId: number,
	issues: IntegrationIssue[],
}

export function importIntegrationIssuesMutationOptions() {
	return contextMutationOptions({
		mutationFn: async ({accountId, projectId, issues}: ImportInput) => (await integrationAccountsImport({
			path: {account: accountId},
			body: {
				project_id: projectId,
				issues: issues.map(({repository, number}) => ({
					repository,
					number,
				})),
			},
		})).data,
		onSettled: ({accountId, projectId}, client) => Promise.all([
			client.invalidateQueries({queryKey: integrationAccountKeys.issues(accountId)}),
			client.invalidateQueries({queryKey: projectIntegrationKeys.project(projectId)}),
			client.invalidateQueries({queryKey: taskKeys.all}),
			client.invalidateQueries({queryKey: kanbanKeys.all}),
			client.invalidateQueries({queryKey: projectKeys.progressAll}),
		]),
		// The page shows it.
		toastError: () => false,
	})
}

export function useSaveIntegrationAccountMutation() { return useSecretMutation(saveIntegrationAccountMutationOptions()) }
export function useDeleteIntegrationAccountMutation() { return useMutation(deleteIntegrationAccountMutationOptions()) }
export function useImportIntegrationIssuesMutation() { return useMutation(importIntegrationIssuesMutationOptions()) }
