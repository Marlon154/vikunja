import {
	keepPreviousData,
	queryOptions,
	useMutation,
} from '@tanstack/vue-query'
import {
	integrationsCallback,
	projectIntegrationsConnect,
	projectIntegrationsCreate,
	projectIntegrationsDelete,
	projectIntegrationsList,
	projectIntegrationsSync,
	projectIntegrationsUpdate,
} from '@/client/generated'
import type {
	ProjectIntegration,
	ProjectIntegrationWritable,
} from '@/client/generated'
import {parseDateOrNull} from '@/helpers/parseDateOrNull'
import {i18n} from '@/i18n'
import {assertClientRequestContext} from '@/client/requestContext'
import {contextMutationOptions} from './contextMutation'
import {fetchAllPages} from './fetchAllPages'
import {kanbanKeys} from './kanban'
import {
	removeFromPages,
	toPaginated,
	type Paginated,
} from './pagination'
import {projectKeys} from './projects'
import {useSecretMutation} from './secretMutation'
import {taskKeys} from './tasks'

const SYNC_POLL_INTERVAL = 5000

// The config is untyped in the API because every provider defines its own.
export type IssuesConfig = {
	repository: string,
	labels?: string[],
	assignee?: string,
	include_pull_requests?: boolean,
}

export type CaldavConfig = {
	url: string,
	username: string,
	import_events: boolean,
	import_tasks: boolean,
	days_ahead?: number,
	include_private?: boolean,
}

export type OutlookConfig = {
	days_ahead?: number,
	include_private?: boolean,
}

export type IntegrationProvider = 'github' | 'gitea' | 'outlook' | 'caldav'

export const projectIntegrationKeys = {
	all: ['project-integrations'] as const,
	project: (projectId: number) => ['project-integrations', 'list', projectId] as const,
	list: (projectId: number, page: number) => [...projectIntegrationKeys.project(projectId), page] as const,
	complete: (projectId: number) => ['project-integrations', 'complete', projectId] as const,
}

// The server moves next_sync_at into the future once a sync is done.
export function isSyncPending(integration: ProjectIntegration): boolean {
	const nextSync = parseDateOrNull(integration.next_sync_at)
	return !integration.disabled && nextSync !== null && nextSync.getTime() <= Date.now()
}

export function projectIntegrationsQuery(projectId: number, page: number) {
	return queryOptions({
		queryKey: projectIntegrationKeys.list(projectId, page),
		queryFn: async ({signal}): Promise<Paginated<ProjectIntegration>> => {
			const {data} = await projectIntegrationsList({
				path: {project: projectId},
				query: {page},
				signal,
			})
			return toPaginated(data, page)
		},
		// Syncs change the result without the user doing anything.
		staleTime: 0,
		placeholderData: keepPreviousData,
		refetchInterval: ({state}) => state.data?.items.some(isSyncPending) ? SYNC_POLL_INTERVAL : false,
	})
}

export function allProjectIntegrationsQuery(projectId: number) {
	return queryOptions({
		queryKey: projectIntegrationKeys.complete(projectId),
		queryFn: ({signal}) => fetchAllPages(async page => (await projectIntegrationsList({
			path: {project: projectId},
			query: {page},
			signal,
		})).data),
		// Other members of the project can change them too.
		staleTime: 0,
	})
}

type SaveInput = {
	projectId: number,
	// Creates a new integration if empty.
	id?: number,
	body: ProjectIntegrationWritable,
}

export function saveProjectIntegrationMutationOptions() {
	return contextMutationOptions({
		mutationFn: async ({projectId, id, body}: SaveInput) => (await (id === undefined
			? projectIntegrationsCreate({
				path: {project: projectId},
				body,
			})
			: projectIntegrationsUpdate({
				path: {
					project: projectId,
					integration: id,
				},
				body,
			}))).data,
		onSettled: ({projectId}, client) =>
			client.invalidateQueries({queryKey: projectIntegrationKeys.project(projectId)}),
	})
}

type AddCalendarsInput = {
	projectId: number,
	accountId: number,
	configs: CaldavConfig[],
}

export function addCalendarsMutationOptions() {
	return contextMutationOptions({
		mutationFn: async ({projectId, accountId, configs}: AddCalendarsInput, {request}) => {
			for (const config of configs) {
				assertClientRequestContext(request)
				await projectIntegrationsCreate({
					path: {project: projectId},
					body: {
						provider: 'caldav',
						account_id: accountId,
						config,
					},
				})
			}
		},
		// Some of them can be saved even if it fails.
		onSettled: ({projectId}, client) => Promise.all([
			client.invalidateQueries({queryKey: projectIntegrationKeys.project(projectId)}),
			client.invalidateQueries({queryKey: projectIntegrationKeys.complete(projectId)}),
		]),
		// The page shows it.
		toastError: () => false,
	})
}

export function deleteProjectIntegrationMutationOptions() {
	return contextMutationOptions({
		mutationFn: async ({projectId, id}: {projectId: number, id: number}) => (await projectIntegrationsDelete({
			path: {
				project: projectId,
				integration: id,
			},
		})).data,
		onSuccess: (_data, {projectId, id}, client) => removeFromPages<ProjectIntegration>(
			client,
			projectIntegrationKeys.project(projectId),
			integration => integration.id === id,
		),
		onSettled: ({projectId}, client) =>
			client.invalidateQueries({queryKey: projectIntegrationKeys.project(projectId)}),
		successMessage: () => i18n.global.t('project.integrations.deleteSuccess'),
	})
}

export function syncProjectIntegrationMutationOptions() {
	return contextMutationOptions({
		mutationFn: async ({projectId, id}: {projectId: number, id: number}) => (await projectIntegrationsSync({
			path: {
				project: projectId,
				integration: id,
			},
		})).data,
		onSettled: ({projectId}, client) =>
			client.invalidateQueries({queryKey: projectIntegrationKeys.project(projectId)}),
	})
}

export function connectProjectIntegrationMutationOptions() {
	return contextMutationOptions({
		mutationFn: async ({projectId, id}: {projectId: number, id: number}) => (await projectIntegrationsConnect({
			path: {
				project: projectId,
				integration: id,
			},
		})).data,
	})
}

export function finishIntegrationConnectMutationOptions() {
	return contextMutationOptions({
		mutationFn: async (body: {code: string, state: string}) => (await integrationsCallback({body})).data,
		onSuccess: ({project_id}, _input, client) => {
			if (project_id !== undefined) {
				client.invalidateQueries({queryKey: projectIntegrationKeys.project(project_id)})
			}
		},
		// The page shows it.
		toastError: () => false,
	})
}

// A sync can change any task and bucket, so unlike after a task mutation, boards are fetched again.
export function projectIntegrationSyncedMutationOptions() {
	return contextMutationOptions({
		mutationFn: async () => undefined,
		onSettled: (_input, client) => Promise.all([
			client.invalidateQueries({queryKey: taskKeys.all}),
			client.invalidateQueries({queryKey: kanbanKeys.all}),
			client.invalidateQueries({queryKey: projectKeys.progressAll}),
		]),
	})
}

export function useSaveProjectIntegrationMutation() { return useSecretMutation(saveProjectIntegrationMutationOptions()) }
export function useAddCalendarsMutation() { return useMutation(addCalendarsMutationOptions()) }
export function useConnectProjectIntegrationMutation() { return useSecretMutation(connectProjectIntegrationMutationOptions()) }
export function useFinishIntegrationConnectMutation() { return useSecretMutation(finishIntegrationConnectMutationOptions()) }
export function useDeleteProjectIntegrationMutation() { return useMutation(deleteProjectIntegrationMutationOptions()) }
export function useSyncProjectIntegrationMutation() { return useMutation(syncProjectIntegrationMutationOptions()) }
export function useProjectIntegrationSyncedMutation() { return useMutation(projectIntegrationSyncedMutationOptions()) }
