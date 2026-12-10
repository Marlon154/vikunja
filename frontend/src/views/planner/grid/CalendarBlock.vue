<template>
	<div
		ref="blockEl"
		class="calendar-block"
		:class="{
			'is-ghost': occurrence.isGhost,
			'is-done': occurrence.task.done,
			'is-dragging': isInteracting,
			'is-moving': isMoving,
			'is-completing': quickDone?.isLeaving(occurrence.task, 'grid'),
		}"
		:style="blockStyle"
		:title="tooltip"
		role="button"
		tabindex="0"
		@pointerdown="onMovePointerDown"
		@touchmove="onTouchMove"
		@contextmenu="onContextMenu"
		@keydown.enter.prevent="emit('open', occurrence.task.id)"
		@keydown.space.prevent="emit('open', occurrence.task.id)"
		@keydown.t.exact.prevent="!occurrence.isGhost && quickDone?.toggle(occurrence.task)"
	>
		<span class="block-time">{{ timeLabel }}</span>
		<span class="block-title">{{ occurrence.task.title }}</span>
		<span class="block-meta">
			<span
				v-if="projectName"
				class="block-project"
			>{{ projectName }}</span>
			<PriorityLabel
				class="block-priority"
				:priority="occurrence.task.priority"
				:done="occurrence.task.done"
			/>
			<span
				v-if="occurrence.task.percent_done > 0"
				class="block-percent"
			>{{ Math.round(occurrence.task.percent_done * 100) }}%</span>
		</span>
		<div
			v-if="!occurrence.isGhost"
			class="resize-handle"
			@pointerdown.stop="onResizePointerDown"
		>
			<span class="grip-dot" />
			<span class="grip-dot" />
			<span class="grip-dot" />
		</div>
		<!-- Ghost occurrences are read-only projections, so they get no check. -->
		<PlannerDoneCheck
			v-if="!occurrence.isGhost"
			:task="occurrence.task"
		/>
	</div>

	<Teleport to="body">
		<div
			v-if="isMoving"
			class="calendar-block drag-preview"
			:style="previewStyle"
		>
			<span class="block-time">{{ timeLabel }}</span>
			<span class="block-title">{{ occurrence.task.title }}</span>
		</div>
	</Teleport>
</template>

<script setup lang="ts">
import {computed, inject, onBeforeUnmount, ref} from 'vue'
import dayjs from 'dayjs'

import {useProjects} from '@/composables/useProjects'
import {getTextColor} from '@/helpers/color/getTextColor'
import {formatDuration} from '@/helpers/time/taskDuration'
import {isEditorContentEmpty} from '@/helpers/editorContentEmpty'
import PriorityLabel from '@/components/tasks/partials/PriorityLabel.vue'
import PlannerDoneCheck from '../PlannerDoneCheck.vue'
import {ALL_DAY_DROP_TARGET, PLANNER_QUICK_DONE, type PlannedOccurrence} from '../helpers/types'
import {plannerTaskColor} from '../helpers/taskColor'
import {usePlannerTimeFormatter} from '../helpers/usePlannerTimeFormatter'
import {atMinutesOfDay, daysBetween, minutesOfDay} from '../helpers/plannerDates'

const props = defineProps<{
	occurrence: PlannedOccurrence
	day: Date
	col: number
	cols: number
	topMinutes: number
	durationMinutes: number
	pxPerMinute: number
	slotMinutes: number
}>()

const emit = defineEmits<{
	open: [taskId: number]
	update: [payload: {taskId: number, start: Date | null, end: Date | null}]
}>()

const projectList = useProjects()
const blockEl = ref<HTMLElement | null>(null)
const allDayDropTarget = inject(ALL_DAY_DROP_TARGET, ref(null))
const quickDone = inject(PLANNER_QUICK_DONE, null)

const resizeDeltaMinutes = ref(0)
const isInteracting = ref(false)
const isMoving = ref(false)
const grabOffset = ref({x: 0, y: 0})
const previewPos = ref({x: 0, y: 0})
const previewSize = ref({w: 0, h: 0})

const color = computed(() => plannerTaskColor(
	props.occurrence.task.hex_color,
	projectList.projects[props.occurrence.task.project_id]?.hex_color,
))

const projectName = computed(() => projectList.projects[props.occurrence.task.project_id]?.title ?? '')
const textColor = computed(() => getTextColor(color.value))

// One parser per block — instantiating one per tooltip recompute is wasted work.
const descriptionParser = new DOMParser()

// Hover tooltip: title plus a plain-text excerpt of the (rich-text) description,
// since blocks are too small to show the description inline.
const tooltip = computed(() => {
	const task = props.occurrence.task
	const heading = `${task.title}\n${rangeLabel.value}`
	if (isEditorContentEmpty(task.description)) {
		return heading
	}
	const text = descriptionParser.parseFromString(task.description, 'text/html').body.textContent?.trim() ?? ''
	if (!text) {
		return heading
	}
	const excerpt = text.length > 280 ? `${text.slice(0, 280)}…` : text
	return `${heading}\n\n${excerpt}`
})

const effectiveTop = computed(() => props.topMinutes * props.pxPerMinute)
const effectiveHeight = computed(() => Math.max(
	(props.durationMinutes + resizeDeltaMinutes.value) * props.pxPerMinute,
	props.slotMinutes * props.pxPerMinute,
))

const blockStyle = computed(() => ({
	top: `${effectiveTop.value}px`,
	height: `${effectiveHeight.value}px`,
	insetInlineStart: `${(props.col / props.cols) * 100}%`,
	inlineSize: `${(1 / props.cols) * 100}%`,
	'--block-color': color.value,
	'--block-text': textColor.value,
}))

// A floating clone teleported to <body> follows the cursor, so it isn't clipped
// by the grid's scroll container when dragged over the sidebar/all-day row.
const previewStyle = computed(() => ({
	left: `${previewPos.value.x}px`,
	top: `${previewPos.value.y}px`,
	inlineSize: `${previewSize.value.w}px`,
	blockSize: `${previewSize.value.h}px`,
	'--block-color': color.value,
	'--block-text': textColor.value,
}))

const formatTime = usePlannerTimeFormatter()
const rangeLabel = computed(() => {
	const {start, end} = props.occurrence
	const length = formatDuration(dayjs(end).diff(start, 'second'))
	const range = `${formatTime.value(start)} – ${formatTime.value(end)}`
	return length ? `${range} · ${length}` : range
})
// While the bottom edge is dragged, the label follows it: the new end and how long that makes
// the task.
const timeLabel = computed(() => {
	if (resizeDeltaMinutes.value === 0) {
		return formatTime.value(props.occurrence.start)
	}
	const minutes = Math.max(props.durationMinutes + resizeDeltaMinutes.value, props.slotMinutes)
	const end = atMinutesOfDay(props.day, props.topMinutes + minutes)
	const length = formatDuration(end.diff(props.occurrence.start, 'second'))
	return `${formatTime.value(props.occurrence.start)} – ${formatTime.value(end.toDate())} · ${length}`
})

// The rendered geometry may be clipped to this day's bounds, so date math for
// updates must work from the occurrence's real start/end, not the display size.
const realDurationMs = computed(() => dayjs(props.occurrence.end).diff(props.occurrence.start))

function snap(deltaPx: number): number {
	const minutes = deltaPx / props.pxPerMinute
	return Math.round(minutes / props.slotMinutes) * props.slotMinutes
}

const TOUCH_HOLD_MS = 350
const TOUCH_SLOP_PX = 10

// Track the listeners for the active move/resize gesture so an unmount mid-drag
// (e.g. a data reload re-keys the columns) can't leave them attached to document.
let activeMove: ((e: PointerEvent) => void) | null = null
let activeUp: ((e: PointerEvent) => void) | null = null
let activeCancel: (() => void) | null = null
let activeHold: ReturnType<typeof setTimeout> | undefined
// A finger is down on the block / has held it long enough to pick it up.
let touchArmed = false
let touchPickedUp = false
function detachInteraction() {
	clearTimeout(activeHold)
	touchArmed = false
	touchPickedUp = false
	if (activeMove) {
		document.removeEventListener('pointermove', activeMove)
	}
	if (activeUp) {
		document.removeEventListener('pointerup', activeUp)
	}
	if (activeCancel) {
		document.removeEventListener('pointercancel', activeCancel)
	}
	activeMove = null
	activeUp = null
	activeCancel = null
}
onBeforeUnmount(detachInteraction)

function attachInteraction(onMove: (e: PointerEvent) => void, onUp: (e: PointerEvent) => void, onCancel: () => void) {
	activeMove = onMove
	activeUp = onUp
	activeCancel = onCancel
	document.addEventListener('pointermove', onMove)
	document.addEventListener('pointerup', onUp)
	document.addEventListener('pointercancel', onCancel)
}

// The grid scrolls under a drag (wheel, trackpad) without the pointer moving,
// so a drag's vertical distance is the pointer's plus what the grid scrolled.
function gridScrollTop(): number {
	return blockEl.value?.closest('.grid-body')?.scrollTop ?? 0
}

function onMovePointerDown(event: PointerEvent) {
	// Only the primary button drags or opens. A right click that opens the
	// context menu never sends its pointerup, which left the drag armed.
	if (event.button !== 0) {
		return
	}
	if (props.occurrence.isGhost) {
		// Ghosts are read-only, but still let the user open the underlying task.
		emit('open', props.occurrence.task.id)
		return
	}

	const startY = event.clientY
	const startX = event.clientX
	const startScrollTop = gridScrollTop()
	// A finger on a block scrolls the grid, so touch picks a block up by holding it
	// still first. Moving before that leaves the gesture to the browser, which
	// scrolls and cancels the pointer.
	const byTouch = event.pointerType !== 'mouse'
	let scrolling = false
	const rect = blockEl.value?.getBoundingClientRect()
	grabOffset.value = {x: rect ? startX - rect.left : 0, y: rect ? startY - rect.top : 0}
	previewSize.value = {w: rect?.width ?? 0, h: rect?.height ?? 0}
	previewPos.value = {x: rect?.left ?? startX, y: rect?.top ?? startY}
	let moved = false
	// Kept as plain variables so the up-handler always hit-tests the latest
	// position; the reactive previewPos only updates once per frame.
	let hitPos = {x: rect?.left ?? startX, y: rect?.top ?? startY}
	let cursorPos = {x: startX, y: startY}
	let rafId: number | null = null

	const onMove = (e: PointerEvent) => {
		if (byTouch && !touchPickedUp) {
			if (Math.abs(e.clientX - startX) > TOUCH_SLOP_PX || Math.abs(e.clientY - startY) > TOUCH_SLOP_PX) {
				scrolling = true
				clearTimeout(activeHold)
			}
			return
		}
		if (!moved && (Math.abs(e.clientX - startX) > 3 || Math.abs(e.clientY - startY) > 3)) {
			moved = true
			isInteracting.value = true
			isMoving.value = true
		}
		if (!moved) {
			return
		}
		hitPos = {x: e.clientX - grabOffset.value.x, y: e.clientY - grabOffset.value.y}
		cursorPos = {x: e.clientX, y: e.clientY}
		if (rafId === null) {
			rafId = requestAnimationFrame(() => {
				previewPos.value = hitPos
				// Mirror the HTML5 dragover highlight for pointer drags.
				const hover = document.elementFromPoint(cursorPos.x, cursorPos.y)
					?.closest<HTMLElement>('.all-day-cell, .day-head')
				allDayDropTarget.value = hover?.dataset.day ?? null
				rafId = null
			})
		}
	}

	const endInteraction = () => {
		detachInteraction()
		if (rafId !== null) {
			cancelAnimationFrame(rafId)
			rafId = null
		}
		allDayDropTarget.value = null
		isInteracting.value = false
		isMoving.value = false
	}

	const onUp = (e: PointerEvent) => {
		endInteraction()

		const taskId = props.occurrence.task.id
		// A swipe that had nothing to scroll is not a tap.
		if (scrolling) {
			return
		}
		// A stationary click always opens the task — never reschedules it.
		if (!moved) {
			emit('open', taskId)
			return
		}

		// Small targets (the sidebar and the ~24px all-day row) are hit-tested at
		// the cursor — that's where the user points, and requiring the preview's
		// top edge to align with a thin row made those drops nearly impossible.
		// The day column is still taken from the preview block's top-centre,
		// which is what the user visually aligns for a time slot.
		const cursorEl = document.elementFromPoint(e.clientX, e.clientY)
		const overSidebar = cursorEl?.closest('.planner-sidebar')
		// The day header (the date) counts as the all-day row: dropping on
		// either means "this whole day", not the time slot beneath it.
		const allDayCell = cursorEl?.closest<HTMLElement>('.all-day-cell, .day-head')
		const previewEl = document.elementFromPoint(hitPos.x + previewSize.value.w / 2, hitPos.y)
		const dayColumn = previewEl?.closest<HTMLElement>('.day-column')
			?? cursorEl?.closest<HTMLElement>('.day-column')
		const targetDay = dayColumn?.dataset.day ?? null

		if (overSidebar) {
			// Drop on the sidebar → unschedule (back to the unscheduled list).
			emit('update', {taskId, start: null, end: null})
		} else if (allDayCell?.dataset.day) {
			// Drop on the all-day row → make it an all-day task on that day.
			const day = dayjs(allDayCell.dataset.day).startOf('day').toDate()
			emit('update', {taskId, start: day, end: day})
		} else {
			// Shift the real start by the drag delta: whole days from the column
			// change (relative to the day this segment is rendered in, which for a
			// clipped multi-day block is not the start's day) plus snapped minutes.
			// The real duration is preserved — the rendered height may be clipped.
			// Clock minutes, so the block lands on the line it was dropped at on
			// days the clocks change too.
			const origStart = dayjs(props.occurrence.start)
			const dayDelta = targetDay ? daysBetween(props.day, dayjs(targetDay)) : 0
			const draggedPx = e.clientY - startY + gridScrollTop() - startScrollTop
			const newMinutes = Math.min(
				Math.max(minutesOfDay(origStart) + snap(draggedPx), 0),
				24 * 60 - props.slotMinutes,
			)
			const newStart = atMinutesOfDay(origStart.add(dayDelta, 'day'), newMinutes)
			emit('update', {
				taskId,
				start: newStart.toDate(),
				end: newStart.add(realDurationMs.value, 'millisecond').toDate(),
			})
		}
	}

	attachInteraction(onMove, onUp, endInteraction)
	if (byTouch) {
		touchArmed = true
		activeHold = setTimeout(() => {
			touchPickedUp = true
			isInteracting.value = true
		}, TOUCH_HOLD_MS)
	}
}

// Once picked up, the finger moves the block and no longer the page. Browsers
// only honour that from a listener that was already on the element when the
// touch began, which is why this one is bound in the template and not added
// with the drag.
function onTouchMove(event: TouchEvent) {
	if (touchPickedUp && event.cancelable) {
		event.preventDefault()
	}
}

// Holding a finger still is also how a touch browser opens its context menu,
// which would take the pointer away from the drag.
function onContextMenu(event: MouseEvent) {
	if (touchArmed) {
		event.preventDefault()
	}
}

function onResizePointerDown(event: PointerEvent) {
	if (event.button !== 0) {
		return
	}
	const startY = event.clientY
	const startScrollTop = gridScrollTop()

	const onMove = (e: PointerEvent) => {
		isInteracting.value = true
		resizeDeltaMinutes.value = snap(e.clientY - startY + gridScrollTop() - startScrollTop)
	}

	const onCancel = () => {
		detachInteraction()
		resizeDeltaMinutes.value = 0
		isInteracting.value = false
	}

	const onUp = () => {
		const delta = resizeDeltaMinutes.value
		onCancel()

		if (delta === 0) {
			return
		}
		// The user drags the visible bottom edge, so the new end is anchored to
		// this day's rendered extent (a multi-day block is clipped to the day),
		// while the real start is kept.
		const visibleEnd = atMinutesOfDay(props.day, props.topMinutes + Math.max(props.durationMinutes + delta, props.slotMinutes))
		const minEnd = dayjs(props.occurrence.start).add(props.slotMinutes, 'minute')
		emit('update', {
			taskId: props.occurrence.task.id,
			start: new Date(props.occurrence.start),
			end: (visibleEnd.isBefore(minEnd) ? minEnd : visibleEnd).toDate(),
		})
	}

	attachInteraction(onMove, onUp, onCancel)
}
</script>

<style lang="scss" scoped>
.calendar-block {
	position: absolute;
	overflow: hidden;
	padding: 2px 6px;
	border-radius: 4px;
	border-inline-start: 3px solid var(--block-color);
	background-color: var(--block-color);
	color: var(--block-text);
	cursor: grab;
	user-select: none;
	// Holding a block picks it up; iOS would open its callout instead.
	-webkit-touch-callout: none;
	font-size: .85rem;
	line-height: 1.15;
	box-shadow: 0 1px 2px hsla(0, 0%, 0%, .15);

	&.is-dragging {
		cursor: grabbing;
	}

	// While moving, dim the original in place and let elementFromPoint see what's
	// underneath (the floating preview is what the user actually follows).
	&.is-moving {
		opacity: .3;
		pointer-events: none;
	}

	&.is-ghost {
		opacity: .45;
		cursor: pointer;
		background-image: repeating-linear-gradient(
			45deg,
			hsla(0, 0%, 100%, .15),
			hsla(0, 0%, 100%, .15) 4px,
			transparent 4px,
			transparent 8px
		);
	}

	&.is-done {
		opacity: .6;

		.block-title {
			text-decoration: line-through;
		}
	}
}

.drag-preview {
	position: fixed;
	z-index: 100;
	pointer-events: none;
	opacity: .95;
	box-shadow: 0 4px 12px hsla(0, 0%, 0%, .3);
}

.block-time {
	display: block;
	font-weight: 700;
	opacity: .85;
}

// Room for the done check in the top corner. Only the short time row gives it
// up, so narrow side-by-side blocks keep their full width for the title.
.calendar-block:not(.is-ghost) .block-time {
	padding-inline-end: 1.25rem;
}

.block-title {
	display: block;
	white-space: normal;
	overflow-wrap: anywhere;
}

.block-meta {
	display: flex;
	align-items: center;
	gap: .35rem;
	font-size: .75rem;
	line-height: 1.4;
	min-inline-size: 0;
}

.block-project {
	opacity: .8;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

// block-priority is the PriorityLabel root itself (the class merges onto it), so
// style it directly — a descendant `.priority-label` selector would match nothing.
.block-priority {
	flex: 0 0 auto;
	display: inline-flex;
	align-items: center;
	font-size: .72rem;
	line-height: 1;

	// Tame Bulma's ~1.5rem .icon box and shrink the glyph to the block text size.
	:deep(.icon) {
		block-size: auto;
		inline-size: auto;
		margin: 0;
		padding: 0 .12rem 0 0;
	}

	:deep(svg) {
		block-size: .8em;
		inline-size: auto;
		display: block;
	}
}

.block-percent {
	flex: 0 0 auto;
	opacity: .8;
	font-variant-numeric: tabular-nums;
}

.resize-handle {
	position: absolute;
	inset-block-end: 0;
	inset-inline: 0;
	block-size: 9px;
	cursor: ns-resize;
	// The handle is for dragging only, so a finger on it never scrolls the grid.
	touch-action: none;
	display: flex;
	align-items: center;
	justify-content: center;
	gap: 3px;
}

.grip-dot {
	inline-size: 3px;
	block-size: 3px;
	border-radius: 50%;
	background-color: var(--block-text);
	opacity: .8;
}
</style>
