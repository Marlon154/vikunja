import {computed, nextTick, onBeforeUnmount, provide, ref, watch, type Ref} from 'vue'
import {useI18n} from 'vue-i18n'
import {useEventListener} from '@vueuse/core'

import type {TaskResponse} from '@/client/queries/tasks'
import {parseDateOrNull} from '@/helpers/parseDateOrNull'
import {eventToShortcutString, isTypingTarget} from '@/helpers/shortcut'
import {isAllDayPlan} from '@/helpers/taskDates'
import {parentTasks} from '@/helpers/taskRelations'
import {formatDate} from '@/helpers/time/formatDate'
import {dayStep} from './blockKeyActions'
import {atMinutesOfDay} from './plannerDates'
import {PLANNER_KEYBOARD} from './types'
import type {usePlannerGridActions} from './usePlannerGridActions'
import {usePlannerTimeFormatter} from './usePlannerTimeFormatter'
import type {CursorSlot} from './useSlotCursor'

type GridActions = ReturnType<typeof usePlannerGridActions>

interface Reschedule {
	task: TaskResponse
	start: Date
	end: Date
}

export interface PlannerKeyboardOptions {
	// Holds the sidebar and the grid.
	el: Ref<HTMLElement | null>
	grid: Ref<{focusCursor: () => void, createAtCursor: () => void, insertAtCursor: () => void} | null>
	// The planner is the page being used, not one underneath an opened task.
	isActive: () => boolean
	findTask: (taskId: number) => TaskResponse | undefined
	gridTasks: Ref<TaskResponse[]>
	// Every task the sidebar lists.
	sidebarTasks: Ref<TaskResponse[]>
	canEdit: (task: TaskResponse) => boolean
	canCreate: Readonly<Ref<boolean>>
	picked: GridActions['picked']
	onUpdateBlock: GridActions['onUpdateBlock']
	onDropTask: GridActions['onDropTask']
	unscheduleTask: GridActions['unscheduleTask']
	page: (direction: 1 | -1) => void
	sidebarOpen: Readonly<Ref<boolean>>
	toggleSidebar: () => void
}

// A run of key presses on a block is one move: saved once, with one undo.
const SAVE_DELAY_MS = 600

/**
 * The planner with the keys: changes on a focused block, scheduling a sidebar task at the grid's
 * cursor, the page's own shortcuts, and what a screen reader hears about all of it. Saves through
 * the same actions as the pointer gestures.
 */
export function usePlannerKeyboard({
	el,
	grid,
	isActive,
	findTask,
	gridTasks,
	sidebarTasks,
	canEdit,
	canCreate,
	picked,
	onUpdateBlock,
	onDropTask,
	unscheduleTask,
	page,
	sidebarOpen,
	toggleSidebar,
}: PlannerKeyboardOptions) {
	const {t} = useI18n({useScope: 'global'})
	const formatTime = usePlannerTimeFormatter()
	const announcement = ref('')

	function announceScheduled(task: TaskResponse, start: Date, end: Date) {
		const date = formatDate(start, 'll')
		announcement.value = isAllDayPlan({...task, start_date: start.toISOString(), end_date: end.toISOString()})
			? t('planner.a11y.taskScheduledAllDay', {task: task.title, date})
			: t('planner.a11y.taskScheduled', {
				task: task.title,
				date,
				from: formatTime.value(start),
				to: formatTime.value(end),
			})
	}

	// Where a block was moved to, until that is saved. The task is the one from before the move.
	const moved = ref<Reschedule | null>(null)
	let saveTimer: ReturnType<typeof setTimeout> | undefined

	async function saveMoved() {
		const change = moved.value
		if (saveTimer === undefined || !change) {
			return
		}
		clearTimeout(saveTimer)
		saveTimer = undefined
		// The view may have moved on to days which the task is not on.
		await onUpdateBlock({taskId: change.task.id, start: change.start, end: change.end}, change.task)
		if (moved.value === change) {
			moved.value = null
		}
	}
	onBeforeUnmount(saveMoved)

	const shownGridTasks = computed(() => {
		const change = moved.value
		return change
			? gridTasks.value.map(task => task.id === change.task.id
				? {...task, start_date: change.start.toISOString(), end_date: change.end.toISOString()}
				: task)
			: gridTasks.value
	})

	function reschedule({task, start, end}: Reschedule) {
		if (moved.value?.task.id !== task.id) {
			saveMoved()
		}
		clearTimeout(saveTimer)
		moved.value = {task: findTask(task.id) ?? task, start, end}
		saveTimer = setTimeout(saveMoved, SAVE_DELAY_MS)
		announceScheduled(task, start, end)
		keepFocus(task.id, ['.calendar-block', '.all-day-chip'])
	}

	// Nearest first. Below a collapsed parent a task has no sidebar row of its own.
	function ancestorIds(task: TaskResponse): number[] {
		const ids = new Set([task.id])
		// Goes on with the ids it adds.
		for (const id of ids) {
			const known = id === task.id ? task : findTask(id)
			for (const parent of known ? parentTasks(known) : []) {
				ids.add(parent.id ?? 0)
			}
		}
		return [...ids].slice(1)
	}

	function unschedule(task: TaskResponse) {
		clearTimeout(saveTimer)
		saveTimer = undefined
		moved.value = null
		unscheduleTask(task.id)
		announcement.value = t('planner.a11y.taskUnscheduled', {task: task.title})
		keepFocus(task.id, ['.sidebar-task', '.all-day-chip'])
		focusTarget.push(...ancestorIds(task).map(id => `.sidebar-task[data-task-id="${id}"]`))
	}

	provide(PLANNER_KEYBOARD, {reschedule, unschedule})

	// A changed task moves to another element (another day's column, a sidebar row), which drops
	// the focus to the body. It is put back until the user does something else.
	let focusTarget: string[] = []
	function keepFocus(taskId: number, kinds: string[]) {
		focusTarget = kinds.map(kind => `${kind}[data-task-id="${taskId}"]`)
	}

	watch([shownGridTasks, sidebarTasks], () => {
		const target = focusTarget
			.map(selector => el.value?.querySelector<HTMLElement>(selector))
			.find(found => found)
		if (!target) {
			return
		}
		if (document.activeElement === document.body) {
			target.focus()
		}
		if (document.activeElement === target) {
			target.scrollIntoView({block: 'nearest', inline: 'nearest'})
		}
	}, {flush: 'post'})

	useEventListener(window, 'pointerdown', () => {
		focusTarget = []
		saveMoved()
	}, {capture: true})
	useEventListener(window, 'keydown', event => {
		focusTarget = []
		// What goes on with the same block, its modifiers included, goes on with the same save.
		if (!/^(Arrow|Shift|Control|Meta|Delete|Backspace)/.test(event.key ?? '')) {
			saveMoved()
		}
	}, {capture: true})

	function slotLabel({day, minutes}: CursorSlot): string {
		const at = atMinutesOfDay(day, minutes).toDate()
		return `${formatDate(at, 'll')}, ${formatTime.value(at)}`
	}

	function onCursorMove(slot: CursorSlot) {
		announcement.value = t('planner.a11y.cursorAt', {slot: slotLabel(slot), minutes: slot.span})
	}

	// The cursor's slot, waiting for a task from the sidebar.
	const insertSlot = ref<CursorSlot | null>(null)
	const insertLabel = computed(() => insertSlot.value
		? t('planner.a11y.insertPick', {slot: slotLabel(insertSlot.value)})
		: '')
	let openedSidebar = false

	async function onInsertAt(slot: CursorSlot) {
		if (!sidebarTasks.value.some(canEdit)) {
			await nextTick()
			announcement.value = t('planner.a11y.insertEmpty')
			return
		}
		insertSlot.value = slot
		openedSidebar = !sidebarOpen.value
		if (openedSidebar) {
			toggleSidebar()
		}
		await nextTick()
		const rows = '.sidebar-task:not(.is-readonly)'
		const row = el.value?.querySelector<HTMLElement>(`.task-list:not(.past-list) ${rows}`)
			?? el.value?.querySelector<HTMLElement>(rows)
		row?.focus()
		announcement.value = insertLabel.value
	}

	function endInsert() {
		insertSlot.value = null
		if (openedSidebar && sidebarOpen.value) {
			toggleSidebar()
		}
		openedSidebar = false
	}

	async function insertTask(task: TaskResponse) {
		const slot = insertSlot.value
		if (!slot) {
			return
		}
		endInsert()
		;(document.activeElement as HTMLElement | null)?.blur()
		keepFocus(task.id, ['.calendar-block'])
		await onDropTask({taskId: task.id, day: slot.day, minutes: slot.minutes, defaultMinutes: slot.span})
		const planned = findTask(task.id)
		const start = parseDateOrNull(planned?.start_date)
		const end = parseDateOrNull(planned?.end_date)
		if (planned && start && end) {
			announceScheduled(planned, start, end)
		}
	}

	async function cancelInsert() {
		endInsert()
		grid.value?.focusCursor()
		await nextTick()
		announcement.value = t('planner.a11y.insertCancelled')
	}

	// On the window, after every other shortcut had its turn: G then A goes to the labels.
	useEventListener(window, 'keydown', event => {
		const target = event.target instanceof Element ? event.target : null
		if (!isActive() || document.querySelector('dialog[open]') || target?.closest('[popover]')) {
			return
		}
		const shortcut = eventToShortcutString(event)
		if (insertSlot.value) {
			if (shortcut === 'Escape') {
				cancelInsert()
			}
			return
		}
		if (event.defaultPrevented
			|| isTypingTarget(event)
			|| target?.closest('.calendar-block, .sidebar-task, .all-day-chip, .month-chip, [contenteditable="true"]')
		) {
			return
		}
		const days = dayStep(shortcut)
		if (days !== 0) {
			event.preventDefault()
			page(days)
			return
		}
		// A picked task takes the next slot, as it does from a click.
		if (event.repeat || picked.value || !grid.value) {
			return
		}
		if (shortcut === 'KeyA' && canCreate.value) {
			event.preventDefault()
			grid.value.createAtCursor()
		} else if (shortcut === 'KeyI') {
			event.preventDefault()
			grid.value.insertAtCursor()
		}
	})

	return {
		announcement,
		shownGridTasks,
		onCursorMove,
		isInserting: computed(() => insertSlot.value !== null),
		insertLabel,
		onInsertAt,
		insertTask,
		cancelInsert,
		endInsert,
	}
}
