import {beforeEach, describe, expect, it, vi} from 'vitest'
import {defineComponent} from 'vue'
import {mount} from '@vue/test-utils'
import {createPinia} from 'pinia'
import {QueryClient, VueQueryPlugin} from '@tanstack/vue-query'

const network = vi.hoisted(() => ({isOffline: false}))
const sdk = vi.hoisted(() => ({
	tasksCreate: vi.fn(),
	tasksBulkCreate: vi.fn(),
	labelsList: vi.fn(),
	placesList: vi.fn(),
	taskPlacesCreate: vi.fn(),
	userShow: vi.fn(),
	labelsCreate: vi.fn(),
	taskLabelsCreate: vi.fn(),
	taskAssigneesCreate: vi.fn(),
	projectsUsersSearch: vi.fn(),
	projectsList: vi.fn(),
	tasksList: vi.fn(),
	tasksRelationsCreate: vi.fn(),
}))
vi.mock('@/client/generated', () => sdk)
vi.mock('@/client/offline/network', async importOriginal => ({
	...await importOriginal<typeof import('@/client/offline/network')>(),
	isBrowserOffline: () => network.isOffline,
}))
vi.mock('@/message', () => ({
	error: vi.fn(),
	success: vi.fn(),
	translatedError: (key: string) => new Error(key),
}))
vi.mock('vue-router', async importOriginal => ({
	...(await importOriginal<typeof import('vue-router')>()),
	useRouter: () => ({currentRoute: {value: {params: {}}}}),
}))

import {queryClient as sharedClient} from '@/client/queryClient'
import {error} from '@/message'
import {AUTH_TYPES} from '@/constants/auth'
import {useAuthStore} from '@/stores/auth'
import {i18n} from '@/i18n'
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
		sdk.userShow.mockResolvedValue({data: {id: 1}})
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

	describe('places', () => {
		function signIn(type: typeof AUTH_TYPES[keyof typeof AUTH_TYPES] = AUTH_TYPES.USER) {
			const actions = quickAdd()
			const authStore = useAuthStore()
			authStore.setSession({
				id: 1,
				type,
			} as Parameters<typeof authStore.setSession>[0])
			authStore.setAuthenticated(true)
			return actions
		}
		const saved = (...places: [number, string][]) => ({data: {
			items: places.map(([id, title]) => ({
				id,
				title,
				spots: [{
					address: 'Secret street',
					latitude: 52.5,
					longitude: 13.4,
				}],
			})),
			total_pages: 1,
		}})
		const createdTitle = () => sdk.tasksCreate.mock.calls[0][0].body.title

		beforeEach(() => {
			network.isOffline = false
			sharedClient.clear()
			sdk.placesList.mockResolvedValue(saved([1, 'Aldi'], [2, 'Lidl (Nord)'], [3, 'Home'], [4, 'home']))
			sdk.taskPlacesCreate.mockResolvedValue({data: {}})
			sdk.tasksCreate.mockResolvedValue({data: {
				id: 7,
				title: 'Milk',
				project_id: 1,
			}})
		})

		it('adds them once the task exists, each of them once', async () => {
			const task = await signIn().createNewTask({
				title: 'Milk place:"lidl (nord)" place:aldi place:Aldi place:1',
				project_id: 1,
			})

			expect(createdTitle()).toBe('Milk')
			expect(sdk.taskPlacesCreate.mock.calls.map(([request]) => request).sort((a, b) =>
				a.body.place_id - b.body.place_id)).toEqual([
				{
					path: {task: 7},
					body: {place_id: 1},
				},
				{
					path: {task: 7},
					body: {place_id: 2},
				},
			])
			// Nothing about where they are may end up in a task.
			expect(task.places).toEqual([
				{
					id: 1,
					title: 'Aldi',
				},
				{
					id: 2,
					title: 'Lidl (Nord)',
				},
			])
			expect(sdk.placesList).toHaveBeenCalledOnce()
		})

		it('knows the word of every active language and puts unknown names back as typed', async () => {
			sdk.userShow.mockResolvedValue({data: {
				id: 1,
				settings: {language: 'de-DE'},
			}})
			const actions = signIn()
			await vi.waitFor(() => expect(useAuthStore().settings.language).toBe('de-DE'))
			await actions.createNewTask({
				title: 'Milch ort:"Lidl (Nord)" place:Aldi Ort:Rewe',
				project_id: 1,
			})

			expect(createdTitle()).toBe('Milch Ort:Rewe')
			expect(sdk.taskPlacesCreate.mock.calls.map(([{body}]) => body.place_id).sort()).toEqual([1, 2])
		})

		it('leaves unknown and ambiguous names in the title', async () => {
			await signIn().createNewTask({
				title: 'Meeting place:tbd place:Home place:Aldi with Anna',
				project_id: 1,
			})

			expect(createdTitle()).toBe('Meeting with Anna place:tbd place:Home')
			expect(sdk.taskPlacesCreate).toHaveBeenCalledExactlyOnceWith({
				path: {task: 7},
				body: {place_id: 1},
			})
		})

		it('looks again for a place saved somewhere else meanwhile', async () => {
			sdk.placesList.mockResolvedValueOnce(saved([1, 'Aldi']))
			sdk.placesList.mockResolvedValueOnce(saved([1, 'Aldi'], [9, 'Rewe']))

			await signIn().createNewTask({
				title: 'Milk place:Rewe',
				project_id: 1,
			})

			expect(createdTitle()).toBe('Milk')
			expect(sdk.taskPlacesCreate).toHaveBeenCalledExactlyOnceWith({
				path: {task: 7},
				body: {place_id: 9},
			})
		})

		it('creates the task with the name in its title when the places cannot be loaded', async () => {
			sdk.placesList.mockRejectedValue(new Error('nope'))

			await signIn().createNewTask({
				title: 'Milk place:Aldi',
				project_id: 1,
			})

			expect(createdTitle()).toBe('Milk place:Aldi')
			expect(sdk.taskPlacesCreate).not.toHaveBeenCalled()
		})

		it('keeps the created task when a place cannot be added', async () => {
			sdk.taskPlacesCreate.mockRejectedValue(new Error('nope'))

			const task = await signIn().createNewTask({
				title: 'Milk place:Aldi',
				project_id: 1,
			})

			expect(task).toMatchObject({
				id: 7,
				places: [],
			})
			expect(error).toHaveBeenCalledOnce()
		})

		it('adds each line its own places', async () => {
			sdk.tasksBulkCreate.mockResolvedValue({data: {tasks: [
				{
					id: 7,
					project_id: 1,
				},
				{
					id: 8,
					project_id: 1,
				},
			]}})

			const result = await signIn().createNewTasksBulk([
				{
					title: 'Milk place:Aldi',
					project_id: 1,
				},
				{
					title: 'Bread place:2',
					project_id: 1,
				},
			])

			expect(result.tasks.map(task => task?.places)).toEqual([
				[{
					id: 1,
					title: 'Aldi',
				}],
				[{
					id: 2,
					title: 'Lidl (Nord)',
				}],
			])
			expect(sdk.taskPlacesCreate).toHaveBeenCalledTimes(2)
		})

		it('does not ask for places without one in the text or in a title that is only magic', async () => {
			const {createNewTask} = signIn()
			await createNewTask({
				title: 'Milk',
				project_id: 1,
			})
			await createNewTask({
				title: 'place:Aldi',
				project_id: 1,
			})

			expect(sdk.tasksCreate.mock.calls.map(([{body}]) => body.title)).toEqual(['Milk', 'place:Aldi'])
			expect(sdk.placesList).not.toHaveBeenCalled()
			expect(sdk.taskPlacesCreate).not.toHaveBeenCalled()
		})

		it('makes no request for a link share, which has no access to places', async () => {
			await signIn(AUTH_TYPES.LINK_SHARE).createNewTask({
				title: 'Milk place:Aldi',
				project_id: 1,
			})

			expect(createdTitle()).toBe('Milk place:Aldi')
			expect(sdk.placesList).not.toHaveBeenCalled()
		})

		it('refuses them offline', async () => {
			const {createNewTask} = signIn()
			network.isOffline = true

			await expect(createNewTask({
				title: 'Milk place:Aldi',
				project_id: 1,
			})).rejects.toThrow(i18n.global.t('offline.extrasUnavailable'))
			expect(sdk.tasksCreate).not.toHaveBeenCalled()
			network.isOffline = false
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
