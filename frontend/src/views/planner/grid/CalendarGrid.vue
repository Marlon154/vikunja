<template>
	<div
		class="calendar-grid"
		@wheel="onWheel"
	>
		<div
			class="grid-head"
			:style="headerStyle"
			@touchstart.passive="onTouchStart"
			@touchmove.passive="onTouchMove"
			@touchend.passive="onTouchEnd"
		>
			<div class="axis-gutter" />
			<template
				v-for="{day, key, nonWork, folded} in columns"
				:key="key"
			>
				<FoldedDayStrip
					v-if="folded"
					part="head"
					v-bind="stripProps(day, key)"
					@open="emit('openDay', key)"
				/>
				<!-- The date itself is a drop target meaning "this whole day": drops
				here schedule all-day, same as the all-day row below it. -->
				<div
					v-else
					class="day-head"
					:class="{
						'is-today': isToday(day),
						'is-drop-target': allDayDropDay === key,
						'is-non-work': nonWork,
					}"
					:data-day="key"
					@dragover.prevent="allDayDropDay = key"
					@dragleave="onAllDayDragLeave($event, day)"
					@drop="onAllDayDrop($event, day)"
					@click.capture="onAllDayPlace($event, day)"
				>
					<span class="day-name">{{ formatWeekday(day) }}</span>
					<span class="day-number">{{ day.getDate() }}</span>
					<span
						v-if="plannedMinutes(day) > 0"
						class="day-load"
						:class="{'is-over': plannedMinutes(day) > workingMinutes}"
						:title="$t('planner.plannedTime')"
					>{{ formatDuration(plannedMinutes(day) * 60) }}</span>
					<BaseButton
						v-if="nonWork"
						class="fold-button"
						:aria-label="$t('planner.fold.fold', {day: formatDate(day, 'dddd')})"
						:title="$t('planner.fold.fold', {day: formatDate(day, 'dddd')})"
						@click="emit('foldDay', key)"
					>
						<Icon icon="angle-right" />
						<Icon icon="angle-left" />
					</BaseButton>
				</div>
			</template>
		</div>

		<div
			class="all-day-row"
			:style="headerStyle"
		>
			<div class="axis-gutter all-day-label">
				{{ $t('planner.allDay') }}
			</div>
			<template
				v-for="{day, key, nonWork, folded} in columns"
				:key="key"
			>
				<FoldedDayStrip
					v-if="folded"
					part="all-day"
					v-bind="stripProps(day, key)"
					@open="emit('openDay', key)"
				/>
				<div
					v-else
					class="all-day-cell"
					:class="{'is-drop-target': allDayDropDay === key, 'is-non-work': nonWork}"
					:data-day="key"
					@dragover.prevent="allDayDropDay = key"
					@dragleave="onAllDayDragLeave($event, day)"
					@drop="onAllDayDrop($event, day)"
					@dblclick="onAllDayDblClick($event, day)"
					@pointerdown="onAllDayPointerDown($event, day)"
					@click.capture="onAllDayPlace($event, day)"
				>
					<!-- The check is a sibling of the chip: a button can't hold another. -->
					<div
						v-for="item in allDayItemsByDay.get(key) ?? []"
						:key="item.task.id"
						class="all-day-item"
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
							class="all-day-chip"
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
				</div>
			</template>
		</div>

		<div
			ref="bodyEl"
			class="grid-body"
			role="group"
			tabindex="0"
			:aria-label="hasPlannerKeys ? $t('planner.a11y.gridLabel') : $t('planner.a11y.gridLabelCursor')"
			@focus="slotCursor.onFocus"
			@blur="slotCursor.onBlur"
			@keydown.self="slotCursor.onKeydown"
			@touchstart.passive="onTouchStart"
			@touchmove.passive="onTouchMove"
			@touchend.passive="onTouchEnd"
		>
			<div
				class="grid-content"
				:style="{blockSize: `${pxPerHour * 24}px`}"
			>
				<div class="time-axis">
					<div
						v-for="hour in 24"
						:key="hour"
						class="axis-hour"
						:style="{height: `${pxPerMinute * 60}px`}"
					>
						<span>{{ formatHour(hour - 1) }}</span>
					</div>
				</div>
				<div class="day-columns">
					<template
						v-for="{day, key, nonWork, folded} in columns"
						:key="key"
					>
						<FoldedDayStrip
							v-if="folded"
							part="body"
							v-bind="stripProps(day, key)"
							@open="emit('openDay', key)"
						/>
						<CalendarDayColumn
							v-else
							:day="day"
							:blocks="timedBlocks.get(key) ?? []"
							:px-per-minute="pxPerMinute"
							:slot-minutes="slotMinutes"
							:non-work="nonWork"
							:cursor="cursorOn(key)"
							@openTask="taskId => emit('openTask', taskId)"
							@updateBlock="payload => emit('updateBlock', payload)"
							@dropTask="payload => emit('dropTask', {...payload, day})"
							@createTask="payload => emit('createTask', {...payload, day})"
						/>
					</template>
				</div>
			</div>
		</div>
	</div>
</template>

<script setup lang="ts">
import {computed, inject, nextTick, onMounted, provide, ref, watch} from 'vue'
import {useEventListener} from '@vueuse/core'
import dayjs from 'dayjs'

import type {TaskResponse} from '@/client/queries/tasks'
import {useProjects} from '@/composables/useProjects'
import {useTimeFormat} from '@/composables/useTimeFormat'
import {TIME_FORMAT} from '@/constants/timeFormat'
import {getTextColor} from '@/helpers/color/getTextColor'
import {formatDate, useWeekDayFromDate} from '@/helpers/time/formatDate'
import {formatDuration} from '@/helpers/time/taskDuration'
import BaseButton from '@/components/base/BaseButton.vue'
import CalendarDayColumn from './CalendarDayColumn.vue'
import FoldedDayStrip from './FoldedDayStrip.vue'
import PlannerDoneCheck from '../PlannerDoneCheck.vue'
import PlannerOrderWarning from '../PlannerOrderWarning.vue'
import {blurFocused} from '../helpers/blurFocused'
import {allDayItemsByDay as buildAllDayItemsByDay, timedBlocksByDay, dayKey} from '../helpers/dayLayout'
import {
	ALL_DAY_DROP_TARGET,
	PLANNER_DRAG_FROM_DAY,
	PLANNER_FOLD_HOVER,
	PLANNER_KEYBOARD,
	PLANNER_OPEN_DAYS,
	PLANNER_PLACEMENT,
	PLANNER_QUICK_DONE,
	PLANNER_RELATIONS,
} from '../helpers/types'
import {plannerTaskColor} from '../helpers/taskColor'
import {getDraggedTaskId, setDraggedTask} from '../helpers/dragData'
import {useHoverOpen} from '../helpers/useHoverOpen'
import {useLongPress} from '../helpers/useLongPress'
import {useSlotCursor, type CursorSlot} from '../helpers/useSlotCursor'
import {weekColumns} from '../helpers/workWeek'
import {usePlannerAccess} from '../helpers/usePlannerAccess'
import {useChipAccess} from '../helpers/useChipAccess'

const props = defineProps<{
	days: Date[]
	tasks: TaskResponse[]
	slotMinutes: number
	dayStartHour: number
	dayEndHour: number
	pxPerHour: number
	autoFit: boolean
	// Changes whenever the grid should scroll to the current time.
	nowSignal?: number
	// The account's work week while the planner shows one, else null: days outside it are
	// folded into strips unless they are in openedDays.
	workDays?: number | null
	openedDays?: ReadonlySet<string>
	// How long the keyboard's slot cursor is at first: what a created task gets.
	defaultDurationMinutes?: number
	// The cursor's slot waits for a task from the sidebar, which has the focus meanwhile.
	insertActive?: boolean
}>()

const emit = defineEmits<{
	openTask: [taskId: number]
	updateBlock: [payload: {taskId: number, start: Date | null, end: Date | null}]
	dropTask: [payload: {taskId: number, minutes: number, day: Date}]
	dropAllDay: [payload: {taskId: number, day: Date, fromDay?: Date}]
	createTask: [payload: {day: Date, startMinutes: number, endMinutes: number | null}]
	createAllDay: [payload: {day: Date}]
	navigate: [delta: number]
	page: [direction: 1 | -1]
	'update:pxPerHour': [value: number]
	openDay: [key: string]
	foldDay: [key: string]
	cursorMove: [slot: CursorSlot]
	insertAt: [slot: CursorSlot]
}>()

const projectList = useProjects()
const quickDone = inject(PLANNER_QUICK_DONE, null)
const relations = inject(PLANNER_RELATIONS, null)
const placement = inject(PLANNER_PLACEMENT, null)
// A and I are the planner's own keys; the grid is on the overview as well.
const hasPlannerKeys = inject(PLANNER_KEYBOARD, null) !== null
const access = usePlannerAccess()
const {chipEditable, chipReadOnly, chipLabel, chipConflict} = useChipAccess()
const {store: timeFormat} = useTimeFormat()
const bodyEl = ref<HTMLElement | null>(null)
const scrollbarWidth = ref(0)
const allDayDropDay = ref<string | null>(null)
// Blocks drive the same highlight during pointer drags (HTML5 dragover events
// only fire for native drags from the sidebar/chips).
provide(ALL_DAY_DROP_TARGET, allDayDropDay)

const columns = computed(() => weekColumns(props.days, props.workDays ?? null, props.openedDays ?? new Set()))

const openDays = computed(() => columns.value.filter(({folded}) => !folded).map(({day}) => day))
provide(PLANNER_OPEN_DAYS, openDays)

const slotCursor = useSlotCursor({
	el: bodyEl,
	openDays,
	slotMinutes: () => props.slotMinutes,
	startMinutes: () => props.dayStartHour * 60,
	defaultMinutes: () => props.defaultDurationMinutes ?? props.slotMinutes,
	onMove: slot => emit('cursorMove', slot),
	onLeaveView: delta => emit('navigate', delta),
	onEnter: onCursorEnter,
})

// Drawn only while it is in use: under a focused task it would just be clutter. With a task picked
// for placing it shows the room that task takes.
function cursorOn(key: string): {minutes: number, span: number} | null {
	const slot = slotCursor.slot.value
	if (!slot || dayKey(slot.day) !== key || !(slotCursor.focused.value || props.insertActive)) {
		return null
	}
	const seconds = placement?.picked.value ? placement.seconds.value : null
	return {
		minutes: slot.minutes,
		span: seconds === null ? slot.span : Math.min(Math.max(seconds / 60, props.slotMinutes), 24 * 60 - slot.minutes),
	}
}

// Enter places the picked task, opens the task under the cursor (any cell it covers) or creates
// one in an empty slot.
function onCursorEnter(slot: CursorSlot) {
	const picked = placement?.picked.value
	if (picked) {
		emit('dropTask', {taskId: picked.id, minutes: slot.minutes, day: slot.day})
		return
	}
	const hit = (timedBlocks.value.get(dayKey(slot.day)) ?? []).find(({topMinutes, durationMinutes}) =>
		topMinutes <= slot.minutes && slot.minutes < topMinutes + durationMinutes)
	if (hit) {
		emit('openTask', hit.occurrence.task.id)
		return
	}
	createAtCursor(slot)
}

function createAtCursor({day, minutes, span}: CursorSlot) {
	emit('createTask', {day, startMinutes: minutes, endMinutes: minutes + span})
}

// The planner's own shortcuts act on the cursor from anywhere on the page.
function withCursor(act: (slot: CursorSlot) => void) {
	slotCursor.focus()
	if (slotCursor.slot.value) {
		act(slotCursor.slot.value)
	}
}

defineExpose({
	focusCursor: slotCursor.focus,
	createAtCursor: () => withCursor(createAtCursor),
	insertAtCursor: () => withCursor(slot => emit('insertAt', slot)),
})

const foldHover = useHoverOpen(key => emit('openDay', key))
provide(PLANNER_FOLD_HOVER, foldHover)
useEventListener(document, ['dragend', 'drop'], () => foldHover.hover(null), {capture: true})
watch(() => placement?.picked.value, picked => {
	if (!picked) {
		foldHover.hover(null)
	}
})

function onAllDayDrop(event: DragEvent, day: Date) {
	allDayDropDay.value = null
	const taskId = getDraggedTaskId(event)
	if (taskId !== null) {
		const fromDay = event.dataTransfer?.getData(PLANNER_DRAG_FROM_DAY)
		emit('dropAllDay', {taskId, day, fromDay: fromDay ? dayjs(fromDay).toDate() : undefined})
	}
}

// dragleave also fires when the pointer moves onto a child (e.g. a chip), so
// only clear the highlight when actually leaving this cell — and only if a
// neighbouring cell's dragover hasn't already claimed it.
function onAllDayDragLeave(event: DragEvent, day: Date) {
	if (event.currentTarget instanceof HTMLElement
		&& event.relatedTarget instanceof Node
		&& event.currentTarget.contains(event.relatedTarget)) {
		return
	}
	if (allDayDropDay.value === formatDayKey(day)) {
		allDayDropDay.value = null
	}
}

function onChipDragStart(event: DragEvent, task: TaskResponse, day: Date) {
	if (!access.canEdit(task)) {
		event.preventDefault()
		return
	}
	placement?.startDrag(task)
	setDraggedTask(event, task.id)
	event.dataTransfer?.setData(PLANNER_DRAG_FROM_DAY, formatDayKey(day))
}

// A task picked in the sidebar becomes an all-day task of the day that is clicked or tapped,
// also on one of its chips: capturing keeps the chip from opening its task instead.
function onAllDayPlace(event: MouseEvent, day: Date) {
	const picked = placement?.picked.value
	if (!picked || (event.target as HTMLElement | null)?.closest?.('.fold-button')) {
		return
	}
	event.stopPropagation()
	emit('dropAllDay', {taskId: picked.id, day})
}

function onAllDayCell(target: EventTarget | null): boolean {
	return !(target as HTMLElement)?.closest?.('.all-day-item')
}

// Desktop: double-click an empty all-day cell to create an all-day task.
function onAllDayDblClick(event: MouseEvent, day: Date) {
	if (onAllDayCell(event.target) && !placement?.picked.value && access.canCreate.value) {
		emit('createAllDay', {day})
	}
}

// Touch/pen: long-press an empty all-day cell to create.
const longPress = useLongPress()
function onAllDayPointerDown(event: PointerEvent, day: Date) {
	if (!onAllDayCell(event.target) || placement?.picked.value || !access.canCreate.value) {
		return
	}
	longPress.start(event, () => emit('createAllDay', {day}))
}

// Horizontal wheel/trackpad scroll slides the window a day at a time, with a
// short cooldown so one flick doesn't skip several days.
let navCooldown = false
// A swipe turns the page, as the arrows do; a sideways scroll slides on by a day.
function navigate(delta: 1 | -1, wholePage = false) {
	if (navCooldown) {
		return
	}
	if (wholePage) {
		emit('page', delta)
	} else {
		emit('navigate', delta)
	}
	navCooldown = true
	setTimeout(() => navCooldown = false, 250)
}

function onWheel(event: WheelEvent) {
	if (Math.abs(event.deltaX) <= Math.abs(event.deltaY) || Math.abs(event.deltaX) < 30) {
		return
	}
	event.preventDefault()
	navigate(event.deltaX > 0 ? 1 : -1)
}

// A sideways swipe navigates, on the day header and on the grid itself. The grid's own touch
// gestures all start with holding still (picking up a block, creating a task) or sit on the resize
// handle, so only a finger that sets off before any of those holds is up, and then moves clearly
// sideways, is a swipe.
const SWIPE_MIN_PX = 60
const SWIPE_MAX_MS = 700
const SWIPE_START_PX = 10
const SWIPE_START_MS = 300
let touchStartX = 0
let touchStartY = 0
let touchStartTime = 0
let touchIsSwipe = false
let touchSetOff = false
function onTouchStart(event: TouchEvent) {
	touchStartX = event.touches[0].clientX
	touchStartY = event.touches[0].clientY
	touchStartTime = event.timeStamp
	touchSetOff = false
	touchIsSwipe = event.touches.length === 1
		&& !(event.target as HTMLElement | null)?.closest?.('.resize-handle')
}

function onTouchMove(event: TouchEvent) {
	// A block that was picked up keeps the finger for itself.
	if (event.defaultPrevented) {
		touchIsSwipe = false
	}
	if (!touchIsSwipe || touchSetOff) {
		return
	}
	const dx = event.touches[0].clientX - touchStartX
	const dy = event.touches[0].clientY - touchStartY
	if (Math.abs(dx) > SWIPE_START_PX || Math.abs(dy) > SWIPE_START_PX) {
		touchSetOff = true
		touchIsSwipe = event.timeStamp - touchStartTime < SWIPE_START_MS
	}
}

function onTouchEnd(event: TouchEvent) {
	if (!touchIsSwipe || !touchSetOff) {
		return
	}
	const dx = event.changedTouches[0].clientX - touchStartX
	const dy = event.changedTouches[0].clientY - touchStartY
	if (
		Math.abs(dx) > SWIPE_MIN_PX
		&& Math.abs(dx) > 2 * Math.abs(dy)
		&& event.timeStamp - touchStartTime < SWIPE_MAX_MS
	) {
		navigate(dx < 0 ? 1 : -1, true)
	}
}

const pxPerMinute = computed(() => props.pxPerHour / 60)

// Resolve the layout maps once per render instead of per column/cell — each
// task's recurrence is walked once for the whole visible range.
const allDayItemsByDay = computed(() => buildAllDayItemsByDay(props.tasks, props.days))
const timedBlocks = computed(() => timedBlocksByDay(props.tasks, props.days, props.slotMinutes))

// How much of each day is planned: its timed blocks that are still to do, projected repeats
// included. Blocks that overlap count twice, as the work does.
const plannedMinutesByDay = computed(() => {
	const totals = new Map<string, number>()
	for (const [key, blocks] of timedBlocks.value) {
		totals.set(key, blocks.reduce(
			(sum, block) => block.occurrence.task.done ? sum : sum + block.durationMinutes,
			0,
		))
	}
	return totals
})

function plannedMinutes(day: Date): number {
	return plannedMinutesByDay.value.get(formatDayKey(day)) ?? 0
}

const workingMinutes = computed(() => Math.max(props.dayEndHour - props.dayStartHour, 0) * 60)

// The body has a vertical scrollbar but the header/all-day rows don't; reserve
// the same width on them so the day-column verticals line up.
const headerStyle = computed(() => ({paddingInlineEnd: `${scrollbarWidth.value}px`}))

function measureScrollbar() {
	if (bodyEl.value) {
		scrollbarWidth.value = bodyEl.value.offsetWidth - bodyEl.value.clientWidth
	}
}

function stripProps(day: Date, key: string) {
	return {
		day,
		dayKey: key,
		blocks: timedBlocks.value.get(key) ?? [],
		allDayItems: allDayItemsByDay.value.get(key) ?? [],
		pxPerMinute: pxPerMinute.value,
		slotMinutes: props.slotMinutes,
	}
}

function taskColor(task: TaskResponse): string {
	return plannerTaskColor(task.hex_color, projectList.projects[task.project_id]?.hex_color)
}

// All-day chips are single-line; surface the project name via the tooltip.
function chipTitle(task: TaskResponse): string {
	const project = projectList.projects[task.project_id]?.title
	const title = project ? `${task.title} · ${project}` : task.title
	const related = access.isBusy(task) ? '' : relations?.describe(task)
	return related ? `${title}\n${related}` : title
}

// Choose a zoom level so the working-hours window fills the visible grid, then
// scroll to the day start. Off-hours stay reachable by scrolling.
function fitToWorkingHours() {
	if (!props.autoFit || !bodyEl.value) {
		return
	}
	const workingHours = Math.max(props.dayEndHour - props.dayStartHour, 1)
	const height = bodyEl.value.clientHeight
	if (height > 0) {
		emit('update:pxPerHour', Math.min(Math.max(Math.round(height / workingHours), 16), 200))
	}
}

function scrollToDayStart() {
	if (bodyEl.value) {
		bodyEl.value.scrollTop = props.dayStartHour * props.pxPerHour
	}
}

onMounted(() => {
	fitToWorkingHours()
	nextTick(() => {
		scrollToDayStart()
		measureScrollbar()
	})
})

useEventListener(window, 'resize', measureScrollbar)

watch(() => [props.dayStartHour, props.dayEndHour, props.autoFit], () => {
	fitToWorkingHours()
	nextTick(() => {
		scrollToDayStart()
		measureScrollbar()
	})
})

// Navigating (prev/next/today, week↔day) must keep the user's scroll position,
// so day changes only re-measure — the new content can toggle the scrollbar.
watch(() => props.days, () => nextTick(() => measureScrollbar()))

// "Today" also brings the current time into view, a third down the grid.
watch(() => props.nowSignal, () => nextTick(() => {
	if (bodyEl.value) {
		const now = dayjs()
		const nowPx = (now.hour() + now.minute() / 60) * props.pxPerHour
		bodyEl.value.scrollTo({top: Math.max(nowPx - bodyEl.value.clientHeight / 3, 0), behavior: 'smooth'})
	}
}))

watch(() => props.pxPerHour, () => nextTick(() => {
	scrollToDayStart()
	measureScrollbar()
}))

function isToday(day: Date): boolean {
	return dayjs(day).isSame(dayjs(), 'day')
}

// Locale-aware weekday names, same as the gantt timeline header.
const formatWeekday = useWeekDayFromDate()

const formatDayKey = dayKey

function formatHour(hour: number): string {
	return formatDate(
		dayjs().hour(hour).minute(0).toDate(),
		timeFormat.value === TIME_FORMAT.HOURS_24 ? 'HH:mm' : 'h A',
	)
}
</script>

<style lang="scss" scoped>
$gutter-width: 3.5rem;
$gutter-width-mobile: 2.6rem;

.calendar-grid {
	display: flex;
	flex-direction: column;
	flex: 1 1 auto;
	min-block-size: 0;
	border: 1px solid var(--grey-200);
	border-radius: $radius;
	overflow: hidden;
	background: var(--white);
}

.grid-head,
.all-day-row {
	display: flex;
	border-block-end: 1px solid var(--grey-200);
}

.day-head {
	position: relative;
	flex: 1 1 0;
	min-inline-size: 0;
	text-align: center;
	padding: .25rem 0;
	border-inline-start: 1px solid var(--grey-200);

	&.is-non-work {
		background-color: var(--grey-100);
	}

	&.is-today {
		color: var(--primary);
		font-weight: 700;
	}

	&.is-drop-target {
		background-color: var(--grey-100);
	}

	&.is-non-work.is-drop-target {
		background-color: var(--grey-200);
	}

	.day-name {
		display: block;
		font-size: .75rem;
		text-transform: uppercase;
	}

	.day-number {
		font-size: 1.1rem;
	}

	.day-load {
		display: block;
		color: var(--grey-500);
		font-size: .7rem;
		font-weight: 400;
		font-variant-numeric: tabular-nums;
		line-height: 1.2;
		white-space: nowrap;

		// More planned than the working hours hold.
		&.is-over {
			color: var(--danger);
			font-weight: 700;
		}
	}
}

// Two chevrons pointing at each other: back into a strip.
.fold-button {
	position: absolute;
	inset-block-start: 2px;
	inset-inline-end: 2px;
	display: inline-flex;
	align-items: center;
	padding: .15rem .2rem;
	border-radius: $radius;
	color: var(--grey-500);
	font-size: .65rem;

	:deep(svg) {
		inline-size: .45rem;
	}

	&:hover,
	&:focus-visible {
		background-color: var(--grey-200);
		color: var(--grey-700);
	}
}

.axis-gutter {
	flex: 0 0 $gutter-width;
	inline-size: $gutter-width;
}

.all-day-label {
	font-size: .7rem;
	color: var(--grey-500);
	display: flex;
	align-items: center;
	justify-content: flex-end;
	padding-inline-end: .35rem;
	// Two lines, as "Ganzer Tag" takes in the narrow gutter, are no taller than one row of tasks.
	line-height: 1.1;
	text-align: end;
}

.all-day-cell {
	flex: 1 1 0;
	min-inline-size: 0;
	min-block-size: 1.5rem;
	border-inline-start: 1px solid var(--grey-200);
	padding: 2px;
	display: flex;
	flex-direction: column;
	gap: 2px;

	&.is-non-work {
		background-color: var(--grey-100);
	}

	&.is-drop-target {
		background-color: var(--grey-100);
	}

	&.is-non-work.is-drop-target {
		background-color: var(--grey-200);
	}
}

.all-day-item {
	position: relative;
}

// Make room for the done check while it shows, so it doesn't cover the title.
.all-day-item.has-check:is(:hover, :focus-within) .all-day-chip {
	padding-inline-end: 1.25rem;
}

@media (hover: none) {
	.all-day-item.has-check .all-day-chip {
		padding-inline-end: 1.25rem;
	}
}

// Qualified to outrank the check's own default placement.
.all-day-item.has-order-warning .all-day-chip {
	padding-inline-end: 2.4rem;
}

.all-day-item .chip-warning {
	inset-block: 0;
	inset-inline-end: 1.25rem;
	inline-size: .85rem;
	block-size: .85rem;
	margin-block: auto;
	font-size: .85rem;
}

.all-day-item .chip-check {
	inset-block-start: 0;
	inset-inline-end: 1px;
	block-size: 100%;
	color: var(--chip-text);
}

.all-day-chip {
	display: block;
	inline-size: 100%;
	text-align: start;
	border: none;
	cursor: grab;
	border-radius: 3px;
	padding: 1px 5px;
	font-size: .82rem;
	color: var(--chip-text);
	background-color: var(--chip-color);
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;

	&.is-done {
		opacity: .6;
		text-decoration: line-through;
	}

	// Projected recurrence: read-only, visually dimmed like timed ghosts.
	&.is-ghost {
		cursor: pointer;
		opacity: .55;
		background-image: repeating-linear-gradient(
			45deg,
			hsla(0, 0%, 100%, .15),
			hsla(0, 0%, 100%, .15) 4px,
			transparent 4px,
			transparent 8px
		);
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

.grid-body {
	flex: 1 1 auto;
	min-block-size: 0;
	overflow-y: auto;

	// Inside its edge, which the grid's own clips.
	&:focus-visible {
		outline: 2px solid var(--primary);
		outline-offset: -2px;
	}
}

.grid-content {
	display: flex;
}

.time-axis {
	flex: 0 0 $gutter-width;
	inline-size: $gutter-width;
}

.axis-hour {
	position: relative;
	text-align: end;
	padding-inline-end: .35rem;
	box-sizing: border-box;

	span {
		position: relative;
		inset-block-start: -.5em;
		font-size: .7rem;
		color: var(--grey-500);
	}
}

.day-columns {
	display: flex;
	flex: 1 1 auto;
	min-inline-size: 0;
}

@media screen and (max-width: $tablet) {
	.axis-gutter,
	.time-axis {
		flex-basis: $gutter-width-mobile;
		inline-size: $gutter-width-mobile;
	}

	.all-day-label {
		font-size: .6rem;
	}

	.axis-hour {
		padding-inline-end: .2rem;

		span {
			font-size: .65rem;
		}
	}
}
</style>
