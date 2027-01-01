import {beforeEach, describe, expect, it, vi} from 'vitest'
import {QueryClient, QueryObserver} from '@tanstack/vue-query'

const sdk = vi.hoisted(() => ({
	patchTasksRead: vi.fn(),
	projectsCreate: vi.fn(),
	projectsProgressList: vi.fn(),
	projectsUpdate: vi.fn(),
	tasksCreate: vi.fn(),
	tasksDelete: vi.fn(),
}))

vi.mock('@/client/generated', () => sdk)
vi.mock('@/message', () => ({success: vi.fn(), error: vi.fn()}))

import {projectProgressQuery} from './projectProgress'
import {
	createProjectDraft,
	createProjectMutationOptions,
	normalizeProject,
	projectKeys,
	updateProjectMutationOptions,
} from './projects'
import {
	createTaskMutationOptions,
	deleteTaskMutationOptions,
	updateTaskMutationOptions,
} from './taskMutations'

beforeEach(() => {
	vi.resetAllMocks()
	sdk.projectsProgressList.mockResolvedValue({data: {items: [{project_id: 3, total_tasks: 2}], total_pages: 1}})
})

describe('projectProgressQuery', () => {
	it('asks for each readable project once and fills in the counts', async () => {
		const client = new QueryClient()
		const progress = await client.fetchQuery(projectProgressQuery([7, 3, 7, -1]))

		expect(sdk.projectsProgressList).toHaveBeenCalledOnce()
		expect(sdk.projectsProgressList.mock.calls[0][0].query).toEqual({page: 1, project_ids: [3, 7]})
		expect(progress).toEqual([{
			project_id: 3,
			total_tasks: 2,
			done_tasks: 0,
			overdue_tasks: 0,
			open_duration: 0,
		}])
	})

	it('shares the cache between callers that pass the ids in another order', () => {
		expect(projectProgressQuery([7, 3]).queryKey).toEqual(projectProgressQuery([3, 7]).queryKey)
	})

	it('does not ask for every project when the list of ids is empty', () => {
		expect(projectProgressQuery([]).enabled).toBe(false)
		expect(projectProgressQuery([-2]).enabled).toBe(false)
		expect(projectProgressQuery().enabled).toBe(true)
	})
})

describe('invalidation', () => {
	async function mounted() {
		const client = new QueryClient()
		const {queryKey, queryFn} = projectProgressQuery([3])
		const unsubscribe = new QueryObserver(client, {queryKey, queryFn}).subscribe(() => {})
		await vi.waitFor(() => expect(client.getQueryData(queryKey)).toBeDefined())
		sdk.projectsProgressList.mockClear()
		return {client, unsubscribe}
	}

	// Moving a task to another project is an update too.
	it.each([
		['created', () => {
			sdk.tasksCreate.mockResolvedValue({data: {id: 1, project_id: 3}})
			return [createTaskMutationOptions(), {project_id: 3, title: 'new'}]
		}],
		['completed', () => {
			sdk.patchTasksRead.mockResolvedValue({data: {id: 1, project_id: 3, done: true}})
			return [updateTaskMutationOptions(), {id: 1, done: true}]
		}],
		['moved', () => {
			sdk.patchTasksRead.mockResolvedValue({data: {id: 1, project_id: 4}})
			return [updateTaskMutationOptions(), {id: 1, project_id: 4}]
		}],
		['deleted', () => {
			sdk.tasksDelete.mockResolvedValue({})
			return [deleteTaskMutationOptions(), 1]
		}],
	])('refetches shown progress after a task was %s', async (_change, prepare) => {
		const {client, unsubscribe} = await mounted()
		const [options, input] = prepare()
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		await client.getMutationCache().build(client, options as any).execute(input as any)
		expect(sdk.projectsProgressList).toHaveBeenCalledOnce()
		unsubscribe()
	})

	it('refetches after a project was created or archived, but not renamed', async () => {
		const {client, unsubscribe} = await mounted()
		const project = normalizeProject({id: 3, title: 'Project', position: 1})
		client.setQueryData(projectKeys.detail(3), project)

		sdk.projectsUpdate.mockResolvedValue({data: {...project, title: 'Renamed'}})
		await client.getMutationCache().build(client, updateProjectMutationOptions())
			.execute({...createProjectDraft(project), id: 3, title: 'Renamed'})
		expect(sdk.projectsProgressList).not.toHaveBeenCalled()

		sdk.projectsUpdate.mockResolvedValue({data: {...project, is_archived: true}})
		await client.getMutationCache().build(client, updateProjectMutationOptions())
			.execute({...createProjectDraft(project), id: 3, is_archived: true})
		expect(sdk.projectsProgressList).toHaveBeenCalledOnce()

		sdk.projectsCreate.mockResolvedValue({data: {id: 5, title: 'New'}})
		await client.getMutationCache().build(client, createProjectMutationOptions()).execute({title: 'New'})
		expect(sdk.projectsProgressList).toHaveBeenCalledTimes(2)
		unsubscribe()
	})
})
