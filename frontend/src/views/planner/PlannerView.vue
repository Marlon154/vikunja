<template>
	<div class="planner-view">
		<header class="planner-toolbar">
			<h1 class="planner-heading">
				{{ $t('planner.title') }}
			</h1>

			<div class="toolbar-controls">
				<XButton
					variant="secondary"
					:shadow="false"
					@click="goToday"
				>
					{{ $t('planner.today') }}
				</XButton>
				<div class="nav-arrows">
					<BaseButton
						:aria-label="$t('planner.previous')"
						@click="goPrev"
					>
						<Icon icon="angle-left" />
					</BaseButton>
					<BaseButton
						:aria-label="$t('planner.next')"
						@click="goNext"
					>
						<Icon icon="angle-right" />
					</BaseButton>
				</div>
				<span class="range-label">{{ rangeLabel }}</span>

				<div class="mode-toggle">
					<XButton
						:variant="viewMode === 'week' ? 'primary' : 'secondary'"
						:shadow="false"
						@click="viewMode = 'week'"
					>
						{{ $t('planner.week') }}
					</XButton>
					<XButton
						:variant="viewMode === 'day' ? 'primary' : 'secondary'"
						:shadow="false"
						@click="viewMode = 'day'"
					>
						{{ $t('planner.day') }}
					</XButton>
				</div>

				<div class="zoom-controls">
					<BaseButton
						:aria-label="$t('planner.zoomOut')"
						@click="zoomOut"
					>
						<Icon icon="minus" />
					</BaseButton>
					<BaseButton
						:aria-label="$t('planner.zoomIn')"
						@click="zoomIn"
					>
						<Icon icon="plus" />
					</BaseButton>
				</div>

				<PlannerSettings />

				<Loading
					v-if="isLoading"
					class="planner-loading is-loading-small"
				/>
			</div>
		</header>

		<Message
			v-if="loadError"
			variant="danger"
			class="planner-error"
		>
			{{ $t('planner.loadError') }}
		</Message>

		<!-- Non-visual confirmation for keyboard moves/resizes: the focused block
		may be re-created elsewhere (or become a sidebar row), so a screen reader
		needs to hear where the task went. -->
		<p
			class="is-sr-only"
			role="status"
		>
			{{ announcement }}
		</p>

		<div
			ref="plannerBodyEl"
			class="planner-body"
		>
			<PlannerSidebar
				v-model:filter="sidebarFilter"
				v-model:sort="sidebarSort"
				:tasks="sidebarTasks"
				:overdue-tasks="overdueTasks"
				:insert-mode="insertTarget !== null"
				@openTask="openTask"
				@unschedule="unscheduleTask"
				@schedule="onInsertSchedule"
				@cancelInsert="onInsertCancel"
			/>
			<CalendarGrid
				ref="gridRef"
				:days="days"
				:tasks="visibleGridTasks"
				:slot-minutes="slotMinutes"
				:day-start-hour="dayStartHour"
				:day-end-hour="dayEndHour"
				:px-per-hour="pxPerHour"
				:auto-fit="!userZoomed"
				:default-duration-minutes="defaultDurationMinutes"
				:insert-active="insertTarget !== null"
				@openTask="openTask"
				@updateBlock="onUpdateBlock"
				@dropTask="onDropTask"
				@dropAllDay="onDropAllDay"
				@navigate="slideDays"
				@createTask="onCreateTask"
				@createAllDay="onCreateAllDay"
				@insertAt="onInsertAt"
				@cursorMove="onCursorMove"
				@update:pxPerHour="value => pxPerHour = value"
			/>
		</div>

		<PlannerCreateTaskModal
			v-if="createCtx"
			:context="createCtx.label"
			@created="onCreated"
			@close="createCtx = null"
		/>
	</div>
</template>

<script setup lang="ts">
import {computed, nextTick, onMounted, ref, watch, watchEffect} from 'vue'
import {useRouter} from 'vue-router'
import {useI18n} from 'vue-i18n'
import {useEventListener, useStorage} from '@vueuse/core'
import dayjs from 'dayjs'

import type {ITask} from '@/modelTypes/ITask'
import BaseButton from '@/components/base/BaseButton.vue'
import Loading from '@/components/misc/Loading.vue'
import Message from '@/components/misc/Message.vue'
import PlannerSidebar from './PlannerSidebar.vue'
import PlannerSettings from './PlannerSettings.vue'
import PlannerCreateTaskModal from './PlannerCreateTaskModal.vue'
import CalendarGrid from './grid/CalendarGrid.vue'

import {setTitle} from '@/helpers/setTitle'
import {formatDate} from '@/helpers/time/formatDate'
import {useAuthStore} from '@/stores/auth'
import {useBaseStore} from '@/stores/base'
import type {TaskFilterParams} from '@/services/taskCollection'
import {useCalendarSettings} from './helpers/useCalendarSettings'
import {usePlannerTimeFormatter} from './helpers/usePlannerTimeFormatter'
import {usePlannerTasks, type PlannerRange, type PlannerSidebarSort, PLANNER_SIDEBAR_SORTS, DEFAULT_PLANNER_SIDEBAR_SORT} from './helpers/usePlannerTasks'

const router = useRouter()
const {t} = useI18n({useScope: 'global'})
const {settings} = useCalendarSettings()
const authStore = useAuthStore()
const baseStore = useBaseStore()

const viewMode = useStorage<'week' | 'day'>('planner-view-mode', 'week')
const anchor = ref(new Date())
// filter_include_nulls must be defined: Filters.vue binds it to a Boolean
// FancyCheckbox, which warns on undefined.
const sidebarFilter = ref<TaskFilterParams>({filter: '', s: '', filter_include_nulls: false} as TaskFilterParams)
const sidebarSort = useStorage<PlannerSidebarSort>('planner-sidebar-sort', DEFAULT_PLANNER_SIDEBAR_SORT)
// An earlier build stored this as an object; reset any value that isn't a known option.
if (!PLANNER_SIDEBAR_SORTS.includes(sidebarSort.value)) {
	sidebarSort.value = DEFAULT_PLANNER_SIDEBAR_SORT
}

const pxPerHour = useStorage('planner-px-per-hour', 48)
const userZoomed = useStorage('planner-user-zoomed', false)

// "HH:MM" working-hour strings → fractional hours for the grid's zoom/scroll.
function hoursFromTime(time: string): number {
	const [h, m] = (time || '0:0').split(':').map(Number)
	return (h || 0) + (m || 0) / 60
}
const dayStartHour = computed(() => hoursFromTime(settings.value.dayStart))
const dayEndHour = computed(() => hoursFromTime(settings.value.dayEnd))

// A manual zoom sticks (disables auto-fit), but changing the working hours is
// an explicit request for a new visible window — let auto-fit apply it.
watch([dayStartHour, dayEndHour], () => userZoomed.value = false)

// Respect the user's configured first day of the week (0 = Sunday … 6 = Saturday).
function startOfWeek(date: Date): dayjs.Dayjs {
	const weekStart = authStore.settings.weekStart ?? 0
	const day = dayjs(date).startOf('day')
	const diff = (day.day() - weekStart + 7) % 7
	return day.subtract(diff, 'day')
}

const days = computed<Date[]>(() => {
	if (viewMode.value === 'day') {
		return [dayjs(anchor.value).startOf('day').toDate()]
	}
	if (settings.value.fullWeek) {
		const start = startOfWeek(anchor.value)
		return Array.from({length: 7}, (_, i) => start.add(i, 'day').toDate())
	}
	const count = Math.min(Math.max(settings.value.daysToShow || 7, 1), 31)
	const start = dayjs(anchor.value).startOf('day')
	return Array.from({length: count}, (_, i) => start.add(i, 'day').toDate())
})

const range = computed<PlannerRange>(() => ({
	from: days.value[0],
	to: dayjs(days.value[days.value.length - 1]).endOf('day').toDate(),
}))

const rangeLabel = computed(() => {
	if (viewMode.value === 'day') {
		return formatDate(anchor.value, 'LL')
	}
	const first = days.value[0]
	const last = days.value[days.value.length - 1]
	return `${formatDate(first, 'll')} – ${formatDate(last, 'll')}`
})

const overdueEnabled = computed(() => settings.value.showOverdue)
const {sidebarTasks, gridTasks, overdueTasks, isLoading, loadError, updateTask, scheduleTask} = usePlannerTasks(range, sidebarFilter, sidebarSort, overdueEnabled)

function findTask(taskId: number): ITask | undefined {
	return gridTasks.value.get(taskId)
		?? sidebarTasks.value.find(t => t.id === taskId)
		?? overdueTasks.value.find(t => t.id === taskId)
}

const visibleGridTasks = computed(() =>
	[...gridTasks.value.values()].filter(task => settings.value.showDone || !task.done),
)

// Guard the duration/slot inputs: a stray 0 or blank would yield NaN positions
// and invalid dates downstream.
const slotMinutes = computed(() => Math.max(Math.round(settings.value.slotMinutes) || 0, 5))
const defaultDurationMinutes = computed(() => Math.max(Math.round(settings.value.defaultDurationMinutes) || 0, 5))

// Page by the visible window (day=1, full week=7, rolling=daysToShow).
function goPrev() {
	anchor.value = dayjs(anchor.value).subtract(days.value.length, 'day').toDate()
}

function goNext() {
	anchor.value = dayjs(anchor.value).add(days.value.length, 'day').toDate()
}

function goToday() {
	anchor.value = new Date()
}

// Horizontal swipe/scroll slides the window. In a date-aligned full week a
// one-day shift is invisible (the week snaps back), so page by a whole week
// there; rolling and day views slide a day at a time.
function slideDays(delta: number) {
	const unit = viewMode.value === 'week' && settings.value.fullWeek ? 'week' : 'day'
	anchor.value = dayjs(anchor.value).add(delta, unit).toDate()
}

function zoomIn() {
	userZoomed.value = true
	pxPerHour.value = Math.min(pxPerHour.value + 12, 200)
}

function zoomOut() {
	userZoomed.value = true
	pxPerHour.value = Math.max(pxPerHour.value - 12, 16)
}

function hasPastDue(task: ITask | undefined): boolean {
	return !!task?.dueDate && dayjs(task.dueDate).isBefore(dayjs().startOf('day'))
}

const plannerBodyEl = ref<HTMLElement | null>(null)
const announcement = ref('')

function isMidnight(date: Date): boolean {
	return dayjs(date).hour() === 0 && dayjs(date).minute() === 0
}

function announceScheduled(taskId: number, start: Date, end: Date) {
	const task = findTask(taskId)
	if (!task) {
		return
	}
	announcement.value = start.getTime() === end.getTime() && isMidnight(start)
		? t('planner.a11y.taskScheduledAllDay', {task: task.title, date: formatDate(start, 'll')})
		: t('planner.a11y.taskScheduled', {
			task: task.title,
			date: formatDate(start, 'll'),
			from: formatTime.value(start),
			to: formatTime.value(end),
		})
}

// A schedule change re-creates the focused element (day moves re-parent the
// block into another column, unscheduling turns it into a sidebar row), which
// would silently drop keyboard focus to <body>. If the mutated task's element
// was focused, put focus back on its new element after the optimistic
// re-render — preferring the same kind of element, since an overdue task can
// have both a sidebar row and a grid block at once.
function restoreFocus(taskId: number) {
	const active = document.activeElement
	if (!(active instanceof HTMLElement) || active.dataset.taskId !== String(taskId)) {
		return
	}
	nextTick(() => {
		const root = plannerBodyEl.value
		if (!root) {
			return
		}
		const kind = ['calendar-block', 'sidebar-task', 'all-day-chip'].find(c => active.classList.contains(c))
		const el = (kind ? root.querySelector<HTMLElement>(`.${kind}[data-task-id="${taskId}"]`) : null)
			?? root.querySelector<HTMLElement>(`[data-task-id="${taskId}"]`)
		el?.focus()
	})
}

function onDropTask({taskId, minutes, day, durationMinutes}: {taskId: number, minutes: number, day: Date, durationMinutes?: number}) {
	const start = dayjs(day).startOf('day').add(minutes, 'minute')
	const end = start.add(durationMinutes ?? defaultDurationMinutes.value, 'minute')
	const partial: Parameters<typeof updateTask>[0] = {id: taskId, startDate: start.toDate(), endDate: end.toDate()}
	// Rescheduling an overdue task also defers its missed deadline — otherwise
	// it would stay "overdue" despite now being planned. Future deadlines are
	// left alone: timeboxing work doesn't move its due date.
	if (hasPastDue(findTask(taskId))) {
		partial.dueDate = end.toDate()
	}
	announceScheduled(taskId, start.toDate(), end.toDate())
	updateTask(partial)
	restoreFocus(taskId)
}

// Unscheduling must clear the due date too: any remaining date re-files the
// task into the grid, so the drop onto the sidebar would silently no-op.
function unscheduleTask(taskId: number) {
	const task = findTask(taskId)
	// Dropping an already-unscheduled task back onto the sidebar changes nothing.
	if (task && !task.startDate && !task.endDate && !task.dueDate) {
		return
	}
	if (task) {
		announcement.value = t('planner.a11y.taskUnscheduled', {task: task.title})
	}
	updateTask({id: taskId, startDate: null, endDate: null, dueDate: null})
	restoreFocus(taskId)
}

function onUpdateBlock({taskId, start, end}: {taskId: number, start: Date | null, end: Date | null}) {
	// Blocks only emit null dates (always both) when unscheduling — a pointer
	// drop on the sidebar or the delete key.
	if (start === null || end === null) {
		unscheduleTask(taskId)
		return
	}
	announceScheduled(taskId, start, end)
	updateTask({id: taskId, startDate: start, endDate: end})
	restoreFocus(taskId)
}

function onDropAllDay({taskId, day}: {taskId: number, day: Date}) {
	const midnight = dayjs(day).startOf('day').toDate()
	const task = findTask(taskId)
	announceScheduled(taskId, midnight, midnight)
	// A due-only task dropped on a day keeps its due-only nature: the drag
	// moves the deadline instead of converting it to an all-day span.
	if (task && !task.startDate && !task.endDate && task.dueDate) {
		updateTask({id: taskId, dueDate: midnight})
		restoreFocus(taskId)
		return
	}
	// All-day = start and end pinned to midnight of that day.
	const partial: Parameters<typeof updateTask>[0] = {id: taskId, startDate: midnight, endDate: midnight}
	if (hasPastDue(task)) {
		partial.dueDate = midnight
	}
	updateTask(partial)
	restoreFocus(taskId)
}

const formatTime = usePlannerTimeFormatter()

// The pending create gesture: target dates plus a label shown in the modal.
// null while no create is in flight (and drives whether the modal is mounted).
const createCtx = ref<{startDate: Date, endDate: Date, label: string} | null>(null)

function onCreateTask({day, startMinutes, endMinutes}: {day: Date, startMinutes: number, endMinutes: number | null}) {
	const base = dayjs(day).startOf('day')
	const start = base.add(startMinutes, 'minute')
	const end = endMinutes !== null
		? base.add(endMinutes, 'minute')
		: start.add(defaultDurationMinutes.value, 'minute')
	createCtx.value = {
		startDate: start.toDate(),
		endDate: end.toDate(),
		label: `${formatDate(start.toDate(), 'll')} · ${formatTime.value(start.toDate())} – ${formatTime.value(end.toDate())}`,
	}
}

function onCreateAllDay({day}: {day: Date}) {
	const midnight = dayjs(day).startOf('day').toDate()
	createCtx.value = {
		startDate: midnight,
		endDate: midnight,
		label: t('planner.createAllDay', {date: formatDate(day, 'll')}),
	}
}

// AddTask emits one `taskAdded` per line synchronously, so schedule each into
// the same painted slot and close once after the batch (nulling createCtx here
// would drop every task after the first).
function onCreated(task: ITask) {
	const ctx = createCtx.value
	if (!ctx) {
		return
	}
	scheduleTask(task, {startDate: ctx.startDate, endDate: ctx.endDate})
	nextTick(() => createCtx.value = null)
}

function openTask(taskId: number) {
	router.push({
		name: 'task.detail',
		params: {id: taskId},
		state: {backdropView: router.currentRoute.value.fullPath},
	})
}

const gridRef = ref<InstanceType<typeof CalendarGrid> | null>(null)

function slotLabel(day: Date, minutes: number): string {
	const at = dayjs(day).startOf('day').add(minutes, 'minute').toDate()
	return `${formatDate(at, 'll')}, ${formatTime.value(at)}`
}

// Read out the slot cursor's position and size as it moves — the dashed
// rectangle is invisible to a screen reader.
function onCursorMove({day, minutes, span}: {day: Date, minutes: number, span: number}) {
	announcement.value = t('planner.a11y.cursorAt', {slot: slotLabel(day, minutes), minutes: span})
}

// 'i' on the grid: remember the cursor slot and hand focus to the sidebar,
// where Enter on a row schedules that task into the slot (Esc backs out).
const insertTarget = ref<{day: Date, minutes: number, span: number} | null>(null)

function onInsertAt({day, minutes, span}: {day: Date, minutes: number, span: number}) {
	if (sidebarTasks.value.length === 0) {
		announcement.value = t('planner.a11y.insertEmpty')
		return
	}
	insertTarget.value = {day, minutes, span}
	announcement.value = t('planner.a11y.insertPick', {slot: slotLabel(day, minutes)})
	nextTick(() => plannerBodyEl.value?.querySelector<HTMLElement>('.task-list:not(.overdue-list) .sidebar-task')?.focus())
}

function onInsertSchedule(taskId: number) {
	const target = insertTarget.value
	insertTarget.value = null
	if (target) {
		onDropTask({taskId, minutes: target.minutes, day: target.day, durationMinutes: target.span})
	}
}

function onInsertCancel() {
	insertTarget.value = null
	announcement.value = t('planner.a11y.insertCancelled')
	gridRef.value?.focusCursor()
}

// View-level keys: ←/→ page the visible window like the toolbar arrows, and
// 'a'/'i' jump straight to the grid cursor to create or insert — the fast way
// in without tabbing through the sidebar. Skip when the key belongs to
// something else: a focused block/row handles its own keys (and prevents
// default), inputs keep their characters and caret movement, and neither the
// task-detail overlay (the planner stays mounted underneath) nor the create
// modal nor a pending insert may act on the background.
useEventListener(document, 'keydown', (event: KeyboardEvent) => {
	const key = event.key.toLowerCase()
	if (!['arrowleft', 'arrowright', 'a', 'i'].includes(key)) {
		return
	}
	if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
		return
	}
	if (createCtx.value || insertTarget.value || router.currentRoute.value.name !== 'planner.index') {
		return
	}
	const target = event.target as HTMLElement | null
	if (target?.closest('input, textarea, select, [contenteditable="true"], .calendar-block, .sidebar-task, .all-day-chip')) {
		return
	}
	event.preventDefault()
	if (key === 'arrowleft') {
		goPrev()
	} else if (key === 'arrowright') {
		goNext()
	} else if (key === 'a') {
		gridRef.value?.triggerCreate()
	} else {
		gridRef.value?.triggerInsert()
	}
})

// Standalone page: drop any stale project so the app header shows the planner
// title instead of the last visited project.
onMounted(() => baseStore.handleSetCurrentProject({project: null}))

watchEffect(() => setTitle(t('planner.title')))
</script>

<style lang="scss" scoped>
.planner-view {
	display: flex;
	flex-direction: column;
	block-size: calc(100vh - #{$navbar-height} - 1.5rem);
}

.planner-toolbar {
	display: flex;
	align-items: center;
	justify-content: space-between;
	flex-wrap: wrap;
	gap: .5rem;
	margin-block-end: .75rem;
}

.planner-heading {
	font-size: 1.4rem;
	font-weight: 700;
}

.toolbar-controls {
	display: flex;
	align-items: center;
	gap: .5rem;
	flex-wrap: wrap;
}

.nav-arrows {
	display: flex;
	gap: .25rem;
}

.range-label {
	font-weight: 600;
	min-inline-size: 11rem;
	text-align: center;
}

// A small inline refresh indicator in the toolbar; override the component's
// large default min sizes (meant for full-page use).
.planner-loading {
	min-block-size: 0 !important;
	min-inline-size: 0 !important;
	inline-size: 1.75rem;
	block-size: 1.75rem;
}

.planner-error {
	margin-block-end: .75rem;
}

.mode-toggle {
	display: flex;
	gap: .25rem;
}

.zoom-controls {
	display: flex;
	gap: .25rem;
}

.planner-body {
	display: flex;
	gap: .75rem;
	flex: 1 1 auto;
	min-block-size: 0;
}
</style>
