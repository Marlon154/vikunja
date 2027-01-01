import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {defineComponent, h, inject, nextTick, ref, shallowRef} from 'vue'
import {mount} from '@vue/test-utils'
import {createI18n} from 'vue-i18n'

vi.mock('vue-router', () => ({useRouter: () => ({})}))
vi.mock('@/composables/useTimeFormat', async () => {
	const {ref} = await import('vue')
	return {useTimeFormat: () => ({store: ref('24h')})}
})
vi.mock('@/helpers/time/formatDate', () => ({formatDate: (date: Date) => date.toISOString()}))

import {normalizeTask, type TaskResponse} from '@/client/queries/tasks'
import {PLANNER_KEYBOARD, type PlannerKeyboard} from './types'
import {usePlannerGridActions} from './usePlannerGridActions'
import {usePlannerKeyboard} from './usePlannerKeyboard'

const at = (hour: number, minute = 0) => new Date(2026, 11, 14, hour, minute)

// A planner reduced to one block per planned task and the sidebar rows it is given.
function mountPlanner(tasks: TaskResponse[], rows: number[] = []) {
	const listed = shallowRef(new Map(tasks.map(task => [task.id, task])))
	const updateTask = vi.fn(async () => {})
	let keyboard!: PlannerKeyboard
	const Blocks = defineComponent({
		props: {ids: {type: Array as () => number[], required: true}},
		setup(props) {
			keyboard = inject(PLANNER_KEYBOARD)!
			return () => props.ids.map(id => h('div', {class: 'calendar-block', 'data-task-id': id, tabindex: 0}))
		},
	})
	const Host = defineComponent({
		setup() {
			const el = ref<HTMLElement | null>(null)
			const gridTasks = ref<TaskResponse[]>([])
			const sidebarTasks = ref<TaskResponse[]>([])
			const sync = () => {
				gridTasks.value = [...listed.value.values()].filter(task => task.start_date)
				sidebarTasks.value = [...listed.value.values()].filter(task => !task.start_date)
			}
			sync()
			const findTask = (id: number) => listed.value.get(id)
			const actions = usePlannerGridActions({
				findTask,
				updateTask: updateTask as never,
				updateTasks: vi.fn(),
				scheduleTask: vi.fn(),
				toggleDone: vi.fn(),
				isLingering: () => false,
				refresh: vi.fn(),
				showDone: () => false,
				defaultDurationMinutes: ref(60),
				hours: () => ({startMinutes: 0, endMinutes: 1440, workDays: 127}),
			})
			const {shownGridTasks} = usePlannerKeyboard({
				...actions,
				el,
				grid: ref(null),
				isActive: () => true,
				findTask,
				gridTasks,
				sidebarTasks,
				canEdit: () => true,
				canCreate: ref(true),
				page: vi.fn(),
				sidebarOpen: ref(true),
				toggleSidebar: vi.fn(),
			})
			return {el, sync, shownGridTasks, rows}
		},
		render() {
			return h('div', {ref: 'el'}, [
				h(Blocks, {ids: this.shownGridTasks.map(({id}) => id)}),
				...this.rows.map(id => h('button', {class: 'sidebar-task', 'data-task-id': id})),
			])
		},
	})
	const planner = mount(Host, {
		attachTo: document.body,
		global: {plugins: [createI18n({legacy: false, locale: 'en', messages: {en: {}}, missingWarn: false, fallbackWarn: false})]},
	})
	async function list(...next: TaskResponse[]) {
		listed.value = new Map(next.map(task => [task.id, task]))
		planner.vm.sync()
		await nextTick()
	}
	return {planner, keyboard, updateTask, list}
}

describe('usePlannerKeyboard', () => {
	beforeEach(() => {
		vi.useFakeTimers()
		Element.prototype.scrollIntoView = vi.fn()
	})
	afterEach(() => {
		vi.useRealTimers()
		document.body.innerHTML = ''
	})

	it('saves a move whose task is no longer listed, as after turning the page', async () => {
		const task = normalizeTask({id: 7, title: 'Call', start_date: at(9).toISOString(), end_date: at(10).toISOString()})
		const {planner, keyboard, updateTask, list} = mountPlanner([task])

		keyboard.reschedule({task, start: at(9, 30), end: at(10, 30)})
		keyboard.reschedule({
			task: {...task, start_date: at(9, 30).toISOString(), end_date: at(10, 30).toISOString()},
			start: at(10),
			end: at(11),
		})
		await list()
		await vi.advanceTimersByTimeAsync(1000)

		// Together with the task as it was before both presses, which is what an undo goes back to.
		expect(updateTask).toHaveBeenCalledExactlyOnceWith({id: 7, start_date: at(10), end_date: at(11), duration: 3600}, task)
		planner.unmount()
	})

	it('moves the focus to the closest parent with a row when an unscheduled task has none', async () => {
		const child = normalizeTask({id: 3, start_date: at(9).toISOString(), end_date: at(10).toISOString(), related_tasks: {parenttask: [{id: 2}]}})
		// A loop, which the api does not rule out.
		const parent = normalizeTask({id: 2, related_tasks: {parenttask: [{id: 1}, {id: 3}]}})
		const grandparent = normalizeTask({id: 1})
		const {planner, keyboard, list} = mountPlanner([child, parent, grandparent], [1, 9])
		planner.get<HTMLElement>('.calendar-block').element.focus()

		keyboard.unschedule(child)
		await list({...child, start_date: undefined, end_date: undefined}, parent, grandparent)

		expect(document.activeElement).toBe(planner.get('.sidebar-task[data-task-id="1"]').element)
		planner.unmount()
	})
})
