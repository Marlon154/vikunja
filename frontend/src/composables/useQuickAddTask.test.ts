import {beforeEach, describe, expect, it, vi} from 'vitest'
import {defineComponent} from 'vue'
import {mount} from '@vue/test-utils'
import {createPinia} from 'pinia'
import {QueryClient, VueQueryPlugin} from '@tanstack/vue-query'

const sdk = vi.hoisted(() => ({
	tasksCreate: vi.fn(),
	tasksBulkCreate: vi.fn(),
	labelsList: vi.fn(),
	labelsCreate: vi.fn(),
	taskLabelsCreate: vi.fn(),
	taskAssigneesCreate: vi.fn(),
	projectsUsersSearch: vi.fn(),
	projectsList: vi.fn(),
	tasksList: vi.fn(),
	tasksRelationsCreate: vi.fn(),
}))
vi.mock('@/client/generated', () => sdk)
vi.mock('@/message', () => ({
	error: vi.fn(),
	success: vi.fn(),
	translatedError: (key: string) => new Error(key),
}))
vi.mock('vue-router', async importOriginal => ({
	...(await importOriginal<typeof import('vue-router')>()),
	useRouter: () => ({currentRoute: {value: {params: {}}}}),
}))

import {error} from '@/message'
import {useQuickAddTask} from './useQuickAddTask'

function quickAdd() {
	let actions!: ReturnType<typeof useQuickAddTask>
	const queryClient = new QueryClient()
	mount(defineComponent({
		setup() {
			actions = useQuickAddTask()
			return () => null
		},
	}), {global: {plugins: [createPinia(), [VueQueryPlugin, {queryClient}]]}})
	return actions
}

describe('useQuickAddTask', () => {
	beforeEach(() => {
		vi.mocked(error).mockClear()
		Object.values(sdk).forEach(mock => mock.mockReset())
		sdk.labelsList.mockResolvedValue({data: {items: [], total_pages: 1}})
		sdk.projectsUsersSearch.mockResolvedValue({data: {items: []}})
		sdk.projectsList.mockResolvedValue({data: {items: [], total_pages: 1}})
		sdk.taskAssigneesCreate.mockResolvedValue({data: {}})
	})

	it('strips a matched assignee from the created title', async () => {
		sdk.projectsUsersSearch.mockResolvedValue({data: {items: [{id: 3, username: 'jane'}]}})
		sdk.tasksCreate.mockResolvedValue({data: {id: 7, title: 'Buy milk', project_id: 1}})

		await quickAdd().createNewTask({title: 'Buy milk @jane', project_id: 1})

		expect(sdk.tasksCreate).toHaveBeenCalledWith(expect.objectContaining({
			body: expect.objectContaining({title: 'Buy milk'}),
		}))
	})

	describe('relations', () => {
		const titles = () => sdk.tasksBulkCreate.mock.calls[0][0].body.tasks.map(({title}: {title: string}) => title)

		beforeEach(() => {
			sdk.tasksList.mockResolvedValue({data: {items: [], total_pages: 1}})
			sdk.tasksRelationsCreate.mockResolvedValue({data: {}})
		})

		it('relates the new task to the open one of that name in its project', async () => {
			sdk.tasksList.mockResolvedValue({data: {items: [
				{id: 1, title: 'Buy paint', project_id: 1, done: true},
				{id: 2, title: 'Buy paint', project_id: 9},
				{id: 3, title: 'buy paint', project_id: 1},
				{id: 4, title: 'Buy paint rollers', project_id: 1},
			]}})
			sdk.tasksCreate.mockResolvedValue({data: {id: 7, title: 'Paint', project_id: 1}})

			await quickAdd().createNewTask({title: 'Paint after:"Buy paint" tomorrow', project_id: 1})

			expect(sdk.tasksCreate.mock.calls[0][0].body.title).toBe('Paint')
			expect(sdk.tasksRelationsCreate).toHaveBeenCalledExactlyOnceWith({
				path: {task: 7},
				body: {other_task_id: 3, relation_kind: 'follows'},
			})
		})

		it('leaves a name no task has in the title', async () => {
			sdk.tasksCreate.mockResolvedValue({data: {id: 7, title: 'Call', project_id: 1}})

			await quickAdd().createNewTask({title: 'Call after:5pm Anna', project_id: 1})

			expect(sdk.tasksCreate.mock.calls[0][0].body.title).toBe('Call Anna after:5pm')
			expect(sdk.tasksRelationsCreate).not.toHaveBeenCalled()
		})

		it('finds a task from another line of the same input', async () => {
			sdk.tasksBulkCreate.mockResolvedValue({data: {tasks: [
				{id: 7, project_id: 1},
				{id: 8, project_id: 1},
			]}})

			await quickAdd().createNewTasksBulk([
				{title: 'Paint after:"Buy paint"', project_id: 1},
				{title: 'Buy paint tomorrow', project_id: 1},
			])

			expect(titles()).toEqual(['Paint', 'Buy paint'])
			expect(sdk.tasksRelationsCreate).toHaveBeenCalledExactlyOnceWith({
				path: {task: 7},
				body: {other_task_id: 8, relation_kind: 'follows'},
			})
		})

		it('keeps the created task when the relation fails', async () => {
			sdk.tasksList.mockResolvedValue({data: {items: [{id: 3, title: 'Plan', project_id: 1}]}})
			sdk.tasksCreate.mockResolvedValue({data: {id: 7, title: 'Paint', project_id: 1}})
			sdk.tasksRelationsCreate.mockRejectedValue({status: 403})

			await expect(quickAdd().createNewTask({title: 'Paint under:Plan', project_id: 1}))
				.resolves.toMatchObject({id: 7})
			expect(error).toHaveBeenCalledTimes(1)
		})
	})

	it('keeps the created task when its label cannot be created', async () => {
		sdk.tasksCreate.mockResolvedValue({data: {id: 7, title: 'Buy milk', project_id: 1}})
		sdk.labelsCreate.mockRejectedValue({status: 500})

		const task = await quickAdd().createNewTask({title: 'Buy milk *Urgent', project_id: 1})

		expect(task).toMatchObject({id: 7, title: 'Buy milk'})
		expect(task.labels).toEqual([])
		expect(sdk.taskLabelsCreate).not.toHaveBeenCalled()
		expect(error).toHaveBeenCalledTimes(1)
		expect(error).toHaveBeenCalledWith({message: expect.stringContaining('Urgent')})
	})

	it('creates no label when the whole title is magic', async () => {
		sdk.tasksCreate.mockResolvedValue({data: {id: 7, title: '*Urgent', project_id: 1}})

		const task = await quickAdd().createNewTask({title: '*Urgent', project_id: 1})

		expect(sdk.tasksCreate).toHaveBeenCalledWith(expect.objectContaining({
			body: expect.objectContaining({title: '*Urgent'}),
		}))
		expect(task).toMatchObject({id: 7, title: '*Urgent'})
		expect(sdk.labelsCreate).not.toHaveBeenCalled()
		expect(sdk.taskLabelsCreate).not.toHaveBeenCalled()
	})

	it('keeps a title that is only a project prefix in the input project', async () => {
		sdk.projectsList.mockResolvedValue({data: {items: [{id: 42, title: 'Other'}], total_pages: 1}})
		sdk.tasksCreate.mockResolvedValue({data: {id: 7, title: '+Other', project_id: 1}})

		await quickAdd().createNewTask({title: '+Other', project_id: 1})

		expect(sdk.tasksCreate).toHaveBeenCalledWith(expect.objectContaining({
			body: expect.objectContaining({title: '+Other', project_id: 1}),
		}))
		expect(sdk.projectsUsersSearch).not.toHaveBeenCalled()
		expect(sdk.labelsCreate).not.toHaveBeenCalled()
		expect(sdk.taskLabelsCreate).not.toHaveBeenCalled()
	})

	it('does not toast per task when the same label create keeps failing in a bulk add', async () => {
		sdk.tasksBulkCreate.mockResolvedValue({
			data: {
				tasks: [
					{id: 7, project_id: 1},
					{id: 8, project_id: 1},
					{id: 9, project_id: 1},
				],
			},
		})
		sdk.labelsCreate.mockRejectedValue({status: 500})

		const result = await quickAdd().createNewTasksBulk([
			{title: 'One *Urgent', project_id: 1},
			{title: 'Two *Urgent', project_id: 1},
			{title: 'Three *Urgent', project_id: 1},
		])

		expect(result.tasks).toHaveLength(3)
		expect(sdk.taskLabelsCreate).not.toHaveBeenCalled()
		expect(error).not.toHaveBeenCalled()
	})

	it('reports a failed label write on a bulk create without failing the create', async () => {
		sdk.labelsList.mockResolvedValue({data: {items: [{id: 9, title: 'Urgent'}], total_pages: 1}})
		sdk.tasksBulkCreate.mockResolvedValue({data: {tasks: [{id: 7, title: 'Buy milk', project_id: 1}]}})
		sdk.taskLabelsCreate.mockRejectedValue({status: 500})

		const result = await quickAdd().createNewTasksBulk([{title: 'Buy milk *Urgent', project_id: 1}])

		expect(result.error).toBeNull()
		expect(result.tasks[0]).toMatchObject({id: 7, title: 'Buy milk'})
		expect(sdk.labelsCreate).not.toHaveBeenCalled()
		expect(error).toHaveBeenCalledTimes(1)
	})
})
