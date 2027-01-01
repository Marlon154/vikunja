import {describe, it, expect, vi} from 'vitest'
import {ref} from 'vue'
import {mount} from '@vue/test-utils'
import {createI18n} from 'vue-i18n'
import dayjs from 'dayjs'

vi.mock('@/message', () => ({error: vi.fn(), success: vi.fn()}))
vi.mock('@/composables/useProjects', () => ({
	useProjects: () => ({projects: {5: {id: 5, title: 'Dentist visits', hex_color: ''}}}),
}))
vi.mock('@/composables/useTimeFormat', () => ({useTimeFormat: () => ({store: ref('24h')})}))
vi.mock('@/stores/auth', () => ({useAuthStore: () => ({settings: {frontend_settings: {}}})}))
vi.mock('@/helpers/time/formatDate', () => ({
	formatDate: (date: Date, format: string) => dayjs(date).format(format),
	useWeekDayFromDate: () => ref((date: Date) => dayjs(date).format('dd')),
}))

import {normalizeTask, type TaskResponse} from '@/client/queries/tasks'
import langEN from '@/i18n/lang/en.json'
import CalendarBlock from './CalendarBlock.vue'
import CalendarGrid from './CalendarGrid.vue'
import CalendarDayColumn from './CalendarDayColumn.vue'
import PlannerSidebar from '../PlannerSidebar.vue'
import {PLANNER_KEYBOARD, PLANNER_PLACEMENT, PLANNER_QUICK_DONE, PLANNER_TASK_ACCESS, type PlannerKeyboard, type PlannerTaskAccess} from '../helpers/types'

const day = new Date(2026, 11, 14)
const task = normalizeTask({
	id: 40,
	title: 'Shared roadmap review',
	project_id: 5,
	start_date: new Date(2026, 11, 14, 9).toISOString(),
	end_date: new Date(2026, 11, 14, 10).toISOString(),
})

function access(overrides: Partial<PlannerTaskAccess> = {}): PlannerTaskAccess {
	return {canEdit: () => true, isBusy: () => false, canCreate: ref(true), ...overrides}
}

const pick = vi.fn()
const toggle = vi.fn()
const reschedule = vi.fn()
const unschedule = vi.fn()

function global(taskAccess: PlannerTaskAccess, keyboard: PlannerKeyboard | null = {reschedule, unschedule}) {
	return {
		plugins: [createI18n({legacy: false, locale: 'en', messages: {en: langEN}})],
		provide: {
			[PLANNER_TASK_ACCESS as symbol]: taskAccess,
			[PLANNER_KEYBOARD as symbol]: keyboard,
			[PLANNER_QUICK_DONE as symbol]: {toggle, isLeaving: () => false},
			[PLANNER_PLACEMENT as symbol]: {seconds: ref(null), startDrag: vi.fn(), picked: ref(null), pick},
		},
		stubs: {Icon: true, FilterPopup: true, PriorityLabel: true},
	}
}

function mountBlock(taskAccess: PlannerTaskAccess, blockTask: TaskResponse = task) {
	return mount(CalendarBlock, {
		attachTo: document.body,
		props: {
			occurrence: {key: '40', task: blockTask, start: new Date(blockTask.start_date!), end: new Date(blockTask.end_date!), isGhost: false},
			day,
			col: 0,
			cols: 1,
			topMinutes: 9 * 60,
			durationMinutes: 60,
			pxPerMinute: 1,
			slotMinutes: 30,
		},
		global: global(taskAccess),
	})
}

function pointer(type: string, init: PointerEventInit) {
	return new PointerEvent(type, {bubbles: true, button: 0, pointerType: 'mouse', ...init})
}

describe('a block the user can only read', () => {
	it('offers no resize grip and no done check, but a lock', () => {
		const block = mountBlock(access({canEdit: () => false}))

		expect(block.find('.resize-handle').exists()).toBe(false)
		expect(block.find('.planner-done-check').exists()).toBe(false)
		expect(block.find('.block-lock').exists()).toBe(true)
		expect(block.get('.calendar-block').classes()).toContain('is-readonly')
		expect(block.get('.calendar-block').attributes('aria-label')).toContain('you can only look at it')
	})

	it('opens on a click and is not moved by a drag', async () => {
		const block = mountBlock(access({canEdit: () => false}))

		const el = block.get('.calendar-block')
		el.element.dispatchEvent(pointer('pointerdown', {clientX: 10, clientY: 10}))
		document.dispatchEvent(pointer('pointermove', {clientX: 10, clientY: 120}))
		document.dispatchEvent(pointer('pointerup', {clientX: 10, clientY: 120}))
		await el.trigger('click')

		expect(block.emitted('update')).toBeUndefined()
		expect(block.emitted('open')).toEqual([[40]])
		block.unmount()
	})

	it('is not completed with the keyboard', async () => {
		toggle.mockReset()
		const block = mountBlock(access({canEdit: () => false}))

		await block.get('.calendar-block').trigger('keydown', {key: 't'})

		expect(toggle).not.toHaveBeenCalled()
	})

	it('is neither moved nor unscheduled with the keys', async () => {
		reschedule.mockReset()
		unschedule.mockReset()
		const readOnly = mountBlock(access({canEdit: () => false})).get('.calendar-block')
		await readOnly.trigger('keydown', {key: 'ArrowDown'})
		await readOnly.trigger('keydown', {key: 'Delete'})
		expect(reschedule).not.toHaveBeenCalled()
		expect(unschedule).not.toHaveBeenCalled()

		const writable = mountBlock(access()).get('.calendar-block')
		await writable.trigger('keydown', {key: 'ArrowDown'})
		await writable.trigger('keydown', {key: 'Delete'})
		expect(reschedule).toHaveBeenCalledWith({
			task,
			start: new Date(2026, 11, 14, 9, 30),
			end: new Date(2026, 11, 14, 10, 30),
		})
		expect(unschedule).toHaveBeenCalledWith(task)
	})

	it('can be moved and resized once the user may change it', () => {
		const block = mountBlock(access())

		expect(block.find('.resize-handle').exists()).toBe(true)
		expect(block.find('.planner-done-check').exists()).toBe(true)
		expect(block.find('.block-lock').exists()).toBe(false)
		expect(block.get('.calendar-block').attributes('aria-label')).toBe('Shared roadmap review, Dec 14, 2026, 09:00 – 10:00 · 1h')
	})

	it('is moved by the same drag once the user may change it', () => {
		const block = mountBlock(access())

		block.get('.calendar-block').element.dispatchEvent(pointer('pointerdown', {clientX: 10, clientY: 10}))
		document.dispatchEvent(pointer('pointermove', {clientX: 10, clientY: 120}))
		document.dispatchEvent(pointer('pointerup', {clientX: 10, clientY: 120}))

		expect(block.emitted('update')).toHaveLength(1)
		expect(block.emitted('open')).toBeUndefined()
		block.unmount()
	})

	it('is completed with the keyboard once the user may change it', async () => {
		toggle.mockReset()
		const block = mountBlock(access())

		await block.get('.calendar-block').trigger('keydown', {key: 't'})

		expect(toggle).toHaveBeenCalledOnce()
	})
})

// The day plan on the overview has the grid without the planner's keys.
describe('the grid outside the planner', () => {
	function mountGrid(...keyboard: [null?]) {
		return mount(CalendarGrid, {
			props: {
				days: [day],
				tasks: [task],
				slotMinutes: 30,
				dayStartHour: 8,
				dayEndHour: 18,
				pxPerHour: 48,
				autoFit: false,
			},
			global: global(access(), ...keyboard),
		})
	}

	it.each(['ArrowDown', 'ArrowRight', 'Delete'])('leaves %s on a block to the browser', key => {
		const event = new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true})

		mountGrid(null).get('.calendar-block').element.dispatchEvent(event)

		expect(event.defaultPrevented).toBe(false)
	})

	it('does not announce the keys only the planner has', () => {
		const label = (grid: ReturnType<typeof mountGrid>) => grid.get('.grid-body').attributes('aria-label')

		expect(label(mountGrid())).toContain('A creates a task and I schedules an existing one')
		expect(label(mountGrid(null))).toMatch(/Arrow keys move the slot cursor.*Enter opens the task under it or creates one\.$/)
	})
})

describe('a busy block', () => {
	it('says it is busy time from another project and offers nothing to change', () => {
		const block = mountBlock(access({canEdit: () => false, isBusy: () => true}))

		expect(block.get('.calendar-block').classes()).toContain('is-busy')
		expect(block.get('.calendar-block').classes()).not.toContain('is-readonly')
		expect(block.find('.resize-handle').exists()).toBe(false)
		expect(block.find('.planner-done-check').exists()).toBe(false)
		expect(block.get('.calendar-block').attributes('aria-label')).toMatch(/^Busy time from Dentist visits: Shared roadmap review, /)
	})
})

describe('empty time in a planner the user can only read', () => {
	function mountColumn(canCreate: boolean) {
		return mount(CalendarDayColumn, {
			props: {day, blocks: [], pxPerMinute: 1, slotMinutes: 30},
			global: global(access({canCreate: ref(canCreate)})),
		})
	}

	it('creates nothing on a double click', async () => {
		const column = mountColumn(false)
		await column.trigger('dblclick', {clientY: 600})
		expect(column.emitted('createTask')).toBeUndefined()

		const writable = mountColumn(true)
		await writable.trigger('dblclick', {clientY: 600})
		expect(writable.emitted('createTask')).toHaveLength(1)
	})
})

describe('a sidebar task the user can only read', () => {
	const unscheduled = normalizeTask({id: 41, title: 'Read-only backlog item', project_id: 5})

	function mountSidebar(taskAccess: PlannerTaskAccess) {
		return mount(PlannerSidebar, {
			props: {
				tasks: [unscheduled],
				overdueTasks: [],
				missedPlanTasks: [],
				filter: {filter: '', q: '', filter_include_nulls: false},
				sort: 'none',
			},
			global: global(taskAccess),
		})
	}

	it('can neither be dragged nor picked, nor completed', async () => {
		const sidebar = mountSidebar(access({canEdit: () => false}))
		const row = sidebar.get('.sidebar-task')

		expect(row.attributes('draggable')).toBe('false')
		expect(row.find('.task-plan').exists()).toBe(false)
		expect(row.find('.planner-done-check').exists()).toBe(false)
		expect(row.find('.task-lock').exists()).toBe(true)

		const dragStart = new Event('dragstart', {bubbles: true, cancelable: true})
		row.element.dispatchEvent(dragStart)
		expect(dragStart.defaultPrevented).toBe(true)

		await row.trigger('click')
		expect(sidebar.emitted('openTask')).toEqual([[41]])
	})

	it('can be dragged and picked when the user may change it', () => {
		const row = mountSidebar(access()).get('.sidebar-task')

		expect(row.attributes('draggable')).toBe('true')
		expect(row.find('.task-plan').exists()).toBe(true)
	})
})
