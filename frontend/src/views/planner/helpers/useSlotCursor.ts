import {computed, nextTick, ref, watch, type Ref} from 'vue'
import dayjs from 'dayjs'

import {dayStep} from './blockKeyActions'
import {dayKey} from './dayLayout'
import {daysBetween} from './plannerDates'

/** The slot the cursor marks. */
export interface CursorSlot {
	day: Date
	minutes: number
	span: number
}

export interface SlotCursorOptions {
	// The grid's tab stop, which the cursor belongs to.
	el: Ref<HTMLElement | null>
	// The days with a column of their own.
	openDays: Ref<Date[]>
	slotMinutes: () => number
	// Where a new cursor starts and how long it is.
	startMinutes: () => number
	defaultMinutes: () => number
	onMove: (slot: CursorSlot) => void
	// The cursor left the visible days.
	onLeaveView: (delta: 1 | -1) => void
	onEnter: (slot: CursorSlot) => void
}

const MINUTES_PER_DAY = 24 * 60

/**
 * The time grid's keyboard cursor (APG grid pattern): the grid is a single tab stop, arrows move a
 * day × slot cursor, shift with up or down resizes it and Enter acts on the slot.
 */
export function useSlotCursor({
	el,
	openDays,
	slotMinutes,
	startMinutes,
	defaultMinutes,
	onMove,
	onLeaveView,
	onEnter,
}: SlotCursorOptions) {
	const cursor = ref<{date: string, minutes: number, span: number} | null>(null)
	const focused = ref(false)

	const slot = computed<CursorSlot | null>(() => cursor.value && {
		day: dayjs(cursor.value.date).startOf('day').toDate(),
		minutes: cursor.value.minutes,
		span: cursor.value.span,
	})

	function snap(minutes: number, max: number): number {
		return Math.min(Math.max(Math.round(minutes / slotMinutes()) * slotMinutes(), 0), max)
	}

	function closestOpenDay(date: Date): Date | undefined {
		return [...openDays.value].sort((a, b) => Math.abs(daysBetween(date, a)) - Math.abs(daysBetween(date, b)))[0]
	}

	function init() {
		if (cursor.value) {
			return
		}
		const span = Math.max(snap(defaultMinutes(), MINUTES_PER_DAY), slotMinutes())
		const day = closestOpenDay(new Date())
		if (day) {
			cursor.value = {date: dayKey(day), minutes: snap(startMinutes(), MINUTES_PER_DAY - span), span}
		}
	}

	// The days change when the cursor or the toolbar turns the page, and when a day is folded.
	watch(openDays, () => {
		const day = slot.value && closestOpenDay(slot.value.day)
		if (cursor.value && day) {
			cursor.value = {...cursor.value, date: dayKey(day)}
		}
	})

	function announce() {
		nextTick(() => {
			if (slot.value && focused.value) {
				onMove(slot.value)
				el.value?.querySelector('.slot-cursor')?.scrollIntoView({block: 'nearest', inline: 'nearest'})
			}
		})
	}

	// A click focuses the grid too, but only the keyboard gets the cursor: a pointer
	// double-clicks and drags for the same things.
	function onFocus() {
		if (el.value?.matches(':focus-visible')) {
			init()
			focused.value = true
			announce()
		}
	}

	function onBlur() {
		focused.value = false
	}

	function focus() {
		init()
		focused.value = true
		el.value?.focus()
		announce()
	}

	function moveDays(delta: 1 | -1) {
		if (!slot.value || !cursor.value) {
			return
		}
		const index = openDays.value.findIndex(day => dayKey(day) === cursor.value?.date)
		const next = openDays.value[index + delta]
		cursor.value = {...cursor.value, date: dayKey(next ?? dayjs(slot.value.day).add(delta, 'day'))}
		if (!next) {
			onLeaveView(delta)
		}
	}

	function onKeydown(event: KeyboardEvent) {
		if (event.ctrlKey || event.metaKey || event.altKey) {
			return
		}
		if (event.key === 'Escape') {
			event.preventDefault()
			cursor.value = null
			el.value?.blur()
			return
		}
		const vertical = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
		const days = event.shiftKey ? 0 : dayStep(event.key)
		const isEnter = event.key === 'Enter' && !event.shiftKey
		if (vertical === 0 && days === 0 && !isEnter) {
			return
		}
		event.preventDefault()
		init()
		focused.value = true
		if (!cursor.value || !slot.value) {
			return
		}
		if (isEnter) {
			onEnter(slot.value)
			return
		}
		const {minutes, span} = cursor.value
		if (days !== 0) {
			moveDays(days)
		} else if (event.shiftKey) {
			const grown = Math.max(span + vertical * slotMinutes(), slotMinutes())
			cursor.value = {...cursor.value, span: Math.min(grown, MINUTES_PER_DAY - minutes)}
		} else {
			cursor.value = {...cursor.value, minutes: snap(minutes + vertical * slotMinutes(), MINUTES_PER_DAY - span)}
		}
		announce()
	}

	return {
		slot,
		focused,
		focus,
		onFocus,
		onBlur,
		onKeydown,
	}
}
