<template>
	<div class="month-grid">
		<div
			class="month-head"
			:style="columnsStyle"
		>
			<template
				v-for="(column, index) in columns"
				:key="column.weekday"
			>
				<button
					v-if="column.folded"
					type="button"
					class="month-weekday is-folded"
					:aria-label="$t('planner.fold.openWeekday', {day: formatDate(days[index], 'dddd')})"
					:title="$t('planner.fold.openWeekday', {day: formatDate(days[index], 'dddd')})"
					@click="emit('openWeekday', column.weekday)"
				>
					{{ formatDate(days[index], 'dd') }}
				</button>
				<div
					v-else
					class="month-weekday"
					:class="{'is-non-work': column.nonWork}"
				>
					{{ formatWeekday(days[index]) }}
					<BaseButton
						v-if="column.nonWork"
						class="fold-button"
						:aria-label="$t('planner.fold.foldWeekday', {day: formatDate(days[index], 'dddd')})"
						:title="$t('planner.fold.foldWeekday', {day: formatDate(days[index], 'dddd')})"
						@click="emit('foldWeekday', column.weekday)"
					>
						<Icon icon="angle-right" />
						<Icon icon="angle-left" />
					</BaseButton>
				</div>
			</template>
		</div>

		<div
			ref="bodyEl"
			class="month-body"
			:style="columnsStyle"
		>
			<div
				v-for="(day, index) in days"
				:key="day.toISOString()"
				class="month-cell"
				:class="{
					'is-today': isToday(day),
					'is-outside': !isCurrentMonth(day),
					'is-drop-target': dropDay === dayKey(day),
					'is-non-work': columns[index % 7].nonWork,
					'is-folded': columns[index % 7].folded,
				}"
				:title="columns[index % 7].folded
					? $t('planner.fold.openWeekday', {day: formatDate(day, 'dddd')})
					: undefined"
				:data-day="dayKey(day)"
				@dragover.prevent="dropDay = dayKey(day)"
				@dragleave="onDragLeave($event, day)"
				@drop="onDrop($event, day)"
				@dblclick="onDblClick($event, day)"
				@click.capture="onCellClick($event, day, columns[index % 7].folded)"
			>
				<template v-if="columns[index % 7].folded">
					<div class="cell-head">
						<span class="cell-number">{{ day.getDate() }}</span>
						<span
							v-if="itemsFor(day).length > 0"
							class="cell-count"
						>{{ itemsFor(day).length }}</span>
					</div>
					<div class="cell-bars">
						<span
							v-for="item in narrowItems(day)"
							:key="item.task.id"
							class="cell-bar"
							:class="{'is-ghost': item.isGhost || access.isBusy(item.task)}"
							:style="{backgroundColor: taskColor(item.task)}"
						/>
						<span
							v-if="itemsFor(day).length > narrowItems(day).length"
							class="cell-more"
						>{{ $t('planner.fold.more', {count: itemsFor(day).length - narrowItems(day).length}) }}</span>
					</div>
				</template>

				<div
					v-else
					class="cell-head"
				>
					<span class="cell-number">{{ day.getDate() }}</span>
				</div>

				<div
					v-if="!columns[index % 7].folded"
					class="cell-items"
				>
					<!-- The check is a sibling of the chip: a button can't hold another. -->
					<div
						v-for="item in visibleItems(day)"
						:key="item.task.id"
						class="month-item"
						:class="{
							'has-check': chipEditable(item),
							'is-completing': quickDone?.isLeaving(item.task, 'grid'),
							'is-linked-task': relations?.isLinked(item.task),
							'has-order-warning': chipConflict(item),
						}"
						:style="{'--chip-color': taskColor(item.task), '--chip-text': getTextColor(taskColor(item.task))}"
						@mouseenter="relations?.hover(item.task)"
						@mouseleave="relations?.hover(null)"
						@focusin="relations?.hover(item.task)"
						@focusout="relations?.hover(null)"
					>
						<button
							class="month-chip"
							:class="{
								'is-done': item.task.done,
								'is-ghost': item.isGhost,
								'is-busy': access.isBusy(item.task),
								'is-readonly': chipReadOnly(item),
							}"
							:title="chipTitle(item.task)"
							:aria-label="chipLabel(item.task)"
							:data-task-id="item.task.id"
							:draggable="chipEditable(item)"
							@dragstart="onChipDragStart($event, item.task, day)"
							@click="emit('openTask', item.task.id)"
							@keydown.t.exact.prevent="chipEditable(item) && quickDone?.toggle(item.task)"
							@keydown.esc.prevent="blurFocused"
						>
							<Icon
								v-if="chipReadOnly(item)"
								icon="lock"
								class="chip-lock"
							/>
							{{ item.task.title }}
						</button>
						<PlannerOrderWarning
							v-if="chipConflict(item)"
							:task="item.task"
							class="chip-warning"
						/>
						<PlannerDoneCheck
							v-if="chipEditable(item)"
							:task="item.task"
							class="chip-check"
						/>
					</div>

					<button
						v-if="hiddenCount(day) > 0"
						class="month-more"
						@click="expanded.add(dayKey(day))"
					>
						{{ $t('planner.showMore', {count: hiddenCount(day)}) }}
					</button>
				</div>
			</div>
		</div>
	</div>
</template>

<script setup lang="ts">
import {computed, inject, nextTick, onMounted, reactive, ref, watch} from 'vue'
import {useResizeObserver} from '@vueuse/core'
import dayjs from 'dayjs'

import type {TaskResponse} from '@/client/queries/tasks'
import BaseButton from '@/components/base/BaseButton.vue'
import {getTextColor} from '@/helpers/color/getTextColor'
import {formatDate, useWeekDayFromDate} from '@/helpers/time/formatDate'
import {useProjects} from '@/composables/useProjects'
import {blurFocused} from '../helpers/blurFocused'
import {dayKey, monthItemsByDay, type AllDayItem} from '../helpers/dayLayout'
import {plannerTaskColor} from '../helpers/taskColor'
import {getDraggedTaskId, setDraggedTask} from '../helpers/dragData'
import {monthColumns} from '../helpers/workWeek'
import {PLANNER_DRAG_FROM_DAY, PLANNER_PLACEMENT, PLANNER_QUICK_DONE, PLANNER_RELATIONS} from '../helpers/types'
import PlannerDoneCheck from '../PlannerDoneCheck.vue'
import PlannerOrderWarning from '../PlannerOrderWarning.vue'
import {usePlannerAccess} from '../helpers/usePlannerAccess'
import {useChipAccess} from '../helpers/useChipAccess'

const props = defineProps<{
	days: Date[]
	tasks: TaskResponse[]
	// Days outside this month are shown greyed; the grid always renders whole weeks.
	month: Date
	// The account's work week while the planner shows one, else null: the weekdays outside it
	// are narrow columns unless they are in openedWeekdays.
	workDays?: number | null
	openedWeekdays?: ReadonlySet<number>
}>()

const emit = defineEmits<{
	openTask: [taskId: number]
	dropAllDay: [payload: {taskId: number, day: Date, fromDay?: Date}]
	createAllDay: [payload: {day: Date}]
	openWeekday: [weekday: number]
	foldWeekday: [weekday: number]
}>()

const projectList = useProjects()
const quickDone = inject(PLANNER_QUICK_DONE, null)
const relations = inject(PLANNER_RELATIONS, null)
const placement = inject(PLANNER_PLACEMENT, null)
const access = usePlannerAccess()
const {chipEditable, chipReadOnly, chipLabel, chipConflict} = useChipAccess()

// A task picked in the sidebar goes to the day that is clicked or tapped, chips included.
function onPlace(event: MouseEvent, day: Date) {
	const picked = placement?.picked.value
	if (!picked) {
		return
	}
	event.stopPropagation()
	emit('dropAllDay', {taskId: picked.id, day})
}
const formatWeekday = useWeekDayFromDate()

const columns = computed(() => monthColumns(
	props.days[0]?.getDay() ?? 0,
	props.workDays ?? null,
	props.openedWeekdays ?? new Set(),
))
const columnsStyle = computed(() => ({
	gridTemplateColumns: columns.value
		.map(column => column.folded ? 'var(--month-folded-width)' : 'minmax(0, 1fr)')
		.join(' '),
}))

// A click on a narrow column opens it, unless a picked task is being placed there. The click's
// double-click would then land in the opened column and create a task.
let openedByClick: string | null = null
function onCellClick(event: MouseEvent, day: Date, folded: boolean) {
	if (placement?.picked.value) {
		onPlace(event, day)
		return
	}
	openedByClick = null
	if (folded) {
		openedByClick = dayKey(day)
		emit('openWeekday', day.getDay())
	}
}

const itemsByDay = computed(() => monthItemsByDay(props.tasks, props.days))

// Cleared whenever the visible month changes, so paging doesn't carry a cell's
// expanded state over to whatever day lands in that position next. Compared by
// value: another Date for the same month must not collapse the cells.
const expanded = reactive(new Set<string>())
watch(() => dayjs(props.month).format('YYYY-MM'), () => expanded.clear())

function itemsFor(day: Date): AllDayItem[] {
	return itemsByDay.value.get(dayKey(day)) ?? []
}

// Used until a cell has been measured, and if the measurement can't be taken.
const FALLBACK_CAPACITY = 3
const FALLBACK_CHIP_HEIGHT = 18

const bodyEl = ref<HTMLElement>()
// How many chip rows fit in one cell at the current row height. Cells stretch to
// fill the grid, so this is a measurement rather than a fixed cap — a tall month
// shows many more chips than a short one before collapsing the rest.
const capacity = ref(FALLBACK_CAPACITY)

function measureCapacity() {
	const cell = bodyEl.value?.querySelector('.month-cell:not(.is-folded)')
	const items = cell?.querySelector('.cell-items')
	if (!cell || !items) {
		return
	}

	const cellStyle = getComputedStyle(cell)
	const gap = parseFloat(getComputedStyle(items).rowGap) || 0
	const chipHeight = items.querySelector('.month-chip, .month-more')?.getBoundingClientRect().height
		|| FALLBACK_CHIP_HEIGHT

	const available = cell.clientHeight
		- (cell.querySelector('.cell-head')?.getBoundingClientRect().height ?? 0)
		- parseFloat(cellStyle.paddingBlockStart)
		- parseFloat(cellStyle.paddingBlockEnd)
		- gap

	capacity.value = Math.max(Math.floor((available + gap) / (chipHeight + gap)), 1)
}

useResizeObserver(bodyEl, measureCapacity)
onMounted(() => nextTick(measureCapacity))
// Chip height is read off a rendered chip, so re-measure once the data lands.
watch([() => props.days, itemsByDay], () => nextTick(measureCapacity))

function visibleItems(day: Date): AllDayItem[] {
	const items = itemsFor(day)
	if (expanded.has(dayKey(day)) || items.length <= capacity.value) {
		return items
	}
	// The "+N more" toggle occupies a row of its own.
	return items.slice(0, Math.max(capacity.value - 1, 1))
}

function hiddenCount(day: Date): number {
	return itemsFor(day).length - visibleItems(day).length
}

// A narrow cell shows a bar per task, in rows of this many, in about the room of its chip rows
// less the one its count takes.
const NARROW_BARS_PER_ROW = 4
const narrowCapacity = computed(() => Math.max(Math.floor((capacity.value - 1) * 4 / 3), 1) * NARROW_BARS_PER_ROW)

function narrowItems(day: Date): AllDayItem[] {
	const items = itemsFor(day)
	if (items.length <= narrowCapacity.value) {
		return items
	}
	// The "+n" takes a row of its own.
	return items.slice(0, Math.max(narrowCapacity.value - NARROW_BARS_PER_ROW, NARROW_BARS_PER_ROW))
}

function isToday(day: Date): boolean {
	return dayjs(day).isSame(dayjs(), 'day')
}

function isCurrentMonth(day: Date): boolean {
	return dayjs(day).isSame(dayjs(props.month), 'month')
}

function taskColor(task: TaskResponse): string {
	return plannerTaskColor(task.hex_color, projectList.projects[task.project_id]?.hex_color)
}

// Chips are single-line and often clipped; surface the project in the tooltip.
function chipTitle(task: TaskResponse): string {
	const project = projectList.projects[task.project_id]?.title
	const title = project ? `${task.title} · ${project}` : task.title
	const related = access.isBusy(task) ? '' : relations?.describe(task)
	return related ? `${title}\n${related}` : title
}

const dropDay = ref<string | null>(null)

function onDragLeave(event: DragEvent, day: Date) {
	// Moving onto a child of the same cell still counts as being over it.
	const next = event.relatedTarget
	if (next instanceof Node && (event.currentTarget as HTMLElement).contains(next)) {
		return
	}
	if (dropDay.value === dayKey(day)) {
		dropDay.value = null
	}
}

function onDrop(event: DragEvent, day: Date) {
	dropDay.value = null
	const taskId = getDraggedTaskId(event)
	if (taskId !== null) {
		const fromDay = event.dataTransfer?.getData(PLANNER_DRAG_FROM_DAY)
		emit('dropAllDay', {taskId, day, fromDay: fromDay ? dayjs(fromDay).toDate() : undefined})
	}
}

function onChipDragStart(event: DragEvent, task: TaskResponse, day: Date) {
	if (!access.canEdit(task)) {
		event.preventDefault()
		return
	}
	setDraggedTask(event, task.id)
	event.dataTransfer?.setData(PLANNER_DRAG_FROM_DAY, dayKey(day))
}

// Only an empty part of the cell creates; double-clicking a chip opens it.
function onDblClick(event: MouseEvent, day: Date) {
	if (openedByClick === dayKey(day)) {
		openedByClick = null
		return
	}
	const target = event.target
	if (!access.canCreate.value || (target instanceof HTMLElement && target.closest('.month-item, .month-more'))) {
		return
	}
	emit('createAllDay', {day})
}
</script>

<style lang="scss" scoped>
.month-grid {
	// About as wide, next to the other columns, as a folded day in the week.
	--month-folded-width: 2.5rem;

	display: flex;
	flex-direction: column;
	flex: 1;
	min-block-size: 0;
	border: 1px solid var(--grey-200);
	border-radius: $radius;
	overflow: hidden;
	background: var(--white);
}

.month-head {
	display: grid;
	border-block-end: 1px solid var(--grey-200);
	background: var(--grey-50);
}

.month-weekday {
	position: relative;
	min-inline-size: 0;
	padding: .35rem .5rem;
	font-size: .75rem;
	font-weight: 600;
	color: var(--grey-500);
	text-align: center;
	text-transform: uppercase;

	&.is-non-work {
		background: var(--grey-100);
	}

	&.is-folded {
		padding-inline: 0;
		border: 0;
		border-radius: 0;
		background: var(--grey-100);
		cursor: pointer;
		transition: background-color $transition;

		&:hover {
			background: var(--grey-200);
		}

		&:focus-visible {
			outline: 2px solid var(--primary);
			outline-offset: -2px;
		}
	}
}

// Two chevrons pointing at each other: back to a narrow column.
.fold-button {
	position: absolute;
	inset-block-start: 50%;
	inset-inline-end: .25rem;
	display: inline-flex;
	align-items: center;
	padding: .15rem .2rem;
	border-radius: $radius;
	color: var(--grey-500);
	font-size: .65rem;
	transform: translateY(-50%);

	:deep(svg) {
		inline-size: .45rem;
	}

	&:hover,
	&:focus-visible {
		background-color: var(--grey-200);
		color: var(--grey-700);
	}
}

.month-body {
	display: grid;
	grid-auto-rows: 1fr;
	flex: 1;
	min-block-size: 0;
	overflow-y: auto;
}

.month-cell {
	display: flex;
	flex-direction: column;
	gap: .15rem;
	min-block-size: 5.5rem;
	padding: .25rem;
	border-inline-end: 1px solid var(--grey-200);
	border-block-end: 1px solid var(--grey-200);
	overflow: hidden;

	&:nth-child(7n) {
		border-inline-end: 0;
	}

	&.is-outside {
		background: var(--grey-50);

		.cell-number {
			color: var(--grey-400);
		}
	}

	&.is-today .cell-number {
		background: var(--primary);
		color: var(--white);
		border-radius: 100%;
	}

	&.is-non-work {
		background: var(--grey-100);
	}

	&.is-folded {
		align-items: center;
		padding-inline: 0;
		cursor: pointer;

		&:hover {
			background: var(--grey-200);
		}

		.cell-head {
			flex-direction: column;
			align-items: center;
			gap: .15rem;
		}
	}

	&.is-drop-target {
		background: var(--primary-light);
	}
}

.cell-head {
	display: flex;
	justify-content: flex-end;
}

.cell-count {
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

.cell-bars {
	display: flex;
	flex-wrap: wrap;
	justify-content: center;
	gap: 3px;
	inline-size: 100%;
	padding-inline: 2px;
	overflow: hidden;
}

.cell-bar {
	inline-size: 4px;
	block-size: 12px;
	border-radius: 2px;

	&.is-ghost {
		opacity: .5;
	}
}

.cell-more {
	flex: 1 0 100%;
	color: var(--grey-500);
	font-size: .65rem;
	line-height: 1.2;
	text-align: center;
}

.cell-number {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	min-inline-size: 1.35rem;
	block-size: 1.35rem;
	font-size: .8rem;
	font-weight: 600;
	color: var(--grey-700);
}

.cell-items {
	display: flex;
	flex-direction: column;
	gap: .15rem;
	overflow: hidden;
}

.month-item {
	position: relative;
}

// Make room for the done check while it shows, so it doesn't cover the title.
.month-item.has-check:is(:hover, :focus-within) .month-chip {
	padding-inline-end: 1.1rem;
}

@media (hover: none) {
	.month-item.has-check .month-chip {
		padding-inline-end: 1.1rem;
	}
}

// Qualified to outrank the check's own default placement.
.month-item.has-order-warning .month-chip {
	padding-inline-end: 2.4rem;
}

.month-item .chip-warning {
	inset-block: 0;
	inset-inline-end: 1.25rem;
	inline-size: .85rem;
	block-size: .85rem;
	margin-block: auto;
	font-size: .85rem;
}

.month-item .chip-check {
	inset-block-start: 0;
	inset-inline-end: 1px;
	inline-size: 1rem;
	block-size: 100%;
	color: var(--chip-text);

	:deep(svg) {
		inline-size: .8rem;
		block-size: .8rem;
	}
}

.month-chip {
	display: block;
	inline-size: 100%;
	padding: .1rem .3rem;
	border: 0;
	border-radius: $radius;
	background: var(--chip-color);
	color: var(--chip-text);
	font-size: .7rem;
	line-height: 1.3;
	text-align: start;
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
	cursor: pointer;

	&.is-done {
		text-decoration: line-through;
		opacity: .65;
	}

	// Projected occurrences of a recurring task are read-only.
	&.is-ghost {
		opacity: .5;
		cursor: default;
	}

	&.is-readonly {
		cursor: pointer;
	}

	// Busy time: another project's task, shown faded like the timed busy blocks.
	&.is-busy {
		cursor: pointer;
		background-color: var(--grey-100);
		background-image: repeating-linear-gradient(
			-45deg,
			var(--grey-200),
			var(--grey-200) 4px,
			transparent 4px,
			transparent 8px
		);
		color: var(--grey-600);
		box-shadow: inset 3px 0 0 var(--chip-color);
	}
}

.chip-lock {
	margin-inline-end: .2rem;
	font-size: .65em;
	opacity: .75;
}

// A phone's month cell fits a handful of letters. They all go to the title; tasks are ticked
// off in the day views, or from the task itself.
@media screen and (max-width: $tablet) {
	.month-item .chip-check {
		display: none;
	}

	.month-chip,
	.month-item.has-check .month-chip {
		padding-inline: .2rem;
		text-overflow: clip;
	}
}

.month-more {
	padding: .05rem .3rem;
	border: 0;
	background: transparent;
	color: var(--grey-500);
	font-size: .7rem;
	text-align: start;
	cursor: pointer;

	&:hover {
		color: var(--grey-700);
		text-decoration: underline;
	}
}
</style>
