import dayjs from 'dayjs'

import {atMinutesOfDay, daysBetween, minutesOfDay} from './plannerDates'

export interface BlockKeyContext {
	start: Date
	end: Date
	slotMinutes: number
	/** The day this (possibly clipped multi-day) block segment is rendered in. */
	day: Date
	/** The days with a column of their own; folded ones are missing. Left and right step through them. */
	openDays?: readonly Date[]
}

export type BlockKeyAction =
	| {type: 'update', start: Date, end: Date}
	| {type: 'unschedule'}
	// Recognised key whose movement is clamped away — consume it (prevent
	// scrolling) but change nothing.
	| {type: 'none'}

const MINUTES_PER_DAY = 24 * 60

/** Days run with the text: in a right-to-left language the next day is on the left. */
export function dayStep(key: string): 1 | -1 | 0 {
	if (key !== 'ArrowLeft' && key !== 'ArrowRight') {
		return 0
	}
	return (key === 'ArrowRight') === (document.dir !== 'rtl') ? 1 : -1
}

// The start one slot up or down inside its own day, null when there is none.
function startBySlot({start, slotMinutes}: BlockKeyContext, dir: 1 | -1): dayjs.Dayjs | null {
	let minutes = minutesOfDay(start)
	for (;;) {
		const clamped = Math.min(Math.max(minutes + dir * slotMinutes, 0), MINUTES_PER_DAY - slotMinutes)
		// The clamp must never push the block against the arrow's direction
		// (a start in the last slot of the day would otherwise move up on ↓).
		if ((clamped - minutes) * dir <= 0) {
			return null
		}
		const moved = atMinutesOfDay(start, clamped)
		// A time the clock change skips or repeats can be on the wrong side of the
		// start (02:30 turns into 03:30), so go on to the slot beyond it.
		if (moved.diff(start) * dir > 0) {
			return moved
		}
		minutes = clamped
	}
}

// Plain move by one slot, keeping the start inside its own day like the pointer
// move does (day changes are what left/right are for).
function moveBySlot(ctx: BlockKeyContext, dir: 1 | -1): BlockKeyAction {
	const start = startBySlot(ctx, dir)
	return start ? moveTo(ctx, start) : {type: 'none'}
}

// Grow the edge the arrow points at: down extends the end later (past midnight is
// fine, like the pointer resize), up extends the start earlier but stops at its
// day's midnight.
function grow(ctx: BlockKeyContext, dir: 1 | -1): BlockKeyAction {
	const {start, end, slotMinutes} = ctx
	if (dir > 0) {
		return {type: 'update', start, end: dayjs(end).add(slotMinutes, 'minute').toDate()}
	}
	const earlier = startBySlot(ctx, dir)
	return earlier ? {type: 'update', start: earlier.toDate(), end} : {type: 'none'}
}

// Shrink from the edge the arrow points at, keeping at least one slot.
function shrink({start, end, slotMinutes}: BlockKeyContext, dir: 1 | -1): BlockKeyAction {
	const slotMs = slotMinutes * 60_000
	if (dir < 0) {
		const newStart = Math.min(start.getTime() + slotMs, end.getTime() - slotMs)
		return newStart > start.getTime() ? {type: 'update', start: new Date(newStart), end} : {type: 'none'}
	}
	const newEnd = Math.max(end.getTime() - slotMs, start.getTime() + slotMs)
	return newEnd < end.getTime() ? {type: 'update', start, end: new Date(newEnd)} : {type: 'none'}
}

function moveByDay(ctx: BlockKeyContext, dir: 1 | -1): BlockKeyAction {
	if (!ctx.openDays) {
		return moveTo(ctx, dayjs(ctx.start).add(dir, 'day'))
	}
	// Stop at the edge of the view: past it the block would be gone, and the
	// keyboard focus with it.
	const index = ctx.openDays.findIndex(day => daysBetween(day, ctx.day) === 0)
	const target = ctx.openDays[index + dir]
	return index === -1 || !target
		? {type: 'none'}
		: moveTo(ctx, dayjs(ctx.start).add(daysBetween(ctx.day, target), 'day'))
}

function moveTo({start, end}: BlockKeyContext, newStart: dayjs.Dayjs): BlockKeyAction {
	return {
		type: 'update',
		start: newStart.toDate(),
		end: newStart.add(end.getTime() - start.getTime(), 'millisecond').toDate(),
	}
}

/**
 * Maps a keydown on a focused calendar block to the planner's keyboard scheme,
 * mirroring the gantt chart's: plain arrows move (up/down by one slot,
 * left/right by a day), shift+arrow grows the edge the arrow points at,
 * ctrl/cmd+arrow shrinks it, and delete/backspace unschedules. Returns null
 * for keys not handled here so they keep their default behaviour.
 */
export function blockKeyAction(
	event: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey'>,
	ctx: BlockKeyContext,
): BlockKeyAction | null {
	const withCtrl = event.ctrlKey || event.metaKey
	if (event.altKey || (event.shiftKey && withCtrl)) {
		return null
	}
	const isPlain = !event.shiftKey && !withCtrl

	if (event.key === 'Delete' || event.key === 'Backspace') {
		return isPlain ? {type: 'unschedule'} : null
	}
	if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
		const dir = event.key === 'ArrowDown' ? 1 : -1
		if (isPlain) {
			return moveBySlot(ctx, dir)
		}
		return withCtrl ? shrink(ctx, dir) : grow(ctx, dir)
	}
	const days = dayStep(event.key)
	return days !== 0 && isPlain ? moveByDay(ctx, days) : null
}
