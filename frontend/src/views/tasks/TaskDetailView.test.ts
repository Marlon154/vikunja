import {createPinia} from 'pinia'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {QueryClient, VueQueryPlugin} from '@tanstack/vue-query'
import {enableAutoUnmount, flushPromises, shallowMount, type VueWrapper} from '@vue/test-utils'
import {createMemoryHistory, createRouter, type RouteLocationRaw} from 'vue-router'

const sdk = vi.hoisted(() => ({
	tasksRead: vi.fn(),
	patchTasksRead: vi.fn(),
	tasksList: vi.fn(async () => ({data: {items: []}})),
	projectTasksList: vi.fn(async () => ({data: {items: []}})),
	projectViewTasksList: vi.fn(async () => ({data: {items: []}})),
	projectViewBucketsTasksList: vi.fn(async () => ({data: {items: []}})),
	bucketsList: vi.fn(async () => ({data: {items: []}})),
}))
vi.mock('@/client/generated', () => sdk)
const message = vi.hoisted(() => ({error: vi.fn(), success: vi.fn()}))
vi.mock('@/message', () => message)
const projects = vi.hoisted(() => ({} as Record<number, unknown>))
vi.mock('@/composables/useProjects', () => ({useProjects: () => ({projects})}))
vi.mock('@/composables/useLabels', () => ({useLabels: () => ({filterLabelsByQuery: () => [], isPending: {value: false}, getLabelById: vi.fn()})}))
vi.mock('vue-i18n', async importOriginal => ({
	...await importOriginal<typeof import('vue-i18n')>(),
	useI18n: () => ({t: (key: string, named?: Record<string, unknown>) => named ? `${key}:${JSON.stringify(named)}` : key}),
}))

vi.mock('@/i18n/lang/en.json', () => ({default: {}}))

import {ApiError} from '@/client/problem'
import BaseButton from '@/components/base/BaseButton.vue'
import ProjectInTrashNotice from '@/components/project/ProjectInTrashNotice.vue'
import TaskInTrashNotice from '@/components/tasks/partials/TaskInTrashNotice.vue'
import {mapTaskEverywhere} from '@/client/queries/taskCache'
import {taskKeys} from '@/client/queries/tasks'
import EditLabels from '@/components/tasks/partials/EditLabels.vue'
import EditPlaces from '@/components/tasks/partials/EditPlaces.vue'
import TaskPlaces from '@/components/tasks/partials/TaskPlaces.vue'
import PercentDoneSelect from '@/components/tasks/partials/PercentDoneSelect.vue'
import ColorPicker from '@/components/input/ColorPicker.vue'
import Datepicker from '@/components/input/Datepicker.vue'
import RelatedTasks from '@/components/tasks/partials/RelatedTasks.vue'
import {useAuthStore} from '@/stores/auth'
import TaskDetailView from './TaskDetailView.vue'

enableAutoUnmount(afterEach)

function serverTask(id: number, overrides: Record<string, unknown> = {}) {
	return {
		id,
		title: `Task ${id}`,
		description: '',
		done: false,
		project_id: 1,
		percent_done: 0.25,
		due_date: '2024-01-01T10:00:00Z',
		labels: [{id: 1, title: 'First'}],
		assignees: [],
		max_permission: 2,
		...overrides,
	}
}

let queryClient: QueryClient

function dueDatePicker(wrapper: VueWrapper) {
	return wrapper.findAllComponents(Datepicker)[0]!
}

async function mountDetail(taskId = 1, {visited = [], backdropView, stubs = {}}: {visited?: RouteLocationRaw[], backdropView?: string, stubs?: Record<string, unknown>} = {}) {
	queryClient = new QueryClient({defaultOptions: {queries: {retry: false}}})
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{path: '/', component: {render: () => null}},
			{path: '/tasks/:id', name: 'task.detail', component: {render: () => null}},
			{path: '/projects/:projectId', name: 'project.index', component: {render: () => null}},
			{path: '/:pathMatch(.*)*', name: 'not-found', component: {render: () => null}},
		],
	})
	await router.push('/')
	for (const location of visited) {
		await router.push(location)
	}
	const wrapper = shallowMount(TaskDetailView, {
		attachTo: document.body,
		props: {
			taskId,
			backdropView,
		},
		global: {
			plugins: [createPinia(), router, [VueQueryPlugin, {queryClient}]],
			mocks: {$t: (key: string) => key},
			stubs: {Icon: true, XButton: true, Modal: true, TaskPropertyRow: false, ...stubs},
			directives: {tooltip: () => {}, cy: () => {}, shortcut: () => {}},
		},
	})
	await flushPromises()
	return wrapper
}

describe('TaskDetailView draft', () => {
	beforeEach(() => {
		sdk.tasksRead.mockReset()
		sdk.tasksRead.mockImplementation(async ({path}: {path: {task: number}}) => ({data: serverTask(path.task)}))
		sdk.patchTasksRead.mockReset()
		sdk.patchTasksRead.mockImplementation(async () => ({data: serverTask(1)}))
	})

	it('keeps unsaved edits when the cached task changes and follows mutation-owned fields', async () => {
		const wrapper = await mountDetail()
		expect(dueDatePicker(wrapper).props('modelValue')).toEqual(new Date('2024-01-01T10:00:00Z'))

		dueDatePicker(wrapper).vm.$emit('update:modelValue', new Date('2024-02-02T10:00:00Z'))
		await flushPromises()

		mapTaskEverywhere(queryClient, 1, task => ({...task, is_unread: true, labels: [{id: 1, title: 'First'}, {id: 2, title: 'Second'}]}))
		await flushPromises()

		expect(sdk.patchTasksRead).not.toHaveBeenCalled()
		expect(dueDatePicker(wrapper).props('modelValue')).toEqual(new Date('2024-02-02T10:00:00Z'))
		expect(wrapper.findComponent(EditLabels).props('modelValue')).toEqual([{id: 1, title: 'First'}, {id: 2, title: 'Second'}])
	})

	it('follows dates and the repeat when they change on the server and were not edited here', async () => {
		const wrapper = await mountDetail()
		expect(dueDatePicker(wrapper).props('modelValue')).toEqual(new Date('2024-01-01T10:00:00Z'))

		// The task's parent repeated and moved it, or someone else edited it.
		mapTaskEverywhere(queryClient, 1, task => ({...task, due_date: '2024-01-08T10:00:00Z', repeat_unit: 'week', repeat_interval: 2}))
		await flushPromises()
		expect(dueDatePicker(wrapper).props('modelValue')).toEqual(new Date('2024-01-08T10:00:00Z'))

		wrapper.findComponent(PercentDoneSelect).vm.$emit('update:modelValue', 0.9)
		await flushPromises()

		const body = sdk.patchTasksRead.mock.lastCall![0].body as {path: string, value: unknown}[]
		const sent = Object.fromEntries(body.map(op => [op.path, op.value]))
		expect(sent['/due_date']).toBe('2024-01-08T10:00:00Z')
		expect(sent['/repeat_unit']).toBe('week')
		expect(sent['/repeat_interval']).toBe(2)
	})

	it('shows the next monthly occurrence and restores the schedule and checklist on Undo', async () => {
		const previous = serverTask(1, {
			repeat_mode: 1,
			repeat_after: 0,
			description: '<li data-checked="true">Milk</li>',
		})
		const next = {
			...previous,
			due_date: '2024-02-01T10:00:00Z',
			description: '<li data-checked="false">Milk</li>',
		}
		sdk.tasksRead.mockResolvedValue({data: previous})
		sdk.patchTasksRead.mockResolvedValueOnce({data: next}).mockResolvedValueOnce({data: previous})
		const wrapper = await mountDetail()
		// The fork refetches the task after it repeated, so the server now answers with the next occurrence.
		sdk.tasksRead.mockResolvedValue({data: next})

		await wrapper.get('.button--mark-done').trigger('click')
		await flushPromises()
		expect(dueDatePicker(wrapper).props('modelValue')).toEqual(new Date(next.due_date))

		message.success.mock.lastCall![1][0].callback()
		await flushPromises()
		expect(dueDatePicker(wrapper).props('modelValue')).toEqual(new Date(previous.due_date))
		expect(sdk.patchTasksRead.mock.lastCall![0].body).toContainEqual({
			op: 'add',
			path: '/description',
			value: previous.description,
		})
	})

	it('undoes a non-recurring completion on the original task after navigating away', async () => {
		sdk.patchTasksRead.mockResolvedValueOnce({data: serverTask(1, {done: true})})
		const wrapper = await mountDetail()
		await wrapper.get('.button--mark-done').trigger('click')
		await flushPromises()
		const undo = message.success.mock.lastCall![1][0]
		await wrapper.setProps({taskId: 2})
		await flushPromises()

		undo.callback()
		await flushPromises()
		expect(sdk.patchTasksRead.mock.lastCall![0]).toEqual({
			path: {task: 1},
			body: [{
				op: 'add',
				path: '/done',
				value: false,
			}],
		})
	})

	it('reseeds the draft when the task id changes', async () => {
		const wrapper = await mountDetail()
		dueDatePicker(wrapper).vm.$emit('update:modelValue', new Date('2024-02-02T10:00:00Z'))
		await flushPromises()

		await wrapper.setProps({taskId: 2})
		await flushPromises()

		expect(dueDatePicker(wrapper).props('modelValue')).toEqual(new Date('2024-01-01T10:00:00Z'))
	})

	it('reseeds the draft from the response of a save', async () => {
		sdk.patchTasksRead.mockImplementation(async () => ({data: serverTask(1, {percent_done: 0.9, due_date: '2024-03-03T10:00:00Z'})}))
		const wrapper = await mountDetail()

		wrapper.findComponent(PercentDoneSelect).vm.$emit('update:modelValue', 0.9)
		await flushPromises()

		expect(sdk.patchTasksRead).toHaveBeenCalledOnce()
		expect(wrapper.findAllComponents(Datepicker)[0]?.props('modelValue')).toEqual(new Date('2024-03-03T10:00:00Z'))
	})
})

describe('TaskDetailView mark done and go back', () => {
	beforeEach(() => {
		for (const id of Object.keys(projects)) {
			delete projects[Number(id)]
		}
		sdk.tasksRead.mockReset()
		sdk.tasksRead.mockImplementation(async ({path}: {path: {task: number}}) => ({data: serverTask(path.task)}))
		sdk.patchTasksRead.mockReset()
		sdk.patchTasksRead.mockImplementation(async () => ({data: serverTask(1, {done: true})}))
	})

	function pressShiftT() {
		document.body.dispatchEvent(new KeyboardEvent('keydown', {code: 'KeyT', key: 'T', shiftKey: true, bubbles: true}))
	}

	it('marks the task done and returns to the project list it was opened from', async () => {
		projects[5] = {id: 5, title: 'Origin'}
		const wrapper = await mountDetail(1, {visited: ['/projects/5', {path: '/tasks/1', state: {back: '/projects/5'}}]})

		pressShiftT()
		await flushPromises()
		await vi.waitFor(() => expect(wrapper.vm.$router.currentRoute.value.path).toBe('/projects/5'))

		expect(sdk.patchTasksRead).toHaveBeenCalledOnce()
		expect(sdk.patchTasksRead.mock.calls[0]![0].body).toContainEqual({op: 'add', path: '/done', value: true})
		const paths = sdk.patchTasksRead.mock.calls[0]![0].body.map((op: {path: string}) => op.path)
		expect(paths).not.toContain('/title')
		expect(paths).not.toContain('/description')
	})

	it('falls back to the task project when opened directly', async () => {
		const wrapper = await mountDetail(1, {visited: ['/tasks/1']})

		pressShiftT()
		await flushPromises()

		expect(wrapper.vm.$router.currentRoute.value.path).toBe('/projects/1')
	})

	it('stays on the task when saving fails', async () => {
		sdk.patchTasksRead.mockRejectedValue(new Error('nope'))
		const wrapper = await mountDetail(1, {visited: ['/tasks/1']})

		pressShiftT()
		await flushPromises()

		expect(sdk.patchTasksRead).toHaveBeenCalledOnce()
		expect(message.error).toHaveBeenCalled()
		expect(wrapper.vm.$router.currentRoute.value.path).toBe('/tasks/1')
	})

	it('does nothing for a task that is already done', async () => {
		sdk.tasksRead.mockImplementation(async ({path}: {path: {task: number}}) => ({data: serverTask(path.task, {done: true})}))
		const wrapper = await mountDetail(1, {visited: ['/tasks/1']})

		pressShiftT()
		await flushPromises()

		expect(sdk.patchTasksRead).not.toHaveBeenCalled()
		expect(wrapper.vm.$router.currentRoute.value.path).toBe('/tasks/1')
	})
})

describe('TaskDetailView in a trashed project', () => {
	it.each([
		{
			mode: 'standalone',
			backdropView: undefined,
		},
		{
			mode: 'modal',
			backdropView: '/projects/2',
		},
	])('shows the project notice in $mode mode without leaving the task route', async ({backdropView}) => {
		message.error.mockClear()
		const inTrash = {
			id: 1,
			deleted_at: '2026-01-01T00:00:00Z',
			can_restore: true,
			can_restore_root: false,
		}
		sdk.tasksRead.mockRejectedValue(new ApiError({
			status: 404,
			code: 3018,
			detail: 'project in trash',
			details: inTrash,
		}))
		const wrapper = await mountDetail(1, {visited: ['/tasks/1'], backdropView})

		expect(message.error).not.toHaveBeenCalled()
		expect(wrapper.findComponent(ProjectInTrashNotice).props('inTrash')).toEqual(inTrash)
		expect(wrapper.findComponent(TaskInTrashNotice).exists()).toBe(false)
		expect(wrapper.classes()).not.toContain('is-loading')
		expect(wrapper.vm.$router.currentRoute.value.path).toBe('/tasks/1')
		if (backdropView) {
			const close = wrapper.findComponent(BaseButton)
			expect(close.attributes('aria-label')).toBe('misc.close')
			close.vm.$emit('click')
			expect(wrapper.emitted('close')).toHaveLength(1)
		}
	})

	it('restores focus when restoring the project reveals a task still in the trash', async () => {
		const projectInTrash = {
			id: 1,
			deleted_at: '2026-01-01T00:00:00Z',
			can_restore: true,
			can_restore_root: false,
		}
		const taskInTrash = {
			id: 1,
			project_id: 1,
			deleted_at: '2026-01-01T00:00:00Z',
			can_restore: true,
		}
		sdk.tasksRead.mockRejectedValueOnce(new ApiError({
			status: 404,
			code: 3018,
			detail: 'project in trash',
			details: projectInTrash,
		})).mockRejectedValue(new ApiError({
			status: 404,
			code: 4040,
			detail: 'task in trash',
			details: taskInTrash,
		}))
		const wrapper = await mountDetail(1, {visited: ['/tasks/1']})
		const projectNotice = wrapper.findComponent(ProjectInTrashNotice).element as HTMLElement
		projectNotice.tabIndex = -1
		projectNotice.focus()
		expect(document.activeElement).toBe(projectNotice)

		await queryClient.invalidateQueries({queryKey: taskKeys.details})
		await flushPromises()

		expect(wrapper.findComponent(TaskInTrashNotice).props('inTrash')).toEqual(taskInTrash)
		expect(document.activeElement).toBe(wrapper.element)
	})
})

describe('TaskDetailView property sidebar', () => {
	beforeEach(() => {
		sdk.tasksRead.mockReset()
		sdk.patchTasksRead.mockReset()
	})

	function serve(overrides: Record<string, unknown> = {}) {
		sdk.tasksRead.mockImplementation(async ({path}: {path: {task: number}}) => ({data: serverTask(path.task, overrides)}))
		sdk.patchTasksRead.mockImplementation(async () => ({data: serverTask(1, overrides)}))
	}

	const renderButtons = {BaseButton: {template: '<button><slot/></button>'}}

	it('keeps a section the user opened visible after saving another field', async () => {
		serve()
		const wrapper = await mountDetail()
		expect(wrapper.findComponent(RelatedTasks).exists()).toBe(false)

		document.body.dispatchEvent(new KeyboardEvent('keydown', {code: 'KeyR', key: 'r', bubbles: true}))
		await flushPromises()
		expect(wrapper.findComponent(RelatedTasks).exists()).toBe(true)

		wrapper.findComponent(PercentDoneSelect).vm.$emit('update:modelValue', 0.9)
		await flushPromises()

		expect(sdk.patchTasksRead).toHaveBeenCalledOnce()
		expect(wrapper.findComponent(RelatedTasks).exists()).toBe(true)
	})

	it('saves the color once it is picked, not while it is dragged', async () => {
		serve()
		const wrapper = await mountDetail()
		const picker = wrapper.findComponent(ColorPicker)

		picker.vm.$emit('update:modelValue', '#000011')
		picker.vm.$emit('update:modelValue', '#000022')
		await flushPromises()
		expect(sdk.patchTasksRead).not.toHaveBeenCalled()

		picker.vm.$emit('change', '#000022')
		await flushPromises()
		expect(sdk.patchTasksRead).toHaveBeenCalledOnce()
	})

	it('shows every property row to users who can edit the task', async () => {
		serve({due_date: '', labels: []})
		const wrapper = await mountDetail()

		expect(wrapper.find('.property-due-date').exists()).toBe(true)
		expect(wrapper.find('.property-labels').exists()).toBe(true)
		expect(wrapper.find('.property-due-date').classes()).not.toContain('is-set')
	})

	function datePickers(wrapper: VueWrapper) {
		const [due, start, end] = wrapper.findAllComponents(Datepicker)
		return {due: due!, start: start!, end: end!}
	}

	it('moves the end date with the start date to keep the duration', async () => {
		serve({start_date: '2024-01-01T10:00:00Z', end_date: '2024-01-01T12:00:00Z'})
		const wrapper = await mountDetail()

		datePickers(wrapper).start.vm.$emit('update:modelValue', new Date('2024-01-03T09:00:00Z'))
		await flushPromises()
		datePickers(wrapper).start.vm.$emit('update:modelValue', new Date('2024-01-03T09:30:00Z'))
		await flushPromises()

		expect(datePickers(wrapper).start.props('modelValue')).toEqual(new Date('2024-01-03T09:30:00Z'))
		expect(datePickers(wrapper).end.props('modelValue')).toEqual(new Date('2024-01-03T11:30:00Z'))
	})

	it.each([
		['setting a first start date', {start_date: '', end_date: '2024-01-05T10:00:00Z'}, new Date('2024-01-03T10:00:00Z')],
		['clearing the start date', {start_date: '2024-01-01T10:00:00Z', end_date: '2024-01-05T10:00:00Z'}, null],
	])('leaves the end date alone when %s', async (_, dates, start) => {
		serve(dates)
		const wrapper = await mountDetail()

		datePickers(wrapper).start.vm.$emit('update:modelValue', start)
		await flushPromises()

		expect(datePickers(wrapper).end.props('modelValue')).toEqual(new Date('2024-01-05T10:00:00Z'))
	})

	it('only shows rows with a value to read-only users', async () => {
		serve({max_permission: 0, labels: []})
		const wrapper = await mountDetail()

		expect(wrapper.find('.property-due-date').classes()).toContain('is-set')
		expect(wrapper.find('.property-percent-done').exists()).toBe(true)
		expect(wrapper.find('.property-labels').exists()).toBe(false)
		expect(wrapper.find('.property-priority').exists()).toBe(false)
		expect(wrapper.find('.sidebar-toolbar').exists()).toBe(false)
	})

	const places = [{
		id: 1,
		title: 'Supermarket',
	}]

	it('lets writers edit the places and follows the cached task', async () => {
		serve()
		const wrapper = await mountDetail()
		expect(wrapper.find('.property-places').classes()).not.toContain('is-set')

		mapTaskEverywhere(queryClient, 1, task => ({
			...task,
			places,
		}))
		await flushPromises()

		expect(wrapper.getComponent(EditPlaces).props('modelValue')).toEqual(places)
		expect(wrapper.find('.property-places').classes()).toContain('is-set')
	})

	it('shows readers the places without a way to change them', async () => {
		serve({
			max_permission: 0,
			places,
		})
		const wrapper = await mountDetail()

		expect(wrapper.findComponent(EditPlaces).exists()).toBe(false)
		expect(wrapper.getComponent(TaskPlaces).props('places')).toEqual(places)
	})

	it('hides the places from link shares that may write', async () => {
		serve()
		const wrapper = await mountDetail()
		expect(wrapper.find('.property-places').exists()).toBe(true)

		useAuthStore().setSession({
			id: 1,
			type: 2,
		} as never)
		await flushPromises()

		expect(wrapper.find('.property-places').exists()).toBe(false)
		expect(wrapper.find('.property-labels').exists()).toBe(true)
	})

	it('ignores shortcuts while another dialog is on top', async () => {
		serve()
		const wrapper = await mountDetail()
		const dialog = document.createElement('dialog')
		dialog.setAttribute('open', '')
		document.body.append(dialog)
		const pressR = () => document.body.dispatchEvent(new KeyboardEvent('keydown', {
			code: 'KeyR',
			key: 'r',
			bubbles: true,
		}))

		pressR()
		await flushPromises()
		expect(wrapper.findComponent(RelatedTasks).exists()).toBe(false)

		dialog.remove()
		pressR()
		await flushPromises()
		expect(wrapper.findComponent(RelatedTasks).exists()).toBe(true)
	})

	it.each([
		[{repeat_after: 0, repeat_mode: 0}, 'misc.notSet'],
		[{repeat_after: 172800, repeat_mode: 0}, 'task.repeat.summary.days:{"count":2}'],
		[{repeat_after: 0, repeat_mode: 1}, 'task.repeat.summary.months:{"count":1}'],
		[{repeat_after: 604800, repeat_mode: 2}, 'task.repeat.summary.fromCurrentDate:{"interval":"task.repeat.summary.weeks:{\\"count\\":1}"}'],
		// From completion without an interval does not repeat, on the server either.
		[{repeat_after: 0, repeat_mode: 2}, 'misc.notSet'],
		[{repeat_unit: 'weekday', repeat_interval: 1, repeat_after: 86400}, 'task.repeat.summary.workdays:{"count":1}'],
		[{repeat_unit: 'weekday', repeat_interval: 2, repeat_weekdays: 0b0010010, repeat_after: 86400}, 'task.repeat.summary.weekdays:{"count":2,"days":"Mon, Thu"}'],
		[{repeat_unit: 'year', repeat_interval: 1, repeat_after: 31536000}, 'task.repeat.summary.years:{"count":1}'],
	])('summarizes repeat settings %o as %s', async (repeat, summary) => {
		serve(repeat)
		const wrapper = await mountDetail(1, {stubs: renderButtons})

		expect(wrapper.find('.property-repeat .property-value-button').text()).toBe(summary)
	})
})
