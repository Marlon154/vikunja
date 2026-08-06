<template>
	<div
		class="planner-view"
		:class="{'is-placing': picked !== null, 'is-scoped': scope}"
	>
		<header class="planner-toolbar">
			<h1
				v-if="!scope"
				class="planner-heading"
			>
				{{ $t('planner.title') }}
			</h1>

			<div class="toolbar-controls">
				<div class="toolbar-group toolbar-nav">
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
				</div>

				<div class="toolbar-group toolbar-view">
					<div class="mode-toggle">
						<XButton
							:variant="viewMode === 'month' ? 'primary' : 'secondary'"
							:shadow="false"
							@click="setViewMode('month')"
						>
							{{ $t('planner.month') }}
						</XButton>
						<XButton
							:variant="viewMode === 'week' ? 'primary' : 'secondary'"
							:shadow="false"
							@click="setViewMode('week')"
						>
							{{ weekLabel }}
						</XButton>
						<XButton
							:variant="viewMode === 'day' ? 'primary' : 'secondary'"
							:shadow="false"
							@click="setViewMode('day')"
						>
							{{ $t('planner.day') }}
						</XButton>
					</div>

					<BaseButton
						class="sidebar-toggle"
						:class="{'is-active': sidebarOpen}"
						:aria-label="sidebarOpen ? $t('planner.hideSidebar') : $t('planner.showSidebar')"
						:aria-pressed="sidebarOpen"
						@click="toggleSidebar"
					>
						<Icon icon="table-columns" />
						<span
							v-if="isMobile && sidebarCount > 0"
							class="sidebar-count"
						>{{ sidebarCount }}</span>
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

					<PlannerSettings :busy="busySetting" />

					<Loading
						v-if="isLoading"
						class="planner-loading is-loading-small"
					/>
				</div>
			</div>
		</header>

		<Message
			v-if="loadError"
			variant="danger"
			class="planner-error"
		>
			{{ $t('planner.loadError') }}
		</Message>

		<div
			v-if="picked"
			class="placement-bar"
			role="status"
		>
			<span class="placement-text">
				{{ $t('planner.placeHint', {task: picked.title}) }}
				<span
					v-if="placementSeconds"
					class="placement-duration"
				>{{ formatDuration(placementSeconds) }}</span>
			</span>
			<XButton
				variant="secondary"
				:shadow="false"
				@click="picked = null"
			>
				{{ $t('misc.cancel') }}
			</XButton>
		</div>

		<div
			v-else-if="insertLabel"
			class="placement-bar"
		>
			<span class="placement-text">{{ insertLabel }}</span>
			<XButton
				variant="secondary"
				:shadow="false"
				@click="cancelInsert"
			>
				{{ $t('misc.cancel') }}
			</XButton>
		</div>

		<!-- The keys move things without a pointer to look at, so they say what they did. -->
		<p
			class="is-sr-only"
			role="status"
			data-cy="plannerAnnouncement"
		>
			{{ announcement }}
		</p>

		<div
			ref="bodyEl"
			class="planner-body"
		>
			<div
				v-if="isMobile && sidebarOpen"
				class="sidebar-backdrop"
				@click="sheetOpen = false"
			/>
			<PlannerSidebar
				v-if="sidebarOpen"
				v-model:filter="sidebarFilter"
				v-model:sort="sidebarSort"
				:view="scope?.view"
				:show-saved-filters="!scope"
				:tasks="sidebarTasks"
				:overdue-tasks="overdueTasks"
				:missed-plan-tasks="missedPlanTasks"
				:sheet="isMobile"
				:insert-mode="isInserting"
				@openTask="openTask"
				@unschedule="unscheduleTask"
				@schedule="insertTask"
				@close="sheetOpen = false"
			/>
			<MonthGrid
				v-if="viewMode === 'month'"
				:days="days"
				:tasks="shownGridTasks"
				:month="monthStart.toDate()"
				:work-days="workWeek ? workDays : null"
				:opened-weekdays="openedWeekdays"
				@openTask="openTask"
				@dropAllDay="onDropMonthDay"
				@createAllDay="onCreateAllDay"
				@openWeekday="weekday => openedWeekdays.add(weekday)"
				@foldWeekday="weekday => openedWeekdays.delete(weekday)"
			/>
			<CalendarGrid
				v-else
				ref="gridRef"
				:days="days"
				:tasks="shownGridTasks"
				:slot-minutes="slotMinutes"
				:day-start-hour="dayStartHour"
				:day-end-hour="dayEndHour"
				:px-per-hour="pxPerHour"
				:auto-fit="!userZoomed"
				:now-signal="nowSignal"
				:work-days="workWeek && viewMode === 'week' ? workDays : null"
				:opened-days="openedDays"
				:default-duration-minutes="defaultDurationMinutes"
				:insert-active="isInserting"
				@openTask="openTask"
				@updateBlock="onUpdateBlock"
				@dropTask="onDropTask"
				@dropAllDay="onDropAllDay"
				@navigate="slideDays"
				@page="page"
				@createTask="onCreateTask"
				@createAllDay="onCreateAllDay"
				@update:pxPerHour="value => pxPerHour = value"
				@openDay="key => openedDays.add(key)"
				@foldDay="key => openedDays.delete(key)"
				@cursorMove="onCursorMove"
				@insertAt="onInsertAt"
			/>
		</div>

		<PlanSubtasksModal
			v-if="sequenceCtx"
			:parent="sequenceCtx.parent"
			:steps="sequenceCtx.steps"
			@answer="answerSequence"
		/>

		<PlannerCreateTaskModal
			v-if="createCtx"
			:context="createCtx.label"
			@created="onCreated"
			@close="createCtx = null"
		/>
	</div>
</template>

<script setup lang="ts">
import {computed, nextTick, provide, reactive, ref, watch} from 'vue'
import {useRoute, useRouter} from 'vue-router'
import {useI18n} from 'vue-i18n'
import {useStorage} from '@vueuse/core'
import {useQueryClient} from '@tanstack/vue-query'
import dayjs from 'dayjs'

import {ensureProjects} from '@/client/queries/projects'
import {taskQuery, type TaskResponse} from '@/client/queries/tasks'
import BaseButton from '@/components/base/BaseButton.vue'
import Loading from '@/components/misc/Loading.vue'
import Message from '@/components/misc/Message.vue'
import PlannerSidebar from './PlannerSidebar.vue'
import PlannerSettings from './PlannerSettings.vue'
import PlannerCreateTaskModal from './PlannerCreateTaskModal.vue'
import PlanSubtasksModal from './PlanSubtasksModal.vue'
import CalendarGrid from './grid/CalendarGrid.vue'
import MonthGrid from './grid/MonthGrid.vue'

import {formatDate} from '@/helpers/time/formatDate'
import {error} from '@/message'
import {useAuthStore} from '@/stores/auth'
import {useProjects} from '@/composables/useProjects'
import {useCurrentProject} from '@/composables/useCurrentProject'
import {useIncludeSubprojects} from '@/composables/useIncludeSubprojects'
import type {TaskFilterParams} from '@/client/queries/tasks'
import {useCalendarSettings} from './helpers/useCalendarSettings'
import type {PlannerHours} from './helpers/plannerRelations'
import {usePlannerGridActions} from './helpers/usePlannerGridActions'
import {usePlannerKeyboard} from './helpers/usePlannerKeyboard'
import {usePlannerRelations} from './helpers/usePlannerRelations'
import {
	usePlannerTasks,
	type PlannerRange,
	type PlannerSidebarSort,
	type PlannerTaskScope,
	PLANNER_SIDEBAR_SORTS,
	DEFAULT_PLANNER_SIDEBAR_SORT,
} from './helpers/usePlannerTasks'
import {
	PLANNER_TASK_ACCESS,
	PLANNER_VIEW_MODES,
	type PlannerViewMode,
} from './helpers/types'
import {
	canCreateInPlanner,
	canEditPlannerTask,
	projectWithDescendants,
	type PlannerAccessContext,
	type PlannerScope,
} from './helpers/plannerAccess'
import {
	PLANNER_DATE_PARAM,
	PLANNER_MODE_PARAM,
	PLANNER_PICK_PARAM,
	formatPlannerDate,
	parsePlannerDate,
	parsePlannerPick,
	parsePlannerMode,
	plannerQuery,
} from './helpers/plannerUrlState'
import {monthGridDays} from './helpers/plannerDates'
import {addWorkDays, workDayMask, workDayWindow} from './helpers/workWeek'
import {formatDuration} from '@/helpers/time/taskDuration'
import {useIsMobile} from '@/composables/useIsMobile'

const props = defineProps<{
	// A project view's planner shows that view's tasks only; without one, the planner page
	// shows every task.
	scope?: PlannerScope | null
}>()

const router = useRouter()
const route = useRoute()
const {t, locale} = useI18n({useScope: 'global'})
const {settings} = useCalendarSettings()
const authStore = useAuthStore()

// The mode this device used last, for when the url names none.
const storedViewMode = useStorage<PlannerViewMode>('planner-view-mode', 'week')
// An earlier build only stored 'week' | 'day'; reset anything unrecognised.
if (!PLANNER_VIEW_MODES.includes(storedViewMode.value)) {
	storedViewMode.value = 'week'
}

// The date and the mode are in the url, so a reload or a shared link opens the same page.
// While a task is open over the planner the route is the task's; the planner keeps out of it.
const plannerRouteName = route.name
const isPlannerRoute = () => route.name === plannerRouteName

const viewMode = ref<PlannerViewMode>(parsePlannerMode(route.query[PLANNER_MODE_PARAM]) ?? storedViewMode.value)
const anchor = ref(parsePlannerDate(route.query[PLANNER_DATE_PARAM]) ?? new Date())

function setViewMode(mode: PlannerViewMode) {
	viewMode.value = mode
	storedViewMode.value = mode
}

// Navigating replaces the url instead of adding to the history: back leaves the planner.
watch([anchor, viewMode], ([date, mode]) => {
	if (!isPlannerRoute()) {
		return
	}
	if (route.query[PLANNER_DATE_PARAM] === formatPlannerDate(date) && route.query[PLANNER_MODE_PARAM] === mode) {
		return
	}
	router.replace({query: plannerQuery(route.query, date, mode)})
})

// A url changed from outside (back and forward, an edited address) moves the planner along.
watch(() => [route.query[PLANNER_DATE_PARAM], route.query[PLANNER_MODE_PARAM]] as const, ([rawDate, rawMode]) => {
	if (!isPlannerRoute()) {
		return
	}
	const date = parsePlannerDate(rawDate)
	if (date && formatPlannerDate(date) !== formatPlannerDate(anchor.value)) {
		anchor.value = date
	}
	const mode = parsePlannerMode(rawMode)
	if (mode && mode !== viewMode.value) {
		viewMode.value = mode
	}
})
// filter_include_nulls must be defined: Filters.vue binds it to a Boolean
// FancyCheckbox, which warns on undefined.
const sidebarFilter = ref<TaskFilterParams>({filter: '', q: '', filter_include_nulls: false} as TaskFilterParams)
const sidebarSort = computed<PlannerSidebarSort>({
	get: () => PLANNER_SIDEBAR_SORTS.includes(settings.value.sidebar_sort) ? settings.value.sidebar_sort : DEFAULT_PLANNER_SIDEBAR_SORT,
	set: sort => settings.value.sidebar_sort = sort,
})

const isMobile = useIsMobile()
// A phone is too narrow for seven readable day columns.
const MOBILE_WEEK_DAYS = 3

const sidebarVisible = useStorage('planner-sidebar-visible', true)
// On a phone the sidebar is a sheet over the grid. It starts closed and is not remembered: the
// grid is what the page is for.
const sheetOpen = ref(false)
const sidebarOpen = computed(() => isMobile.value ? sheetOpen.value : sidebarVisible.value)

function toggleSidebar() {
	if (isMobile.value) {
		sheetOpen.value = !sheetOpen.value
	} else {
		sidebarVisible.value = !sidebarVisible.value
	}
}

const pxPerHour = useStorage('planner-px-per-hour', 48)
const userZoomed = useStorage('planner-user-zoomed', false)

// "HH:MM" working-hour strings → fractional hours for the grid's zoom/scroll.
function hoursFromTime(time: string): number {
	const [h, m] = (time || '0:0').split(':').map(Number)
	return (h || 0) + (m || 0) / 60
}
const dayStartHour = computed(() => hoursFromTime(settings.value.day_start))
const dayEndHour = computed(() => hoursFromTime(settings.value.day_end))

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

// The week view shows days from the anchor on instead of a calendar week.
const rollingWeek = computed(() => isMobile.value || settings.value.week_shape === 'days')

// Days outside the account's work week fold into strips, in the week and the month.
const workWeek = computed(() => settings.value.week_shape === 'work')
const workDays = computed(() => workDayMask(authStore.settings.work_days))
// A phone's work week counts work days, with the days off between them as strips.
const workDayPaging = computed(() => workWeek.value && isMobile.value && viewMode.value === 'week')

const weekLabel = computed(() => {
	if (isMobile.value) {
		return workWeek.value
			? t('planner.someWorkDays', {count: MOBILE_WEEK_DAYS})
			: t('planner.someDays', {count: MOBILE_WEEK_DAYS})
	}
	return workWeek.value ? t('planner.workWeek') : t('planner.week')
})

// Days off opened in the week, by day key, and weekdays opened in the month. They stay open for
// the page being looked at only: any move to another page, mode or shape folds them again.
const openedDays = reactive(new Set<string>())
const openedWeekdays = reactive(new Set<number>())
watch([anchor, viewMode, () => settings.value.week_shape, isMobile], () => {
	openedDays.clear()
	openedWeekdays.clear()
})

const days = computed<Date[]>(() => {
	if (viewMode.value === 'month') {
		return monthGridDays(monthStart.value, authStore.settings.week_start ?? 0)
	}
	if (viewMode.value === 'day') {
		return [dayjs(anchor.value).startOf('day').toDate()]
	}
	if (workDayPaging.value) {
		return workDayWindow(anchor.value, MOBILE_WEEK_DAYS, workDays.value)
	}
	if (!rollingWeek.value) {
		const start = startOfWeek(anchor.value)
		return Array.from({length: 7}, (_, i) => start.add(i, 'day').toDate())
	}
	const count = isMobile.value
		? MOBILE_WEEK_DAYS
		: Math.min(Math.max(settings.value.days_to_show || 7, 1), 31)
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
	const first = days.value[0]
	const last = days.value[days.value.length - 1]
	// Short enough to share a phone's toolbar row with the navigation buttons.
	if (isMobile.value) {
		const isDay = viewMode.value === 'day'
		const short = new Intl.DateTimeFormat(locale.value, {
			weekday: isDay ? 'short' : undefined,
			day: 'numeric',
			month: 'short',
		})
		return isDay ? short.format(anchor.value) : `${short.format(first)} – ${short.format(last)}`
	}
	if (viewMode.value === 'day') {
		return formatDate(anchor.value, 'LL')
	}
	return `${formatDate(first, 'll')} – ${formatDate(last, 'll')}`
})

// A project view: its project (or saved filter) and whether the projects below it are included.
const {currentProject: scopeProject} = useCurrentProject()
const projectList = useProjects()
const {includeSubprojects} = useIncludeSubprojects(() => props.scope?.view)
const isLinkShare = computed(() => authStore.authLinkShare)

const taskScope = computed<PlannerTaskScope | null>(() => props.scope
	? {
		project: props.scope.projectId,
		view: props.scope.viewId,
		includeSubprojects: props.scope.projectId > 0 && includeSubprojects.value,
	}
	: null)

// Busy time: the view sets it, or each user's own default does. A link share has no other tasks.
const showBusy = computed(() => !!props.scope
	&& !isLinkShare.value
	&& (props.scope.view.planner_show_busy ?? settings.value.show_busy))
const busySetting = computed(() => props.scope && !isLinkShare.value
	? {fromView: props.scope.view.planner_show_busy ?? null}
	: null)
const busyOwnProjects = computed<ReadonlySet<number> | null>(() => {
	if (!showBusy.value || !taskScope.value) {
		return null
	}
	const {project, includeSubprojects: withSubprojects} = taskScope.value
	if (project < 0) {
		// A saved filter's own tasks are what it lists.
		return new Set()
	}
	return withSubprojects ? projectWithDescendants(project, projectList.projectsArray) : new Set([project])
})

const overdueEnabled = computed(() => settings.value.show_overdue)
const {
	tasksById,
	sidebarTasks,
	gridTasks,
	busyTasks,
	overdueTasks,
	missedPlanTasks,
	isLoading,
	loadError,
	updateTask,
	updateTasks,
	scheduleTask,
	toggleDone,
	isLingering,
	refresh,
} = usePlannerTasks(range, sidebarFilter, sidebarSort, overdueEnabled, {scope: taskScope, busyOwnProjects})

const sidebarCount = computed(() => sidebarTasks.value.length + overdueTasks.value.length + missedPlanTasks.value.length)

const findTask = (taskId: number) => tasksById.value.get(taskId)

// What the user may change. Task lists carry no permissions, so a task's are its project's.
const accessContext = computed<PlannerAccessContext>(() => {
	const project = scopeProject.value
	const projects = project && props.scope && project.id === props.scope.projectId
		? {...projectList.projects, [project.id]: project}
		: projectList.projects
	return isLinkShare.value
		? {projects, linkSharePermission: project?.max_permission ?? null}
		: {projects}
})
const busyIds = computed(() => new Set(busyTasks.value.map(task => task.id)))

function isBusy(task: TaskResponse): boolean {
	return busyIds.value.has(task.id)
}

function canEdit(task: TaskResponse): boolean {
	return !isBusy(task) && canEditPlannerTask(task, accessContext.value)
}

const canCreate = computed(() => canCreateInPlanner(props.scope ?? null, {
	...accessContext.value,
	defaultProjectId: authStore.settings.default_project_id ?? 0,
}))

provide(PLANNER_TASK_ACCESS, {canEdit, isBusy, canCreate})

// Busy time sits on the grid next to the view's own tasks and counts in each day's total.
const visibleGridTasks = computed(() => [
	...[...gridTasks.value.values()].filter(task => settings.value.show_done || !task.done || isLingering(task.id)),
	...busyTasks.value,
])

// Guard the duration/slot inputs: a stray 0 or blank would yield NaN positions
// and invalid dates downstream.
const slotMinutes = computed(() => Math.max(Math.round(settings.value.slot_minutes) || 0, 5))
const defaultDurationMinutes = computed(() => Math.max(Math.round(settings.value.default_duration_minutes) || 0, 5))

function plannerHours(): PlannerHours {
	const startMinutes = dayStartHour.value * 60
	const endMinutes = dayEndHour.value * 60
	return {
		startMinutes,
		endMinutes: endMinutes > startMinutes ? endMinutes : 24 * 60,
		workDays: workDayMask(authStore.settings.work_days),
	}
}

usePlannerRelations({
	findTask,
	updateTask,
	canEdit,
	hours: plannerHours,
})

const bodyEl = ref<HTMLElement | null>(null)
const gridRef = ref<InstanceType<typeof CalendarGrid> | null>(null)

const {
	picked,
	placementSeconds,
	createCtx,
	sequenceCtx,
	answerSequence,
	onDropTask,
	unscheduleTask,
	onUpdateBlock,
	onDropAllDay,
	onDropMonthDay,
	onCreateTask,
	onCreateAllDay,
	onCreated,
	openTask,
} = usePlannerGridActions({
	findTask,
	updateTask,
	updateTasks,
	scheduleTask,
	toggleDone,
	isLingering,
	refresh,
	showDone: () => settings.value.show_done,
	defaultDurationMinutes,
	hours: plannerHours,
	canEdit,
	canCreate,
	onPick: () => {
		// With the keys the grid's cursor says where the task goes.
		if (document.activeElement?.matches(':focus-visible')) {
			nextTick(() => gridRef.value?.focusCursor())
		}
		// The sheet covers the grid the task is to be placed on.
		sheetOpen.value = false
	},
})

const {
	announcement,
	shownGridTasks,
	onCursorMove,
	isInserting,
	insertLabel,
	onInsertAt,
	insertTask,
	cancelInsert,
	endInsert,
} = usePlannerKeyboard({
	el: bodyEl,
	grid: gridRef,
	isActive: isPlannerRoute,
	findTask,
	gridTasks: visibleGridTasks,
	sidebarTasks: computed(() => [...sidebarTasks.value, ...overdueTasks.value, ...missedPlanTasks.value]),
	canEdit,
	canCreate,
	picked,
	onUpdateBlock,
	onDropTask,
	unscheduleTask,
	page,
	sidebarOpen,
	toggleSidebar,
})
// The slot waiting for a task is out of view then.
watch([anchor, viewMode], endInsert)

// A link can name a task to choose a time for.
const queryClient = useQueryClient()
watch(() => route.query[PLANNER_PICK_PARAM], async raw => {
	const id = isPlannerRoute() ? parsePlannerPick(raw) : null
	if (id === null) {
		return
	}
	router.replace({query: {...route.query, [PLANNER_PICK_PARAM]: undefined}})
	try {
		// Whether it may be planned depends on its project.
		const [task] = await Promise.all([queryClient.fetchQuery(taskQuery(id)), ensureProjects()])
		if (canEdit(task)) {
			picked.value = task
		}
	} catch (e) {
		error(e)
	}
}, {immediate: true})

// Page by the visible window (month=1 month, day=1, full week=7, rolling=daysToShow), and a
// phone's work days by one work day.
function page(direction: 1 | -1) {
	if (workDayPaging.value) {
		anchor.value = addWorkDays(days.value[0], direction, workDays.value)
		return
	}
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

// Bumped to make the time grid scroll to the current time.
const nowSignal = ref(0)

function goToday() {
	anchor.value = new Date()
	nowSignal.value++
}

// Horizontal swipe/scroll slides the window. In a date-aligned full week a
// one-day shift is invisible (the week snaps back), so page by a whole week
// there; rolling and day views slide a day at a time.
function slideDays(delta: number) {
	if (workDayPaging.value) {
		anchor.value = addWorkDays(days.value[0], delta, workDays.value)
		return
	}
	const unit = viewMode.value === 'week' && !rollingWeek.value ? 'week' : 'day'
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

</script>

<style lang="scss" scoped>
.planner-view {
	display: flex;
	flex-direction: column;
	block-size: calc(100vh - #{$navbar-height} - 1.5rem);
	// Without the browser's own bars, which come and go on a phone.
	block-size: calc(100dvh - #{$navbar-height} - 1.5rem);

	// A banner along the bottom of a phone would lie over the last hours of the grid.
	@media screen and (max-width: $tablet) {
		block-size: calc(100dvh - #{$navbar-height} - 1.5rem - var(--bottom-banners-end-height, 0px));
	}

	// In a project the view switcher sits above.
	&.is-scoped {
		block-size: calc(100dvh - #{$navbar-height} - 2.5rem - #{$switch-view-height});

		@media screen and (max-width: $tablet) {
			block-size: calc(100dvh - #{$navbar-height} - 2.5rem - #{$switch-view-height} - var(--bottom-banners-end-height, 0px));
		}
	}
}

// A link share has no app bar but its own title above the view; the planner takes most of the
// screen and the page scrolls for the rest.
:global(.link-share-view) .planner-view.is-scoped {
	block-size: 85dvh;
	min-block-size: 30rem;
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

.toolbar-controls,
.toolbar-group {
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
	position: relative;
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

// How many tasks wait in the sheet, which a phone keeps closed.
.sidebar-count {
	position: absolute;
	inset-block-start: -.3rem;
	inset-inline-end: -.45rem;
	min-inline-size: 1.1rem;
	padding: 0 .25rem;
	border-radius: 1rem;
	background: var(--primary);
	color: var(--white);
	font-size: .65rem;
	font-weight: 700;
	line-height: 1.1rem;
	text-align: center;
}

.placement-bar {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: .5rem;
	margin-block-end: .5rem;
	padding: .35rem .35rem .35rem .75rem;
	border: 1px solid var(--primary);
	border-radius: $radius;
	background: hsla(var(--primary-h), var(--primary-s), var(--primary-l), .1);
	font-size: .9rem;
}

.placement-text {
	min-inline-size: 0;
	overflow-wrap: anywhere;
}

.placement-duration {
	margin-inline-start: .25rem;
	padding: 0 .3rem;
	border-radius: 3px;
	background: var(--primary);
	color: var(--white);
	font-size: .75rem;
	font-weight: 700;
	white-space: nowrap;
}

.planner-body {
	display: flex;
	gap: .75rem;
	flex: 1 1 auto;
	min-block-size: 0;
}

.sidebar-backdrop {
	position: fixed;
	inset: 0;
	z-index: 29;
	background: hsla(0, 0%, 0%, .35);
}

@media screen and (max-width: $tablet) {
	// The app's top bar already names the page.
	.planner-heading {
		display: none;
	}

	.planner-toolbar {
		margin-block-end: .5rem;
	}

	.toolbar-controls {
		inline-size: 100%;
		gap: .4rem;
	}

	.toolbar-group {
		flex: 1 1 100%;
		flex-wrap: nowrap;
		gap: .4rem;
	}

	.toolbar-view {
		justify-content: space-between;
	}

	.range-label {
		flex: 1 1 auto;
		min-inline-size: 0;
		font-size: .9rem;
		text-align: end;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	// Fingers need more room than a pointer.
	.nav-arrows :deep(button),
	.zoom-controls :deep(button),
	.sidebar-toggle {
		min-inline-size: 2.25rem;
		min-block-size: 2.25rem;
		align-items: center;
		justify-content: center;
	}

	.nav-arrows :deep(button),
	.zoom-controls :deep(button) {
		display: inline-flex;
	}

	// The mode buttons keep their label on one line, which is why the phone's labels are short.
	.mode-toggle :deep(.button) {
		padding-inline: .6em;
		white-space: nowrap;
	}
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
