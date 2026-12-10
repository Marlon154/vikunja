<template>
	<aside
		class="planner-sidebar"
		:class="{'is-drop-target': isDropTarget}"
		@dragover="onDragOver"
		@dragleave="onDragLeave"
		@drop="onDrop"
	>
		<template v-if="overdueTasks.length > 0">
			<h3 class="sidebar-title is-overdue">
				{{ $t('planner.overdue') }}
				<span class="overdue-count">{{ overdueTasks.length }}</span>
			</h3>
			<ul class="task-list overdue-list">
				<li
					v-for="task in overdueTasks"
					:key="task.id"
					class="sidebar-task"
					:class="{'is-completing': quickDone?.isLeaving(task, 'sidebar')}"
					:style="{'--task-color': taskColor(task)}"
					draggable="true"
					role="button"
					tabindex="0"
					@dragstart="onDragStart($event, task)"
					@click="emit('openTask', task.id)"
					@keydown.enter.prevent="emit('openTask', task.id)"
					@keydown.space.prevent="emit('openTask', task.id)"
					@keydown.t.exact.prevent="quickDone?.toggle(task)"
				>
					<span class="task-title">{{ task.title }}</span>
					<PlannerDoneCheck
						:task="task"
						class="sidebar-check"
					/>
					<span class="task-meta">
						<span class="task-overdue-date">{{ overdueDateLabel(task) }}</span>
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
					</span>
				</li>
			</ul>
		</template>

		<h3 class="sidebar-title">
			{{ $t('planner.unscheduled') }}
		</h3>

		<div class="sidebar-controls">
			<FilterPopup
				v-model="filter"
				show-saved-filters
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
				v-for="task in tasks"
				:key="task.id"
				class="sidebar-task"
				:class="{'is-completing': quickDone?.isLeaving(task, 'sidebar')}"
				:style="{'--task-color': taskColor(task)}"
				draggable="true"
				role="button"
				tabindex="0"
				@dragstart="onDragStart($event, task)"
				@click="emit('openTask', task.id)"
				@keydown.enter.prevent="emit('openTask', task.id)"
				@keydown.space.prevent="emit('openTask', task.id)"
				@keydown.t.exact.prevent="quickDone?.toggle(task)"
			>
				<span class="task-title">{{ task.title }}</span>
				<PlannerDoneCheck
					:task="task"
					class="sidebar-check"
				/>
				<span class="task-meta">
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
					<span
						v-if="task.percent_done > 0"
						class="task-percent"
					>{{ Math.round(task.percent_done * 100) }}%</span>
				</span>
			</li>
		</ul>
	</aside>
</template>

<script setup lang="ts">
import {computed, inject, ref} from 'vue'

import {useI18n} from 'vue-i18n'

import type {TaskResponse} from '@/client/queries/tasks'
import type {TaskFilterParams} from '@/client/queries/tasks'
import {formatDate} from '@/helpers/time/formatDate'
import {formatDuration} from '@/helpers/time/taskDuration'
import {PLANNER_SIDEBAR_SORTS, type PlannerSidebarSort} from './helpers/usePlannerTasks'
import FilterPopup from '@/components/project/partials/FilterPopup.vue'
import PriorityLabel from '@/components/tasks/partials/PriorityLabel.vue'
import {useProjects} from '@/composables/useProjects'
import {plannerTaskColor} from './helpers/taskColor'
import {overdueAnchor} from './helpers/overdue'
import {PLANNER_DRAG_FROM_SIDEBAR, PLANNER_DRAG_PREVIEW, PLANNER_QUICK_DONE} from './helpers/types'
import PlannerDoneCheck from './PlannerDoneCheck.vue'

defineProps<{
	tasks: TaskResponse[]
	overdueTasks: TaskResponse[]
}>()

const emit = defineEmits<{
	openTask: [taskId: number]
	unschedule: [taskId: number]
}>()

const filter = defineModel<TaskFilterParams>('filter', {required: true})
const sort = defineModel<PlannerSidebarSort>('sort', {required: true})

const {t} = useI18n({useScope: 'global'})
const quickDone = inject(PLANNER_QUICK_DONE, null)
const dragPreview = inject(PLANNER_DRAG_PREVIEW, null)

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

const isDropTarget = ref(false)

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

// The sidebar's own rows are no drop for it: an overdue row released a few
// pixels from where it was picked up would otherwise lose all its dates.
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
	const taskId = Number(event.dataTransfer?.getData('text/plain'))
	if (taskId) {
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

function overdueDateLabel(task: TaskResponse): string {
	const anchor = overdueAnchor(task)
	return anchor ? formatDate(anchor, 'll') : ''
}

function onDragStart(event: DragEvent, task: TaskResponse) {
	dragPreview?.start(task)
	event.dataTransfer?.setData('text/plain', String(task.id))
	event.dataTransfer?.setData(PLANNER_DRAG_FROM_SIDEBAR, '1')
	if (event.dataTransfer) {
		event.dataTransfer.effectAllowed = 'move'
	}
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
}

.sidebar-title {
	font-size: .9rem;
	margin-block-end: .5rem;

	&.is-overdue {
		color: var(--danger);
	}
}

.overdue-count {
	display: inline-block;
	min-inline-size: 1.3em;
	padding: 0 .3em;
	border-radius: 1em;
	background: var(--danger);
	color: var(--white);
	font-size: .75rem;
	text-align: center;
}

.task-overdue-date {
	color: var(--danger);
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

.overdue-list {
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

	&:active {
		cursor: grabbing;
	}

	&:hover {
		background: var(--grey-100);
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

.task-percent {
	flex: 0 0 auto;
	font-size: .8rem;
	color: var(--grey-500);
	font-variant-numeric: tabular-nums;
}
</style>
