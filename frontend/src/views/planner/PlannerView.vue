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
						:variant="viewMode === 'month' ? 'primary' : 'secondary'"
						:shadow="false"
						@click="viewMode = 'month'"
					>
						{{ $t('planner.month') }}
					</XButton>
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

				<BaseButton
					class="sidebar-toggle"
					:class="{'is-active': sidebarVisible}"
					:aria-label="sidebarVisible ? $t('planner.hideSidebar') : $t('planner.showSidebar')"
					:aria-pressed="sidebarVisible"
					@click="sidebarVisible = !sidebarVisible"
				>
					<Icon icon="table-columns" />
				</BaseButton>

				<div
					v-if="viewMode !== 'month'"
					class="zoom-controls"
				>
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

		<div class="planner-body">
			<PlannerSidebar
				v-if="sidebarVisible"
				v-model:filter="sidebarFilter"
				v-model:sort="sidebarSort"
				:tasks="sidebarTasks"
				:overdue-tasks="overdueTasks"
				@openTask="openTask"
				@unschedule="unscheduleTask"
			/>
			<MonthGrid
				v-if="viewMode === 'month'"
				:days="days"
				:tasks="visibleGridTasks"
				:month="monthStart.toDate()"
				@openTask="openTask"
				@dropAllDay="onDropAllDay"
				@createAllDay="onCreateAllDay"
			/>
			<CalendarGrid
				v-else
				:days="days"
				:tasks="visibleGridTasks"
				:slot-minutes="slotMinutes"
				:day-start-hour="dayStartHour"
				:day-end-hour="dayEndHour"
				:px-per-hour="pxPerHour"
				:auto-fit="!userZoomed"
				@openTask="openTask"
				@updateBlock="onUpdateBlock"
				@dropTask="onDropTask"
				@dropAllDay="onDropAllDay"
				@navigate="slideDays"
				@createTask="onCreateTask"
				@createAllDay="onCreateAllDay"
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
import {computed, onMounted, provide, ref, watch, watchEffect} from 'vue'
import {useRouter} from 'vue-router'
import {useI18n} from 'vue-i18n'
import {useEventListener, useStorage} from '@vueuse/core'
import dayjs from 'dayjs'

import type {TaskResponse} from '@/client/queries/tasks'
import type {Task} from '@/client/generated'
import BaseButton from '@/components/base/BaseButton.vue'
import Loading from '@/components/misc/Loading.vue'
import Message from '@/components/misc/Message.vue'
import PlannerSidebar from './PlannerSidebar.vue'
import PlannerSettings from './PlannerSettings.vue'
import PlannerCreateTaskModal from './PlannerCreateTaskModal.vue'
import CalendarGrid from './grid/CalendarGrid.vue'
import MonthGrid from './grid/MonthGrid.vue'

import {parseDateOrNull} from '@/helpers/parseDateOrNull'
import {setTitle} from '@/helpers/setTitle'
import {formatDate} from '@/helpers/time/formatDate'
import {useAuthStore} from '@/stores/auth'
import {useBaseStore} from '@/stores/base'
import type {TaskFilterParams} from '@/client/queries/tasks'
import {useCalendarSettings} from './helpers/useCalendarSettings'
import {usePlannerTimeFormatter} from './helpers/usePlannerTimeFormatter'
import {usePlannerTasks, type PlannerRange, type PlannerSidebarSort, PLANNER_SIDEBAR_SORTS, DEFAULT_PLANNER_SIDEBAR_SORT} from './helpers/usePlannerTasks'
import {
	PLANNER_DRAG_PREVIEW,
	PLANNER_QUICK_DONE,
	PLANNER_VIEW_MODES,
	type PlannerViewMode,
} from './helpers/types'
import {atMinutesOfDay, daysBetween, monthGridDays, moveTaskByDays} from './helpers/plannerDates'
import {durationToKeep, slotSecondsFor} from './helpers/plannerDuration'
import {plannedBlockSeconds} from '@/helpers/time/taskDuration'

const router = useRouter()
const {t} = useI18n({useScope: 'global'})
const {settings} = useCalendarSettings()
const authStore = useAuthStore()
const baseStore = useBaseStore()

const viewMode = useStorage<PlannerViewMode>('planner-view-mode', 'week')
// An earlier build only stored 'week' | 'day'; reset anything unrecognised.
if (!PLANNER_VIEW_MODES.includes(viewMode.value)) {
	viewMode.value = 'week'
}
const anchor = ref(new Date())
// filter_include_nulls must be defined: Filters.vue binds it to a Boolean
// FancyCheckbox, which warns on undefined.
const sidebarFilter = ref<TaskFilterParams>({filter: '', q: '', filter_include_nulls: false} as TaskFilterParams)
const sidebarSort = useStorage<PlannerSidebarSort>('planner-sidebar-sort', DEFAULT_PLANNER_SIDEBAR_SORT)
// An earlier build stored this as an object; reset any value that isn't a known option.
if (!PLANNER_SIDEBAR_SORTS.includes(sidebarSort.value)) {
	sidebarSort.value = DEFAULT_PLANNER_SIDEBAR_SORT
}

const sidebarVisible = useStorage('planner-sidebar-visible', true)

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
	const weekStart = authStore.settings.week_start ?? 0
	const day = dayjs(date).startOf('day')
	const diff = (day.day() - weekStart + 7) % 7
	return day.subtract(diff, 'day')
}

const monthStart = computed(() => dayjs(anchor.value).startOf('month'))

const days = computed<Date[]>(() => {
	if (viewMode.value === 'month') {
		return monthGridDays(monthStart.value, authStore.settings.week_start ?? 0)
	}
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
	if (viewMode.value === 'month') {
		return formatDate(monthStart.value.toDate(), 'MMMM YYYY')
	}
	if (viewMode.value === 'day') {
		return formatDate(anchor.value, 'LL')
	}
	const first = days.value[0]
	const last = days.value[days.value.length - 1]
	return `${formatDate(first, 'll')} – ${formatDate(last, 'll')}`
})

const overdueEnabled = computed(() => settings.value.showOverdue)
const {sidebarTasks, gridTasks, overdueTasks, isLoading, loadError, updateTask, scheduleTask, toggleDone, isLingering, refresh} = usePlannerTasks(range, sidebarFilter, sidebarSort, overdueEnabled)

function findTask(taskId: number): TaskResponse | undefined {
	return gridTasks.value.get(taskId)
		?? sidebarTasks.value.find(t => t.id === taskId)
		?? overdueTasks.value.find(t => t.id === taskId)
}

const visibleGridTasks = computed(() =>
	[...gridTasks.value.values()].filter(task => settings.value.showDone || !task.done || isLingering(task.id)),
)

provide(PLANNER_QUICK_DONE, {
	toggle: toggleDone,
	// Only a task that is done right now fades: a repeating task comes back
	// from the server open again, at its next occurrence. Done tasks stay on
	// the grid when the user shows them, but never in the open-task sidebar.
	isLeaving: (task, surface) => task.done
		&& isLingering(task.id)
		&& (surface === 'sidebar' || !settings.value.showDone),
})

// Guard the duration/slot inputs: a stray 0 or blank would yield NaN positions
// and invalid dates downstream.
const slotMinutes = computed(() => Math.max(Math.round(settings.value.slotMinutes) || 0, 5))
const defaultDurationMinutes = computed(() => Math.max(Math.round(settings.value.defaultDurationMinutes) || 0, 5))

const dragPreviewSeconds = ref<number | null>(null)
provide(PLANNER_DRAG_PREVIEW, {
	seconds: dragPreviewSeconds,
	start: task => dragPreviewSeconds.value = slotSecondsFor(task, defaultDurationMinutes.value),
})
// On the document, as the row or chip a drag started on can be gone by the time it ends.
useEventListener(document, ['dragend', 'drop'], () => dragPreviewSeconds.value = null, {capture: true})

// Page by the visible window (month=1 month, day=1, full week=7, rolling=daysToShow).
function page(direction: 1 | -1) {
	anchor.value = viewMode.value === 'month'
		? monthStart.value.add(direction, 'month').toDate()
		: dayjs(anchor.value).add(direction * days.value.length, 'day').toDate()
}

function goPrev() {
	page(-1)
}

function goNext() {
	page(1)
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

function hasPastDue(task: TaskResponse | undefined): boolean {
	const dueDate = task && parseDateOrNull(task.due_date)
	return !!dueDate && dayjs(dueDate).isBefore(dayjs().startOf('day'))
}

function onDropTask({taskId, minutes, day}: {taskId: number, minutes: number, day: Date}) {
	const start = atMinutesOfDay(day, minutes)
	// A task takes up as much time as it lasts; the default is for tasks that don't say.
	const seconds = slotSecondsFor(findTask(taskId), defaultDurationMinutes.value)
	const end = start.add(seconds, 'second')
	const partial: Parameters<typeof updateTask>[0] = {
		id: taskId,
		start_date: start.toDate(),
		end_date: end.toDate(),
		duration: seconds,
	}
	// Rescheduling an overdue task also defers its missed deadline — otherwise
	// it would stay "overdue" despite now being planned. Future deadlines are
	// left alone: timeboxing work doesn't move its due date.
	if (hasPastDue(findTask(taskId))) {
		partial.due_date = end.toDate()
	}
	updateTask(partial)
}

// Unscheduling must clear the due date too: any remaining date re-files the
// task into the grid, so the drop onto the sidebar would silently no-op.
function unscheduleTask(taskId: number) {
	const task = findTask(taskId)
	// Dropping an already-unscheduled task back onto the sidebar changes nothing.
	if (task && !parseDateOrNull(task.start_date) && !parseDateOrNull(task.end_date) && !parseDateOrNull(task.due_date)) {
		return
	}
	updateTask({
		id: taskId,
		start_date: null,
		end_date: null,
		due_date: null,
		duration: durationToKeep(task),
	})
}

function onUpdateBlock({taskId, start, end}: {taskId: number, start: Date | null, end: Date | null}) {
	// Blocks only emit null dates when dropped on the sidebar → unschedule.
	if (start === null && end === null) {
		unscheduleTask(taskId)
		return
	}
	// A moved or resized slot is how long the task takes now. Without a slot (the all-day row)
	// the task keeps the length it had.
	updateTask({
		id: taskId,
		start_date: start,
		end_date: end,
		duration: plannedBlockSeconds({start_date: start, end_date: end}) ?? durationToKeep(findTask(taskId)),
	})
}

function onDropAllDay({taskId, day, fromDay}: {taskId: number, day: Date, fromDay?: Date}) {
	const midnight = dayjs(day).startOf('day').toDate()
	const task = findTask(taskId)
	// A chip dragged from one day to another moves by that many days: a timed
	// task keeps its time, a task over several days its length.
	if (task && fromDay) {
		const days = daysBetween(fromDay, day)
		const moved = moveTaskByDays(task, days)
		if (days === 0 || Object.keys(moved).length === 0) {
			return
		}
		const partial: Parameters<typeof updateTask>[0] = {id: taskId, ...moved}
		if (!moved.due_date && hasPastDue(task)) {
			partial.due_date = moved.end_date ?? moved.start_date
		}
		updateTask(partial)
		return
	}
	// A due-only task dropped on a day keeps its due-only nature: the drag
	// moves the deadline instead of converting it to an all-day span.
	if (task && !parseDateOrNull(task.start_date) && !parseDateOrNull(task.end_date) && parseDateOrNull(task.due_date)) {
		updateTask({id: taskId, due_date: midnight})
		return
	}
	// All-day = start and end pinned to midnight of that day.
	const partial: Parameters<typeof updateTask>[0] = {
		id: taskId,
		start_date: midnight,
		end_date: midnight,
		duration: durationToKeep(task),
	}
	if (hasPastDue(task)) {
		partial.due_date = midnight
	}
	updateTask(partial)
}

const formatTime = usePlannerTimeFormatter()

// The pending create gesture: target dates plus a label shown in the modal.
// null while no create is in flight (and drives whether the modal is mounted).
const createCtx = ref<{startDate: Date, endDate: Date, label: string} | null>(null)

function onCreateTask({day, startMinutes, endMinutes}: {day: Date, startMinutes: number, endMinutes: number | null}) {
	const start = atMinutesOfDay(day, startMinutes)
	const end = endMinutes !== null
		? atMinutesOfDay(day, endMinutes)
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

// AddTask emits the whole batch at once, so every line of a multi-line input
// lands in the same painted slot.
async function onCreated(tasks: Task[]) {
	const ctx = createCtx.value
	if (!ctx) {
		return
	}
	createCtx.value = null
	const slotSeconds = plannedBlockSeconds({start_date: ctx.startDate, end_date: ctx.endDate})
	await Promise.all(tasks.map(task => {
		if (task.id === undefined) {
			return
		}
		if (slotSeconds === null) {
			return scheduleTask(task.id, {start_date: ctx.startDate, end_date: ctx.endDate})
		}
		// A duration typed with the title ("for 2h") says more than the slot that was painted.
		const seconds = task.duration || slotSeconds
		return scheduleTask(task.id, {
			start_date: ctx.startDate,
			end_date: dayjs(ctx.startDate).add(seconds, 'second').toDate(),
			duration: seconds,
		})
	}))
	await refresh()
}

function openTask(taskId: number) {
	router.push({
		name: 'task.detail',
		params: {id: taskId},
		state: {backdropView: router.currentRoute.value.fullPath},
	})
}

// Standalone page: drop any stale project so the app header shows the planner
// title instead of the last visited project.
onMounted(() => baseStore.setCurrentProject(null))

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

.sidebar-toggle {
	display: inline-flex;
	padding: .25rem .4rem;
	border-radius: $radius;
	color: var(--grey-500);

	&:hover {
		color: var(--grey-700);
	}

	&.is-active {
		color: var(--primary);
	}
}

.planner-body {
	display: flex;
	gap: .75rem;
	flex: 1 1 auto;
	min-block-size: 0;
}
</style>

<style lang="scss">
// An item just marked done (block, chip or sidebar row): the tick draws first,
// then it fades out. Delay plus duration match QUICK_DONE_LINGER_MS, after
// which the done filter removes the item. Unscoped so every surface shares it.
.planner-view .is-completing {
	animation: planner-complete .25s ease .2s forwards;
	pointer-events: none;
}

@keyframes planner-complete {
	to {
		opacity: 0;
		transform: scale(.94);
	}
}

@media (prefers-reduced-motion: reduce) {
	.planner-view .is-completing {
		animation: none;
	}
}
</style>
