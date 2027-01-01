<template>
	<div
		class="home-day-plan"
		:class="{'is-placing': picked !== null}"
	>
		<div class="plan-top">
			<div class="plan-nav">
				<BaseButton
					class="plan-nav-arrow"
					:aria-label="$t('planner.previous')"
					@click="shiftDay(-1)"
				>
					<Icon icon="angle-left" />
				</BaseButton>
				<span class="plan-date">{{ dateLabel }}</span>
				<BaseButton
					class="plan-nav-arrow"
					:aria-label="$t('planner.next')"
					@click="shiftDay(1)"
				>
					<Icon icon="angle-right" />
				</BaseButton>
				<XButton
					v-if="!isToday"
					variant="secondary"
					:shadow="false"
					@click="goToday"
				>
					{{ $t('planner.today') }}
				</XButton>
				<Loading
					v-if="isLoading"
					class="is-loading-small"
				/>
			</div>

			<div
				v-cy="'dayPlanCapacity'"
				class="plan-capacity"
			>
				<div class="plan-capacity-head">
					<i18n-t
						keypath="home.dayPlan.planned"
						tag="span"
						scope="global"
					>
						<template #planned>
							<strong>{{ formatDuration(capacity.plannedSeconds) || '0m' }}</strong>
						</template>
						<template #workday>
							{{ formatDuration(capacity.workdaySeconds) }}
						</template>
					</i18n-t>
					<span
						v-if="capacity.overSeconds > 0"
						class="plan-over"
					>{{ $t('home.dayPlan.over', {duration: formatDuration(capacity.overSeconds)}) }}</span>
					<span
						v-else
						class="plan-free"
					>{{ $t('home.dayPlan.free', {duration: formatDuration(capacity.freeSeconds) || '0m'}) }}</span>
				</div>
				<div
					class="plan-bar"
					role="img"
					:aria-label="capacityLabel"
				>
					<span
						class="is-done"
						:style="{flexGrow: capacity.doneSeconds}"
					/>
					<span
						class="is-do-now"
						:style="{flexGrow: capacity.doNowSeconds}"
					/>
					<span
						class="is-planned"
						:style="{flexGrow: capacity.otherSeconds}"
					/>
					<span
						class="is-free"
						:style="{flexGrow: capacity.freeSeconds}"
					/>
				</div>
				<div class="plan-legend">
					<span><i class="is-done" />{{ $t('home.dayPlan.legendDone') }}</span>
					<span><i class="is-do-now" />{{ $t('task.priority.doNow') }}</span>
					<span><i class="is-planned" />{{ $t('home.dayPlan.legendPlanned') }}</span>
					<span><i class="is-free" />{{ $t('home.dayPlan.legendFree') }}</span>
				</div>
			</div>
		</div>

		<Message
			v-if="loadError"
			variant="danger"
		>
			{{ $t('planner.loadError') }}
		</Message>

		<div
			v-if="picked"
			class="plan-placement"
			role="status"
		>
			<span>{{ $t('planner.placeHint', {task: picked.title}) }}</span>
			<XButton
				variant="secondary"
				:shadow="false"
				@click="picked = null"
			>
				{{ $t('misc.cancel') }}
			</XButton>
		</div>

		<div class="plan-body">
			<section
				class="plan-card plan-schedule"
				aria-labelledby="plan-schedule-title"
			>
				<header class="plan-card-header">
					<h2 id="plan-schedule-title">
						{{ $t('home.dayPlan.schedule') }}
					</h2>
					<RouterLink
						:to="{name: 'planner.index'}"
						class="plan-link"
					>
						{{ $t('home.dayPlan.openInPlanner') }}
					</RouterLink>
				</header>
				<div class="plan-grid">
					<CalendarGrid
						:days="[day]"
						:tasks="visibleGridTasks"
						:slot-minutes="slotMinutes"
						:day-start-hour="dayStartHour"
						:day-end-hour="dayEndHour"
						:px-per-hour="pxPerHour"
						:auto-fit="true"
						:now-signal="nowSignal"
						@openTask="openTask"
						@updateBlock="onUpdateBlock"
						@dropTask="onDropTask"
						@dropAllDay="onDropAllDay"
						@navigate="shiftDay"
						@page="shiftDay"
						@createTask="onCreateTask"
						@createAllDay="onCreateAllDay"
						@update:pxPerHour="value => pxPerHour = value"
					/>
				</div>
			</section>

			<aside class="plan-aside">
				<section
					v-if="suggestion"
					v-cy="'dayPlanSuggestion'"
					class="plan-card plan-suggestion"
					aria-labelledby="plan-suggestion-title"
				>
					<h2 id="plan-suggestion-title">
						{{ $t('home.dayPlan.fillGap', {
							from: formatTime(new Date(suggestion.start)),
							to: formatTime(new Date(suggestion.end)),
						}) }}
					</h2>
					<p>{{ $t('home.dayPlan.fillGapText') }}</p>
					<ul>
						<li
							v-for="item in suggestion.items"
							:key="item.item.id"
						>
							<strong>{{ item.item.title }}</strong>
							<span>{{ formatTime(new Date(item.start)) }} · {{ formatDuration(item.seconds) }}</span>
						</li>
					</ul>
					<div class="plan-suggestion-actions">
						<XButton
							:shadow="false"
							:loading="planningSuggestion"
							@click="planSuggestion"
						>
							{{ suggestion.items.length > 1 ? $t('home.dayPlan.planThem') : $t('home.dayPlan.planIt') }}
						</XButton>
						<XButton
							variant="secondary"
							:shadow="false"
							@click="dismissSuggestion"
						>
							{{ $t('home.dayPlan.notNow') }}
						</XButton>
					</div>
				</section>

				<section
					class="plan-card"
					aria-labelledby="plan-queue-title"
				>
					<header class="plan-card-header plan-queue-header">
						<h2 id="plan-queue-title">
							{{ $t('home.dayPlan.queue') }}
						</h2>
						<p>{{ $t('home.dayPlan.queueHint') }}</p>
					</header>
					<p
						v-if="!isLoading && queue.length === 0"
						class="plan-empty"
					>
						{{ $t('home.dayPlan.queueEmpty') }}
					</p>
					<ul
						v-else
						v-cy="'dayPlanQueue'"
						class="plan-queue"
					>
						<FocusTaskRow
							v-for="ranked in shownQueue"
							:key="ranked.task.id"
							:task="ranked.task"
							:reasons="ranked.importance.reasons.filter(reason => QUEUE_REASONS.includes(reason.kind))"
							:at="null"
							:leaving="ranked.task.done && isLingering(ranked.task.id)"
							class="plan-queue-row"
							:class="{'is-picked': picked?.id === ranked.task.id}"
							draggable="true"
							@dragstart="onDragStart($event, ranked.task)"
							@toggleDone="toggleDone(ranked.task)"
						>
							<template #actions>
								<BaseButton
									class="plan-pick"
									:aria-label="$t('planner.placeTask', {task: ranked.task.title})"
									:title="$t('planner.placeTask', {task: ranked.task.title})"
									@click="placementPick(ranked.task)"
								>
									<Icon icon="calendar-plus" />
								</BaseButton>
							</template>
						</FocusTaskRow>
					</ul>
					<footer
						v-if="queue.length > shownQueue.length"
						class="plan-card-footer"
					>
						<RouterLink
							:to="{name: 'planner.index'}"
							class="plan-link"
						>
							{{ $t('home.dayPlan.moreInPlanner', {count: queue.length - shownQueue.length}) }}
						</RouterLink>
					</footer>
				</section>

				<section
					v-if="tomorrow"
					v-cy="'dayPlanTomorrow'"
					class="plan-card plan-tomorrow"
					aria-labelledby="plan-tomorrow-title"
				>
					<div class="plan-tomorrow-head">
						<h2 id="plan-tomorrow-title">
							{{ $t('home.focus.tomorrow') }}
						</h2>
						<span>{{ $t('home.dayPlan.plannedTime', {
							duration: formatDuration(tomorrow.plannedSeconds) || '0m',
						}) }}</span>
					</div>
					<div
						class="plan-bar"
						aria-hidden="true"
					>
						<span
							v-if="tomorrow.plannedSeconds > 0"
							:class="tomorrow.level === 'over' ? 'is-over' : 'is-planned'"
							:style="{flexGrow: tomorrow.plannedSeconds}"
						/>
						<span
							v-if="tomorrow.freeSeconds > 0"
							class="is-free"
							:style="{flexGrow: tomorrow.freeSeconds}"
						/>
					</div>
					<p>{{ tomorrowText }}</p>
				</section>
			</aside>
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
import {computed, provide, ref} from 'vue'
import {useI18n} from 'vue-i18n'
import {useQuery} from '@tanstack/vue-query'
import dayjs from 'dayjs'

import {allTasksQuery, type TaskFilterParams, type TaskResponse} from '@/client/queries/tasks'
import BaseButton from '@/components/base/BaseButton.vue'
import Loading from '@/components/misc/Loading.vue'
import Message from '@/components/misc/Message.vue'
import Icon from '@/components/misc/Icon'
import CalendarGrid from '@/views/planner/grid/CalendarGrid.vue'
import PlannerCreateTaskModal from '@/views/planner/PlannerCreateTaskModal.vue'
import PlanSubtasksModal from '@/views/planner/PlanSubtasksModal.vue'
import FocusTaskRow from './FocusTaskRow.vue'

import {parseDateOrNull} from '@/helpers/parseDateOrNull'
import {formatDate} from '@/helpers/time/formatDate'
import {formatDuration} from '@/helpers/time/taskDuration'
import {useCalendarSettings} from '@/views/planner/helpers/useCalendarSettings'
import {
	plannerGridParams,
	plannerTaskScope,
	usePlannerTasks,
	type PlannerRange,
	type PlannerSidebarSort,
} from '@/views/planner/helpers/usePlannerTasks'
import type {PlannerHours} from '@/views/planner/helpers/plannerRelations'
import {usePlannerGridActions} from '@/views/planner/helpers/usePlannerGridActions'
import {usePlannerRelations} from '@/views/planner/helpers/usePlannerRelations'
import {workDayMask} from '@/views/planner/helpers/workWeek'
import {canCreateInPlanner, canEditPlannerTask, type PlannerAccessContext} from '@/views/planner/helpers/plannerAccess'
import {PLANNER_TASK_ACCESS} from '@/views/planner/helpers/types'
import {useProjects} from '@/composables/useProjects'
import {useAuthStore} from '@/stores/auth'
import {usePlannerTimeFormatter} from '@/views/planner/helpers/usePlannerTimeFormatter'
import {slotSecondsFor} from '@/views/planner/helpers/plannerDuration'
import {minutesOfDay} from '@/views/planner/helpers/plannerDates'
import {dayKey, timedBlocksByDay} from '@/views/planner/helpers/dayLayout'
import {IMPORTANCE_TIER, rankByImportance, type ImportanceReason} from './helpers/importance'
import {isWaiting} from '@/helpers/taskRelations'
import {
	clipSpans,
	coveredMs,
	dayLoad,
	freeSpans,
	suggestGapFill,
	type DayLoadLevel,
	type Span,
} from './helpers/dayCapacity'
import {workingHours} from './helpers/workingHours'
import {PRIORITIES} from '@/constants/priorities'

const props = defineProps<{
	now: Date
}>()

const QUEUE_LIMIT = 10
const QUEUE_REASONS: ImportanceReason['kind'][] = ['overdue', 'dueToday', 'waiting']

const {t} = useI18n({useScope: 'global'})
const {settings} = useCalendarSettings()
const formatTimeRef = usePlannerTimeFormatter()

function formatTime(date: Date): string {
	return formatTimeRef.value(date)
}

const day = ref(dayjs().startOf('day').toDate())
const isToday = computed(() => dayjs(day.value).isSame(props.now, 'day'))
const range = computed<PlannerRange>(() => ({
	from: day.value,
	to: dayjs(day.value).endOf('day').toDate(),
}))

const dateLabel = computed(() => {
	const date = formatDate(day.value, 'ddd, ll')
	return isToday.value ? `${t('planner.today')} · ${date}` : date
})

const nowSignal = ref(0)

function shiftDay(delta: number) {
	day.value = dayjs(day.value).add(delta, 'day').toDate()
}

function goToday() {
	day.value = dayjs(props.now).startOf('day').toDate()
	nowSignal.value++
}

function hoursFromTime(time: string): number {
	const [h, m] = (time || '0:0').split(':').map(Number)
	return (h || 0) + (m || 0) / 60
}
const dayStartHour = computed(() => hoursFromTime(settings.value.day_start))
const dayEndHour = computed(() => hoursFromTime(settings.value.day_end))
const slotMinutes = computed(() => Math.max(Math.round(settings.value.slot_minutes) || 0, 5))
const defaultDurationMinutes = computed(() => Math.max(Math.round(settings.value.default_duration_minutes) || 0, 5))
const pxPerHour = ref(48)

// The queue below is this page's own list, so the planner's sidebar filter and sort stay out of it.
const sidebarFilter = ref<TaskFilterParams>({filter: '', q: '', filter_include_nulls: false} as TaskFilterParams)
const sidebarSort = ref<PlannerSidebarSort>('none')
const overdueEnabled = ref(true)
const {
	tasksById,
	gridTasks,
	sidebarTasks,
	overdueTasks,
	isLoading,
	loadError,
	updateTask,
	updateTasks,
	scheduleTask,
	toggleDone,
	isLingering,
	refresh,
} = usePlannerTasks(range, sidebarFilter, sidebarSort, overdueEnabled)

const findTask = (taskId: number) => tasksById.value.get(taskId)

// What the user may change, as on the planner page: a task's permissions are its project's.
const projectList = useProjects()
const authStore = useAuthStore()
const accessContext = computed<PlannerAccessContext>(() => ({projects: projectList.projects}))

function canEdit(task: TaskResponse): boolean {
	return canEditPlannerTask(task, accessContext.value)
}

const canCreate = computed(() => canCreateInPlanner(null, {
	...accessContext.value,
	defaultProjectId: authStore.settings.default_project_id ?? 0,
}))

provide(PLANNER_TASK_ACCESS, {canEdit, isBusy: () => false, canCreate})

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

const {
	picked,
	startDrag,
	createCtx,
	sequenceCtx,
	answerSequence,
	planTask,
	onDropTask,
	onUpdateBlock,
	onDropAllDay,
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
})

function placementPick(task: TaskResponse) {
	if (!canEdit(task)) {
		return
	}
	picked.value = picked.value?.id === task.id ? null : task
}

const visibleGridTasks = computed(() =>
	[...gridTasks.value.values()].filter(task => settings.value.show_done || !task.done || isLingering(task.id)),
)

function blockSpansOn(date: Date, tasks: Iterable<TaskResponse>) {
	const blocks = timedBlocksByDay([...tasks], [date]).get(dayKey(date)) ?? []
	const dayStart = dayjs(date).startOf('day').valueOf()
	const dayEnd = dayjs(date).endOf('day').valueOf()
	return blocks.map(block => ({
		task: block.occurrence.task,
		...clipSpans([{start: block.occurrence.start.getTime(), end: block.occurrence.end.getTime()}], dayStart, dayEnd)[0]
			?? {start: dayStart, end: dayStart},
	}))
}

const blockSpans = computed(() => blockSpansOn(day.value, gridTasks.value.values()))

const hours = computed(() => workingHours(day.value, settings.value.day_start, settings.value.day_end))

const capacity = computed(() => {
	const spans = blockSpans.value
	const toSpans = (list: typeof spans): Span[] => list.map(({start, end}) => ({start, end}))
	const load = dayLoad(toSpans(spans), hours.value)
	const doneSeconds = coveredMs(toSpans(spans.filter(span => span.task.done))) / 1000
	const doNowSeconds = coveredMs(toSpans(spans.filter(span => !span.task.done && span.task.priority >= PRIORITIES.DO_NOW))) / 1000
	return {
		...load,
		doneSeconds,
		doNowSeconds,
		otherSeconds: Math.max(load.plannedSeconds - doneSeconds - doNowSeconds, 0),
	}
})

const capacityLabel = computed(() => [
	{
		name: t('home.dayPlan.legendDone'),
		seconds: capacity.value.doneSeconds,
	},
	{
		name: t('task.priority.doNow'),
		seconds: capacity.value.doNowSeconds,
	},
	{
		name: t('home.dayPlan.legendPlanned'),
		seconds: capacity.value.otherSeconds,
	},
	{
		name: t('home.dayPlan.legendFree'),
		seconds: capacity.value.freeSeconds,
	},
].map(({name, seconds}) => `${name}: ${formatDuration(seconds) || '0m'}`).join(', '))

// The grid's own fetch for the next day, so paging there finds it in the cache.
const tomorrowDay = computed(() => dayjs(props.now).startOf('day').add(1, 'day').toDate())
const tomorrowQuery = useQuery(computed(() => ({
	...allTasksQuery(plannerTaskScope(null, plannerGridParams({
		from: tomorrowDay.value,
		to: dayjs(tomorrowDay.value).endOf('day').toDate(),
	}, authStore.settings.timezone))),
	enabled: isToday.value,
})))

const tomorrow = computed(() => {
	if (!isToday.value || !tomorrowQuery.data.value) {
		return null
	}
	// A task just moved to tomorrow is in today's lists before tomorrow's are fetched again.
	const tasks = new Map([...tomorrowQuery.data.value, ...tasksById.value.values()].map(task => [task.id, task]))
	return dayLoad(
		blockSpansOn(tomorrowDay.value, tasks.values()).map(({start, end}) => ({start, end})),
		workingHours(tomorrowDay.value, settings.value.day_start, settings.value.day_end),
	)
})

const LOAD_LABELS: Record<DayLoadLevel, string> = {
	empty: 'home.dayPlan.loadEmpty',
	light: 'home.dayPlan.loadLight',
	busy: 'home.dayPlan.loadBusy',
	full: 'home.dayPlan.loadFull',
	over: 'home.dayPlan.loadOver',
}

const tomorrowText = computed(() => {
	if (!tomorrow.value) {
		return ''
	}
	const {level, freeSeconds, overSeconds} = tomorrow.value
	return t(LOAD_LABELS[level], {duration: formatDuration(level === 'over' ? overSeconds : freeSeconds)})
})

function hasAnyDate(task: TaskResponse): boolean {
	return [task.start_date, task.end_date, task.due_date].some(date => parseDateOrNull(date) !== null)
}

function hasTimeSlot(task: TaskResponse): boolean {
	return parseDateOrNull(task.start_date) !== null && parseDateOrNull(task.end_date) !== null
}

// Open tasks without a time slot that matter this week, and every task without any date,
// most important first. A block that ended in the past without being done is back in the queue.
// Tasks the user may not change can't be planned from here, so they are left out.
const queue = computed(() => {
	const candidates = new Map<number, TaskResponse>()
	for (const task of overdueTasks.value) {
		candidates.set(task.id, task)
	}
	for (const task of sidebarTasks.value) {
		candidates.set(task.id, task)
	}
	for (const task of gridTasks.value.values()) {
		if ((task.done && !isLingering(task.id)) || hasTimeSlot(task)) {
			continue
		}
		candidates.set(task.id, task)
	}
	return rankByImportance([...candidates.values()].filter(canEdit), props.now)
		.filter(ranked => ranked.importance.tier <= IMPORTANCE_TIER.THIS_WEEK || !hasAnyDate(ranked.task))
})

const shownQueue = computed(() => queue.value.slice(0, QUEUE_LIMIT))

function onDragStart(event: DragEvent, task: TaskResponse) {
	startDrag(task)
	event.dataTransfer?.setData('text/plain', String(task.id))
	if (event.dataTransfer) {
		event.dataTransfer.effectAllowed = 'move'
	}
}

const dismissedGaps = ref(new Set<string>())

const suggestion = computed(() => {
	if (picked.value || dayjs(day.value).isBefore(props.now, 'day')) {
		return null
	}
	const slotMs = slotMinutes.value * 60_000
	const from = isToday.value
		? Math.max(hours.value.start, Math.ceil(props.now.getTime() / slotMs) * slotMs)
		: hours.value.start
	const free = freeSpans(blockSpans.value.map(({start, end}) => ({start, end})), from, hours.value.end)
	const candidates = queue.value
		.filter(ranked => !ranked.task.done && !isWaiting(ranked.task))
		.map(ranked => ({item: ranked.task, seconds: slotSecondsFor(ranked.task, defaultDurationMinutes.value)}))
	const fill = suggestGapFill(free, candidates, {minSeconds: 15 * 60, maxItems: 3})
	if (!fill || dismissedGaps.value.has(`${fill.start}`)) {
		return null
	}
	return fill
})

function dismissSuggestion() {
	if (suggestion.value) {
		dismissedGaps.value = new Set([...dismissedGaps.value, `${suggestion.value.start}`])
	}
}

const planningSuggestion = ref(false)

async function planSuggestion() {
	const fill = suggestion.value
	if (!fill || planningSuggestion.value) {
		return
	}
	planningSuggestion.value = true
	try {
		for (const entry of fill.items) {
			await planTask({
				taskId: entry.item.id,
				minutes: minutesOfDay(new Date(entry.start)),
				day: day.value,
			})
		}
	} finally {
		planningSuggestion.value = false
	}
}
</script>

<style lang="scss" scoped>
.home-day-plan {
	display: flex;
	flex-direction: column;
	gap: 1.25rem;
}

.plan-top {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: space-between;
	gap: 1rem;
}

.plan-nav {
	display: flex;
	align-items: center;
	gap: .25rem;
	min-inline-size: 0;
	max-inline-size: 100%;

	> * {
		flex: none;
	}
}

.plan-nav-arrow {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	inline-size: 2.75rem;
	block-size: 2.75rem;
	border-radius: $radius;

	&:hover {
		background: var(--grey-100);
	}
}

.plan-nav > .plan-date {
	flex: 0 1 auto;
	min-inline-size: 0;
	padding-inline: .25rem;
	font-weight: 600;
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}

.plan-capacity {
	flex: 0 1 26rem;
	min-inline-size: 16rem;
	padding: .9rem 1.1rem;
	background: var(--white);
	border: 1px solid var(--card-border-color);
	border-radius: $radius;
	box-shadow: var(--shadow-sm);
}

.plan-capacity-head {
	display: flex;
	flex-wrap: wrap;
	justify-content: space-between;
	align-items: baseline;
	gap: .5rem;

	strong {
		font-size: 1.25rem;
		color: var(--text-strong);
	}
}

.plan-free {
	color: var(--success-text);
	font-weight: 600;
}

.plan-over {
	color: var(--danger-text);
	font-weight: 600;
}

.plan-bar {
	display: flex;
	gap: 2px;
	block-size: .7rem;
	margin-block-start: .6rem;
	border-radius: .35rem;
	overflow: hidden;

	span {
		flex-basis: 0;
		min-inline-size: 0;
	}
}

.plan-legend {
	display: flex;
	flex-wrap: wrap;
	gap: .25rem 1rem;
	margin-block-start: .5rem;
	font-size: .8rem;
	color: var(--text-light);

	span {
		display: inline-flex;
		align-items: center;
		gap: .35rem;
	}

	i {
		inline-size: .65rem;
		block-size: .65rem;
		border-radius: 2px;
	}
}

.is-done {
	background: var(--success);
}

.is-do-now,
.is-over {
	background: var(--danger);
}

.is-planned {
	background: var(--primary);
}

.is-free {
	background: var(--grey-200);
}

.plan-placement {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 1rem;
	padding: .5rem .75rem;
	border-radius: $radius;
	background: hsla(var(--primary-h), var(--primary-s), var(--primary-l), .12);
	color: var(--text-strong);
}

.plan-body {
	display: flex;
	flex-wrap: wrap;
	align-items: flex-start;
	gap: 1.5rem;
}

.plan-card {
	background: var(--white);
	border: 1px solid var(--card-border-color);
	border-radius: $radius;
	box-shadow: var(--shadow-sm);
	overflow: hidden;

	h2 {
		margin: 0;
		font-size: 1.15rem;
		font-weight: 700;
		color: var(--text-strong);
	}
}

.plan-schedule {
	flex: 999 1 30rem;
	min-inline-size: 0;
}

.plan-card-header {
	display: flex;
	flex-wrap: wrap;
	align-items: baseline;
	justify-content: space-between;
	gap: .5rem;
	padding: 1rem 1rem .75rem;
}

.plan-queue-header {
	flex-direction: column;
	align-items: flex-start;

	p {
		margin: 0;
		font-size: .85rem;
		color: var(--text-light);
	}
}

.plan-link {
	font-weight: 600;
	font-size: .9rem;
	color: var(--primary);
}

.plan-grid {
	display: flex;
	flex-direction: column;
	block-size: 38rem;
	padding: 0 .5rem .5rem;

	@media screen and (max-width: $tablet) {
		block-size: 32rem;
	}
}

.plan-aside {
	flex: 1 1 20rem;
	min-inline-size: 0;
	display: flex;
	flex-direction: column;
	gap: 1.5rem;
}

.plan-suggestion {
	padding: 1rem 1.1rem;
	// A tint over the card's own background, so it works in dark mode too.
	--plan-tint: hsla(var(--primary-h), var(--primary-s), var(--primary-l), .1);

	background: linear-gradient(var(--plan-tint), var(--plan-tint)) var(--white);

	p {
		margin: .4rem 0 .6rem;
		font-size: .9rem;
	}

	ul {
		list-style: none;
		margin: 0 0 .9rem;
		padding: 0;
	}

	li {
		display: flex;
		flex-direction: column;
		padding: .3rem 0;
		font-size: .9rem;

		span {
			color: var(--text-light);
			font-size: .8rem;
		}
	}
}

.plan-tomorrow {
	padding: 1rem 1.1rem;

	p {
		margin: .5rem 0 0;
		font-size: .9rem;
	}

	.plan-bar {
		block-size: .5rem;
	}
}

.plan-tomorrow-head {
	display: flex;
	flex-wrap: wrap;
	align-items: baseline;
	justify-content: space-between;
	gap: .5rem;

	span {
		font-size: .85rem;
		color: var(--text-muted);
	}
}

.plan-suggestion-actions {
	display: flex;
	flex-wrap: wrap;
	gap: .5rem;
}

.plan-queue {
	list-style: none;
	margin: 0;
	padding: 0;
}

.plan-queue-row {
	cursor: grab;

	&.is-picked {
		box-shadow: inset 0 0 0 2px var(--primary);
	}
}

.plan-pick {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	inline-size: 2.75rem;
	block-size: 2.75rem;
	margin: -.5rem -.5rem -.5rem 0;
	border-radius: $radius;
	color: var(--text-light);

	&:hover {
		color: var(--primary);
		background: var(--grey-100);
	}
}

.plan-empty {
	padding: 0 1rem 1rem;
	color: var(--text-light);
}

.plan-card-footer {
	padding: .75rem 1rem;
	border-block-start: 1px solid var(--grey-100);
}
</style>
