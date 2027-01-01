<template>
	<aside
		class="planner-sidebar"
		:class="{'is-drop-target': isDropTarget || insertMode, 'is-sheet': sheet}"
		@dragover="onDragOver"
		@dragleave="onDragLeave"
		@drop="onDrop"
	>
		<BaseButton
			v-if="sheet"
			class="sheet-close"
			:aria-label="$t('planner.hideSidebar')"
			@click="emit('close')"
		>
			<Icon icon="times" />
		</BaseButton>

		<template
			v-for="group in pastGroups"
			:key="group.kind"
		>
			<h3
				class="sidebar-title"
				:class="`is-${group.kind}`"
			>
				{{ group.title }}
				<span class="past-count">{{ group.tasks.length }}</span>
			</h3>
			<ul
				class="task-list past-list"
				:class="`${group.kind}-list`"
			>
				<li
					v-for="task in group.tasks"
					:key="task.id"
					class="sidebar-task"
					:class="{'is-completing': quickDone?.isLeaving(task, 'sidebar'), 'is-readonly': !access.canEdit(task), 'is-linked-task': relations?.isLinked(task)}"
					:style="{'--task-color': taskColor(task)}"
					:data-task-id="task.id"
					:draggable="access.canEdit(task)"
					role="button"
					tabindex="0"
					@mouseenter="relations?.hover(task)"
					@mouseleave="relations?.hover(null)"
					@focusin="relations?.hover(task)"
					@focusout="relations?.hover(null)"
					@dragstart="onDragStart($event, task)"
					@click="activate(task)"
					@keydown.enter.prevent="activate(task)"
					@keydown.space.prevent="activate(task)"
					@keydown.t.exact.prevent="quickDone?.toggle(task)"
					@keydown.esc.prevent="onRowEsc"
					@keydown.up.exact.prevent="focusSibling($event, -1)"
					@keydown.down.exact.prevent="focusSibling($event, 1)"
				>
					<span class="task-title">{{ task.title }}</span>
					<PlannerDoneCheck
						v-if="access.canEdit(task)"
						:task="task"
						class="sidebar-check"
					/>
					<span class="task-meta">
						<span
							class="task-past-date"
							:class="`is-${group.kind}`"
						>{{ formatDate(group.dateOf(task), 'll') }}</span>
						<span
							v-if="task.duration > 0"
							class="task-duration"
							:title="$t('task.attributes.duration')"
						>{{ formatDuration(task.duration) }}</span>
						<span
							v-if="projectName(task)"
							class="task-project"
						>
							{{ projectName(task) }}
						</span>
						<PriorityLabel
							:priority="task.priority"
							:done="task.done"
						/>
						<PlannerRelationMarks :task="task" />
						<button
							v-if="access.canEdit(task)"
							type="button"
							class="task-plan"
							:class="{'is-picked': placement?.picked.value?.id === task.id}"
							:aria-label="$t('planner.placeTask', {task: task.title})"
							:title="$t('planner.placeTask', {task: task.title})"
							@click.stop="placement?.pick(task)"
							@keydown.enter.stop
							@keydown.space.stop
						>
							<Icon icon="calendar-plus" />
						</button>
						<span
							v-else
							class="task-lock"
							role="img"
							:aria-label="$t('planner.readOnly')"
							:title="$t('planner.readOnly')"
						>
							<Icon icon="lock" />
						</span>
					</span>
				</li>
			</ul>
		</template>

		<h3 class="sidebar-title">
			{{ $t('planner.unscheduled') }}
			<span
				v-if="unscheduledSeconds > 0"
				class="sidebar-total"
				:title="$t('planner.unscheduledTotal')"
			>{{ formatDuration(unscheduledSeconds) }}</span>
		</h3>

		<div class="sidebar-controls">
			<FilterPopup
				v-model="filter"
				:view
				:show-saved-filters="showSavedFilters"
			/>
			<div class="select is-small sort-select">
				<select
					v-model="sort"
					:aria-label="$t('misc.sortBy')"
				>
					<option
						v-for="o in sortOptions"
						:key="o.value"
						:value="o.value"
					>
						{{ o.label }}
					</option>
				</select>
			</div>
		</div>

		<p
			v-if="!tasks.length"
			class="no-tasks"
		>
			{{ $t('planner.noUnscheduled') }}
		</p>

		<ul class="task-list">
			<li
				v-for="task in rows"
				:key="task.id"
				class="sidebar-task"
				:class="{'is-completing': quickDone?.isLeaving(task, 'sidebar'), 'is-readonly': !access.canEdit(task), 'is-linked-task': relations?.isLinked(task)}"
				:style="{'--task-color': taskColor(task), '--subtask-depth': depthOf(task)}"
				:data-task-id="task.id"
				:draggable="access.canEdit(task)"
				role="button"
				tabindex="0"
				@mouseenter="relations?.hover(task)"
				@mouseleave="relations?.hover(null)"
				@focusin="relations?.hover(task)"
				@focusout="relations?.hover(null)"
				@dragstart="onDragStart($event, task)"
				@click="activate(task)"
				@keydown.enter.prevent="activate(task)"
				@keydown.space.prevent="activate(task)"
				@keydown.t.exact.prevent="quickDone?.toggle(task)"
				@keydown.esc.prevent="onRowEsc"
				@keydown.up.exact.prevent="focusSibling($event, -1)"
				@keydown.down.exact.prevent="focusSibling($event, 1)"
			>
				<span class="task-title">{{ task.title }}</span>
				<PlannerDoneCheck
					v-if="access.canEdit(task)"
					:task="task"
					class="sidebar-check"
				/>
				<span class="task-meta">
					<span
						v-if="parseDateOrNull(task.due_date)"
						class="task-due-date"
					>{{ $t('task.detail.due', {at: formatDate(task.due_date, 'll')}) }}</span>
					<span
						v-if="task.duration > 0"
						class="task-duration"
						:title="$t('task.attributes.duration')"
					>{{ formatDuration(task.duration) }}</span>
					<span
						v-if="projectName(task)"
						class="task-project"
					>
						{{ projectName(task) }}
					</span>
					<PriorityLabel
						:priority="task.priority"
						:done="task.done"
					/>
					<PlannerRelationMarks
						:task="task"
						:hide-parent="depthOf(task) > 0"
						:has-subtasks-below="grouped.parents.has(task.id)"
					/>
					<span
						v-if="task.percent_done > 0"
						class="task-percent"
					>{{ toPercent(task.percent_done) }}%</span>
					<button
						v-if="access.canEdit(task)"
						type="button"
						class="task-plan"
						:class="{'is-picked': placement?.picked.value?.id === task.id}"
						:aria-label="$t('planner.placeTask', {task: task.title})"
						:title="$t('planner.placeTask', {task: task.title})"
						@click.stop="placement?.pick(task)"
						@keydown.enter.stop
						@keydown.space.stop
					>
						<Icon icon="calendar-plus" />
					</button>
					<span
						v-else
						class="task-lock"
						role="img"
						:aria-label="$t('planner.readOnly')"
						:title="$t('planner.readOnly')"
					>
						<Icon icon="lock" />
					</span>
				</span>
			</li>
		</ul>
	</aside>
</template>

<script setup lang="ts">
import {computed, inject, ref, type DeepReadonly} from 'vue'

import {useI18n} from 'vue-i18n'

import type {TaskResponse} from '@/client/queries/tasks'
import type {TaskFilterParams} from '@/client/queries/tasks'
import type {ProjectView} from '@/client/generated'
import {toPercent} from '@/helpers/progress'
import {parseDateOrNull} from '@/helpers/parseDateOrNull'
import {plannedUntil} from '@/helpers/taskDates'
import {formatDate} from '@/helpers/time/formatDate'
import {formatDuration} from '@/helpers/time/taskDuration'
import {PLANNER_SIDEBAR_SORTS, type PlannerSidebarSort} from './helpers/usePlannerTasks'
import BaseButton from '@/components/base/BaseButton.vue'
import FilterPopup from '@/components/project/partials/FilterPopup.vue'
import PriorityLabel from '@/components/tasks/partials/PriorityLabel.vue'
import {useCollapsedSubtasks} from '@/composables/useCollapsedSubtasks'
import {useProjects} from '@/composables/useProjects'
import {blurFocused} from './helpers/blurFocused'
import {plannerTaskColor} from './helpers/taskColor'
import {getDraggedTaskId, setDraggedTask} from './helpers/dragData'
import {groupSubtasks} from '@/helpers/kanbanSubtasks'
import {PLANNER_DRAG_FROM_SIDEBAR, PLANNER_PLACEMENT, PLANNER_QUICK_DONE, PLANNER_RELATIONS} from './helpers/types'
import PlannerDoneCheck from './PlannerDoneCheck.vue'
import PlannerRelationMarks from './PlannerRelationMarks.vue'
import {usePlannerAccess} from './helpers/usePlannerAccess'

const props = defineProps<{
	tasks: TaskResponse[]
	overdueTasks: TaskResponse[]
	missedPlanTasks: TaskResponse[]
	// Shown as a sheet over the grid, as on a phone, instead of next to it.
	sheet?: boolean
	// A project view's planner: its filter popup works as in the project's other views.
	view?: ProjectView | DeepReadonly<ProjectView>
	// Saved filters are offered on the planner page only, which spans every project.
	showSavedFilters?: boolean
	// The grid's cursor waits for a task: a row schedules it there instead of opening.
	insertMode?: boolean
}>()

const emit = defineEmits<{
	openTask: [taskId: number]
	unschedule: [taskId: number]
	schedule: [task: TaskResponse]
	close: []
}>()

const filter = defineModel<TaskFilterParams>('filter', {required: true})
const sort = defineModel<PlannerSidebarSort>('sort', {required: true})

const {t} = useI18n({useScope: 'global'})
const quickDone = inject(PLANNER_QUICK_DONE, null)
const placement = inject(PLANNER_PLACEMENT, null)
const relations = inject(PLANNER_RELATIONS, null)
const access = usePlannerAccess()

const pastGroups = computed(() => [
	{
		kind: 'overdue',
		title: t('planner.overdue'),
		tasks: props.overdueTasks,
		dateOf: (task: TaskResponse) => parseDateOrNull(task.due_date),
	},
	{
		kind: 'missed',
		title: t('planner.missedPlan'),
		tasks: props.missedPlanTasks,
		dateOf: plannedUntil,
	},
].filter(({tasks}) => tasks.length > 0))

// Subtasks go right below their parent when that is not planned either.
const {isCollapsed} = useCollapsedSubtasks()
const grouped = computed(() => groupSubtasks(props.tasks, isCollapsed))
const rows = computed(() => grouped.value.tasks.filter(({id}) => !grouped.value.hidden.has(id)))
const depthOf = (task: TaskResponse) => grouped.value.depths.get(task.id) ?? 0

// Typed Record so adding a sort to PLANNER_SIDEBAR_SORTS without a label (or
// vice versa) fails the type check instead of silently hiding the option.
const SORT_LABEL_KEYS: Record<PlannerSidebarSort, string> = {
	'none': 'planner.sortDefault',
	'priority:desc': 'sorting.options.priorityDesc',
	'priority:asc': 'sorting.options.priorityAsc',
	'title:asc': 'sorting.options.titleAsc',
	'title:desc': 'sorting.options.titleDesc',
	'created:desc': 'sorting.options.createdDesc',
	'created:asc': 'sorting.options.createdAsc',
	'percent_done:desc': 'sorting.options.percentDoneDesc',
	'percent_done:asc': 'sorting.options.percentDoneAsc',
	'duration:desc': 'planner.sortDurationDesc',
	'duration:asc': 'planner.sortDurationAsc',
	'random': 'planner.sortRandom',
}

const sortOptions = computed<{value: PlannerSidebarSort, label: string}[]>(
	() => PLANNER_SIDEBAR_SORTS.map(value => ({value, label: t(SORT_LABEL_KEYS[value])})),
)

const unscheduledSeconds = computed(() => props.tasks.reduce((sum, task) => sum + task.duration, 0))

const isDropTarget = ref(false)

function activate(task: TaskResponse) {
	if (props.insertMode && access.canEdit(task)) {
		emit('schedule', task)
	} else {
		emit('openTask', task.id)
	}
}

function onRowEsc() {
	// The planner takes it from here: it ends the insert mode.
	if (!props.insertMode) {
		blurFocused()
	}
}

// Up and down go from row to row through all lists; Tab also stops at every button in between.
function focusSibling(event: KeyboardEvent, delta: 1 | -1) {
	const row = (event.target as HTMLElement).closest('.sidebar-task')
	const rows = [...row?.closest('.planner-sidebar')?.querySelectorAll<HTMLElement>('.sidebar-task') ?? []]
	rows[rows.findIndex(el => el === row) + delta]?.focus()
}

// dragleave also fires when the pointer moves onto a child (a task row), so
// only clear the highlight when actually leaving the sidebar.
function onDragLeave(event: DragEvent) {
	if (event.currentTarget instanceof HTMLElement
		&& event.relatedTarget instanceof Node
		&& event.currentTarget.contains(event.relatedTarget)) {
		return
	}
	isDropTarget.value = false
}

// The sidebar's own rows are no drop for it: a row of a missed plan released a few
// pixels from where it was picked up would otherwise lose its dates.
function isOwnDrag(event: DragEvent): boolean {
	return event.dataTransfer?.types.includes(PLANNER_DRAG_FROM_SIDEBAR) ?? false
}

function onDragOver(event: DragEvent) {
	if (isOwnDrag(event)) {
		return
	}
	event.preventDefault()
	isDropTarget.value = true
}

function onDrop(event: DragEvent) {
	isDropTarget.value = false
	if (isOwnDrag(event)) {
		return
	}
	const taskId = getDraggedTaskId(event)
	if (taskId !== null) {
		emit('unschedule', taskId)
	}
}

const projectList = useProjects()

function taskColor(task: TaskResponse): string {
	return plannerTaskColor(task.hex_color, projectList.projects[task.project_id]?.hex_color)
}

function projectName(task: TaskResponse): string {
	return projectList.projects[task.project_id]?.title ?? ''
}

function onDragStart(event: DragEvent, task: TaskResponse) {
	if (!access.canEdit(task)) {
		event.preventDefault()
		return
	}
	placement?.startDrag(task)
	setDraggedTask(event, task.id)
	event.dataTransfer?.setData(PLANNER_DRAG_FROM_SIDEBAR, '1')
}
</script>

<style lang="scss" scoped>
.planner-sidebar {
	flex: 0 0 16rem;
	inline-size: 16rem;
	display: flex;
	flex-direction: column;
	min-block-size: 0;
	border: 1px solid var(--grey-200);
	border-radius: $radius;
	background: var(--white);
	padding: .75rem;
	overflow-y: auto;
	overflow-x: hidden;

	&.is-drop-target {
		border-color: var(--primary);
		background: var(--grey-100);
	}

	// Rises from the bottom edge over the grid, leaving the top of the grid in view.
	&.is-sheet {
		position: fixed;
		inset-inline: 0;
		// Above a banner along the bottom edge, which would cover the last tasks.
		inset-block-end: var(--bottom-banners-end-height, 0);
		z-index: 30;
		inline-size: auto;
		max-block-size: 75dvh;
		padding-block-end: calc(.75rem + env(safe-area-inset-bottom));
		border-end-start-radius: 0;
		border-end-end-radius: 0;
		border-block-end: 0;
		box-shadow: 0 -4px 16px hsla(0, 0%, 0%, .2);
		overscroll-behavior: contain;
		animation: planner-sheet-in .18s ease-out;
	}
}

.sheet-close {
	position: absolute;
	inset-block-start: .25rem;
	inset-inline-end: .25rem;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	inline-size: 2.25rem;
	block-size: 2.25rem;
	color: var(--grey-500);
}

@keyframes planner-sheet-in {
	from {
		transform: translateY(100%);
	}
}

@media (prefers-reduced-motion: reduce) {
	.planner-sidebar.is-sheet {
		animation: none;
	}
}

.sidebar-title {
	display: flex;
	align-items: center;
	gap: .4rem;
	font-size: .9rem;
	margin-block-end: .5rem;

	&.is-overdue {
		color: var(--danger);
	}

	&.is-missed {
		color: var(--warning-text);
	}
}

.sidebar-total {
	color: var(--grey-500);
	font-size: .8rem;
	font-weight: 400;
	font-variant-numeric: tabular-nums;
}

.past-count {
	display: inline-block;
	min-inline-size: 1.3em;
	padding: 0 .3em;
	border-radius: 1em;
	background: var(--danger);
	color: var(--white);
	font-size: .75rem;
	text-align: center;

	.is-missed & {
		background: hsla(var(--warning-h), var(--warning-s), var(--warning-l), .18);
		color: var(--warning-text);
	}
}

.task-past-date {
	color: var(--danger);
	font-size: .75rem;
	white-space: nowrap;

	&.is-missed {
		color: var(--warning-text);
	}
}

.task-due-date {
	font-size: .75rem;
	white-space: nowrap;
}

.sidebar-controls {
	display: flex;
	align-items: center;
	gap: .35rem;
	margin-block-end: .75rem;
}

.sort-select {
	flex: 1 1 auto;
	min-inline-size: 0;

	select {
		inline-size: 100%;
	}
}

.no-tasks {
	font-size: .8rem;
	color: var(--grey-500);
}

.past-list {
	margin-block-end: 1.5rem;
}

.task-list {
	list-style: none;
	margin: 0;
	display: flex;
	flex-direction: column;
	gap: .35rem;
}

.sidebar-task {
	position: relative;
	cursor: grab;
	border: 1px solid var(--grey-200);
	border-inline-start: 3px solid var(--task-color);
	border-radius: 4px;
	padding: .4rem .5rem;
	background: var(--white);
	font-size: .95rem;
	min-inline-size: 0;
	margin-inline-start: calc(var(--subtask-depth, 0) * .9rem);

	&:active {
		cursor: grabbing;
	}

	&:hover {
		background: var(--grey-100);
	}

	&:focus-visible {
		outline: 2px solid var(--primary);
		outline-offset: 1px;
	}
}

.task-title {
	display: block;
	overflow-wrap: anywhere;
	// Kept clear for the done check, so it never covers the title.
	padding-inline-end: 1.25rem;
}

// Grey like the list view's checkbox, primary once hovered or checked.
.sidebar-task .sidebar-check {
	inset-block-start: .35rem;
	inset-inline-end: .3rem;
	color: var(--grey-400);

	&:hover,
	&.is-checked {
		background-color: transparent;
		color: var(--primary);
	}
}

.task-meta {
	display: flex;
	align-items: center;
	flex-wrap: wrap;
	gap: .4rem;
	margin-block-start: .15rem;
	min-inline-size: 0;

	// On lines of their own, below the one that ends with the plan button.
	:deep(.planner-mark.has-text) {
		flex-basis: 100%;
		order: 1;
	}

	@media (pointer: coarse) {
		// Reaches past the button, which would make the row much taller at this size.
		:deep(.subtask-toggle)::after {
			content: '';
			position: absolute;
			inset-block: calc((100% - 2.75rem) / 2);
			inset-inline: 0;
		}
	}

	// Tame PriorityLabel's oversized Bulma .icon box and centre it inline.
	:deep(.priority-label) {
		display: inline-flex;
		align-items: center;
		font-size: .8rem;
		line-height: 1.4;

		.icon {
			block-size: auto;
			margin: 0;
			padding: 0 .15rem 0 0;
		}

		svg {
			block-size: .85em;
			inline-size: auto;
			vertical-align: middle;
		}
	}
}

.task-project {
	font-size: .8rem;
	color: var(--grey-500);
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.task-duration {
	flex: 0 0 auto;
	padding: 0 .3rem;
	border-radius: 3px;
	background: var(--grey-200);
	color: var(--grey-700);
	font-size: .75rem;
	font-variant-numeric: tabular-nums;
	white-space: nowrap;
}

// Picks the task to place it with a click or tap on the grid: what a finger and a keyboard have
// in place of dragging the row there.
.task-plan {
	flex: 0 0 auto;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	margin-inline-start: auto;
	padding: .15rem .3rem;
	border: 0;
	border-radius: 4px;
	background: transparent;
	color: var(--grey-400);
	font-size: .8rem;
	cursor: pointer;
	opacity: 0;
	transition: opacity .12s ease, color .12s ease;

	.sidebar-task:is(:hover, :focus-within) &,
	&.is-picked {
		opacity: 1;
	}

	&:hover,
	&:focus-visible,
	&.is-picked {
		color: var(--primary);
	}

	@media (hover: none) {
		opacity: 1;
	}

	@media (pointer: coarse) {
		padding: .4rem .6rem;
		font-size: 1rem;
	}
}

.sidebar-task.is-readonly {
	cursor: pointer;
}

// Where a task that can be changed has its plan button: this one can only be opened.
.task-lock {
	flex: 0 0 auto;
	display: inline-flex;
	align-items: center;
	margin-inline-start: auto;
	padding: .15rem .3rem;
	color: var(--grey-400);
	font-size: .75rem;
}

.task-percent {
	flex: 0 0 auto;
	font-size: .8rem;
	color: var(--grey-500);
	font-variant-numeric: tabular-nums;
}
</style>
