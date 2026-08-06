<template>
	<div
		ref="columnEl"
		class="day-column"
		:class="{
			'is-drop-target': isDropTarget && dropPreview === null,
			'is-non-work': nonWork,
		}"
		:data-day="dayKey"
		@dragover.prevent="onDragOver"
		@dragleave="onDragLeave"
		@drop="onDrop"
		@dblclick="onDblClick"
		@pointerdown="onCreatePointerDown"
		@click="onPlaceClick"
		@pointermove="onPlaceHover"
		@pointerleave="onPlaceLeave"
	>
		<div
			v-for="hour in 24"
			:key="hour"
			class="hour-slot"
			:style="{height: `${pxPerMinute * 60}px`}"
		/>

		<div
			v-if="selStart !== null && selEnd !== null"
			class="paint-selection"
			:style="{
				top: `${selStart * pxPerMinute}px`,
				height: `${Math.max(selEnd - selStart, slotMinutes) * pxPerMinute}px`,
			}"
		/>

		<div
			v-if="dropPreview"
			class="drop-preview"
			:style="{
				top: `${dropPreview.top}px`,
				height: `${dropPreview.height}px`,
			}"
		>
			{{ dropPreview.label }}
		</div>

		<div
			v-if="cursor"
			class="slot-cursor"
			:style="{
				top: `${cursor.minutes * pxPerMinute}px`,
				height: `${cursor.span * pxPerMinute}px`,
			}"
		/>

		<div
			v-if="isToday"
			class="now-line"
			:style="{top: `${nowMinutes * pxPerMinute}px`}"
		>
			<span class="now-dot" />
			<span class="now-bar" />
		</div>

		<CalendarBlock
			v-for="block in blocks"
			:key="block.occurrence.key"
			:occurrence="block.occurrence"
			:day="day"
			:col="block.col"
			:cols="block.cols"
			:top-minutes="block.topMinutes"
			:duration-minutes="block.durationMinutes"
			:px-per-minute="pxPerMinute"
			:slot-minutes="slotMinutes"
			@open="taskId => emit('openTask', taskId)"
			@update="payload => emit('updateBlock', payload)"
		/>
	</div>
</template>

<script setup lang="ts">
import {computed, inject, onBeforeUnmount, ref} from 'vue'
import {useIntervalFn, useNow} from '@vueuse/core'
import dayjs from 'dayjs'

import CalendarBlock from './CalendarBlock.vue'
import type {TimedBlock} from '../helpers/dayLayout'
import {useLongPress} from '../helpers/useLongPress'
import {getDraggedTaskId} from '../helpers/dragData'
import {atMinutesOfDay, minutesOfDay} from '../helpers/plannerDates'
import {PLANNER_PLACEMENT} from '../helpers/types'
import {usePlannerTimeFormatter} from '../helpers/usePlannerTimeFormatter'
import {usePlannerAccess} from '../helpers/usePlannerAccess'

const props = defineProps<{
	day: Date
	blocks: TimedBlock[]
	pxPerMinute: number
	slotMinutes: number
	// A day outside the work week, opened from its strip.
	nonWork?: boolean
	// The keyboard's slot cursor while it is in this column.
	cursor?: {minutes: number, span: number} | null
}>()

const emit = defineEmits<{
	openTask: [taskId: number]
	updateBlock: [payload: {taskId: number, start: Date | null, end: Date | null}]
	dropTask: [payload: {taskId: number, minutes: number}]
	createTask: [payload: {startMinutes: number, endMinutes: number | null}]
}>()

const columnEl = ref<HTMLElement | null>(null)
const isDropTarget = ref(false)
const placement = inject(PLANNER_PLACEMENT, null)
const access = usePlannerAccess()
const formatTime = usePlannerTimeFormatter()
// Where the dragged task would start if it were dropped now.
const dropMinutes = ref<number | null>(null)

// The slot a dragged task would take, as long as the task itself. A drag from outside the planner
// says nothing about its length and only lights up the column.
const dropPreview = computed(() => {
	const seconds = placement?.seconds.value ?? null
	if (!isDropTarget.value || dropMinutes.value === null || seconds === null) {
		return null
	}
	const start = atMinutesOfDay(props.day, dropMinutes.value)
	const end = start.add(seconds, 'second')
	const minutes = Math.min(Math.max(seconds / 60, props.slotMinutes), 24 * 60 - dropMinutes.value)
	return {
		top: dropMinutes.value * props.pxPerMinute,
		height: minutes * props.pxPerMinute,
		label: `${formatTime.value(start.toDate())} – ${formatTime.value(end.toDate())}`,
	}
})

function onDragOver(event: DragEvent) {
	isDropTarget.value = true
	dropMinutes.value = minutesAt(event.clientY)
}

// A task picked in the sidebar lands where the grid is clicked or tapped next. A mouse shows
// the slot under it first, like a drag does; a finger has nothing to hover with.
const picked = computed(() => placement?.picked.value ?? null)

function onPlaceClick(event: MouseEvent) {
	if (!picked.value) {
		return
	}
	isDropTarget.value = false
	dropMinutes.value = null
	emit('dropTask', {taskId: picked.value.id, minutes: minutesAt(event.clientY)})
}

function onPlaceHover(event: PointerEvent) {
	if (!picked.value || event.pointerType !== 'mouse') {
		return
	}
	isDropTarget.value = true
	dropMinutes.value = minutesAt(event.clientY)
}

function onPlaceLeave() {
	if (!picked.value) {
		return
	}
	isDropTarget.value = false
	dropMinutes.value = null
}
// A ticking clock (not a mount-time snapshot) so the now-line moves to the
// right column when midnight passes without a remount.
const now = useNow({scheduler: cb => useIntervalFn(cb, 60_000)})
const selStart = ref<number | null>(null)
const selEnd = ref<number | null>(null)

const dayKey = computed(() => dayjs(props.day).format('YYYY-MM-DD'))
const isToday = computed(() => dayjs(props.day).isSame(now.value, 'day'))
const nowMinutes = computed(() => minutesOfDay(now.value))

// Listeners for an in-flight paint gesture, torn down on unmount so a mid-drag
// re-render can't leak them onto document.
let activeMove: ((e: PointerEvent) => void) | null = null
let activeEnd: ((e: PointerEvent) => void) | null = null
let activeCancel: (() => void) | null = null
function detachCreate() {
	if (activeMove) {
		document.removeEventListener('pointermove', activeMove)
	}
	if (activeEnd) {
		document.removeEventListener('pointerup', activeEnd)
	}
	if (activeCancel) {
		document.removeEventListener('pointercancel', activeCancel)
	}
	activeMove = null
	activeEnd = null
	activeCancel = null
}
onBeforeUnmount(detachCreate)

const longPress = useLongPress()

// dragleave also fires when the pointer moves onto a child block, so only
// clear the highlight when actually leaving the column.
function onDragLeave(event: DragEvent) {
	if (event.currentTarget instanceof HTMLElement
		&& event.relatedTarget instanceof Node
		&& event.currentTarget.contains(event.relatedTarget)) {
		return
	}
	isDropTarget.value = false
	dropMinutes.value = null
}

function onDrop(event: DragEvent) {
	isDropTarget.value = false
	dropMinutes.value = null
	const taskId = getDraggedTaskId(event)
	if (taskId === null || !columnEl.value) {
		return
	}

	emit('dropTask', {taskId, minutes: minutesAt(event.clientY)})
}

// Pixel position within the column → minute-of-day, snapped to the slot grid.
function minutesAt(clientY: number): number {
	if (!columnEl.value) {
		return 0
	}
	const raw = (clientY - columnEl.value.getBoundingClientRect().top) / props.pxPerMinute
	const snapped = Math.round(raw / props.slotMinutes) * props.slotMinutes
	return Math.min(Math.max(snapped, 0), 24 * 60 - props.slotMinutes)
}

function onEmptyArea(target: EventTarget | null): boolean {
	return !(target as HTMLElement)?.closest?.('.calendar-block')
}

// Desktop: double-click an empty slot to create with the default duration.
function onDblClick(event: MouseEvent) {
	if (!onEmptyArea(event.target) || picked.value || !access.canCreate.value) {
		return
	}
	emit('createTask', {startMinutes: minutesAt(event.clientY), endMinutes: null})
}

function onCreatePointerDown(event: PointerEvent) {
	if (!onEmptyArea(event.target) || picked.value || !access.canCreate.value
		|| (event.pointerType === 'mouse' && event.button !== 0)) {
		return
	}
	const startY = event.clientY
	const startMinutes = minutesAt(startY)

	if (event.pointerType !== 'mouse') {
		// Touch/pen: long-press creates at the slot; moving first bails so the
		// gesture doesn't hijack vertical scrolling of the grid.
		longPress.start(event, () => emit('createTask', {startMinutes, endMinutes: null}))
		return
	}

	// Click-drag paints a range; a plain click does nothing (dblclick handles it).
	let painting = false
	const onMove = (e: PointerEvent) => {
		if (!painting && Math.abs(e.clientY - startY) > 4) {
			painting = true
		}
		if (painting) {
			const m = minutesAt(e.clientY)
			selStart.value = Math.min(startMinutes, m)
			selEnd.value = Math.max(startMinutes, m)
		}
	}
	const onCancel = () => {
		detachCreate()
		selStart.value = null
		selEnd.value = null
	}
	const onUp = () => {
		const start = selStart.value
		const end = selEnd.value
		onCancel()
		if (painting && start !== null && end !== null) {
			emit('createTask', {startMinutes: start, endMinutes: Math.max(end, start + props.slotMinutes)})
		}
	}
	activeMove = onMove
	activeEnd = onUp
	activeCancel = onCancel
	document.addEventListener('pointermove', onMove)
	document.addEventListener('pointerup', onUp)
	document.addEventListener('pointercancel', onCancel)
}
</script>

<style lang="scss" scoped>
.day-column {
	position: relative;
	flex: 1 1 0;
	min-inline-size: 0;
	border-inline-start: 1px solid var(--grey-200);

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

.hour-slot {
	border-block-end: 1px solid var(--grey-200);
	box-sizing: border-box;
}

.paint-selection {
	position: absolute;
	inset-inline: 2px;
	z-index: 14;
	border-radius: 4px;
	background-color: var(--primary);
	opacity: .25;
	pointer-events: none;
}

.drop-preview {
	position: absolute;
	inset-inline: 2px;
	z-index: 14;
	overflow: hidden;
	padding: 2px 6px;
	border: 1px dashed var(--primary);
	border-radius: 4px;
	background-color: hsla(var(--primary-h), var(--primary-s), var(--primary-l), .18);
	color: var(--primary);
	font-size: .75rem;
	font-weight: 700;
	line-height: 1.15;
	white-space: nowrap;
	pointer-events: none;
}

// Above the now-line, so it stays visible on today.
.slot-cursor {
	position: absolute;
	inset-inline: 2px;
	z-index: 16;
	border: 2px dashed var(--primary);
	border-radius: 4px;
	background-color: hsla(var(--primary-hsl), .08);
	pointer-events: none;
}

.now-line {
	position: absolute;
	inset-inline: 0;
	display: flex;
	align-items: center;
	transform: translateY(-50%);
	z-index: 15;
	pointer-events: none;
}

.now-dot {
	flex: 0 0 auto;
	inline-size: 9px;
	block-size: 9px;
	margin-inline-start: -4px;
	border-radius: 50%;
	background-color: var(--danger);
}

.now-bar {
	flex: 1 1 auto;
	block-size: 2px;
	background-color: var(--danger);
}
</style>
