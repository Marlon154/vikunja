import dayjs from 'dayjs'

export interface BlockKeyContext {
	start: Date
	end: Date
	slotMinutes: number
	/** The day this (possibly clipped multi-day) block segment is rendered in. */
	day: Date
	/** Visible range bounds; day moves are clamped so the segment stays in view. */
	firstDay?: Date
	lastDay?: Date
}

export type BlockKeyAction =
	| {type: 'update', start: Date, end: Date}
	| {type: 'unschedule'}
	// Recognised key whose movement is clamped away — consume it (prevent
	// scrolling) but change nothing.
	| {type: 'none'}

const MINUTES_PER_DAY = 24 * 60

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

	if (event.key === 'Delete' || event.key === 'Backspace') {
		return event.shiftKey || withCtrl ? null : {type: 'unschedule'}
	}

	const start = dayjs(ctx.start)
	const end = dayjs(ctx.end)
	const slot = ctx.slotMinutes

	const update = (newStart: dayjs.Dayjs, newEnd: dayjs.Dayjs): BlockKeyAction =>
		newStart.isSame(start) && newEnd.isSame(end)
			? {type: 'none'}
			: {type: 'update', start: newStart.toDate(), end: newEnd.toDate()}

	if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
		const dir = event.key === 'ArrowDown' ? 1 : -1

		if (event.shiftKey) {
			// Grow the edge the arrow points at: down extends the end later
			// (past midnight is fine, like the pointer resize), up extends the
			// start earlier but stops at its day's midnight.
			if (dir > 0) {
				return update(start, end.add(slot, 'minute'))
			}
			const minutes = Math.max(start.diff(start.startOf('day'), 'minute') - slot, 0)
			return update(start.startOf('day').add(minutes, 'minute'), end)
		}

		if (withCtrl) {
			// Shrink from the edge the arrow points at, keeping at least one slot.
			if (dir < 0) {
				let newStart = start.add(slot, 'minute')
				const maxStart = end.subtract(slot, 'minute')
				if (newStart.isAfter(maxStart)) {
					newStart = maxStart
				}
				return newStart.isAfter(start) ? update(newStart, end) : {type: 'none'}
			}
			let newEnd = end.subtract(slot, 'minute')
			const minEnd = start.add(slot, 'minute')
			if (newEnd.isBefore(minEnd)) {
				newEnd = minEnd
			}
			return newEnd.isBefore(end) ? update(start, newEnd) : {type: 'none'}
		}

		// Plain move by one slot, keeping the start inside its own day like the
		// pointer move does (day changes are what left/right are for).
		const minutesIntoDay = start.diff(start.startOf('day'), 'minute')
		const clamped = Math.min(Math.max(minutesIntoDay + dir * slot, 0), MINUTES_PER_DAY - slot)
		// The clamp must never push the block against the arrow's direction
		// (a start in the last slot of the day would otherwise move up on ↓).
		if ((clamped - minutesIntoDay) * dir <= 0) {
			return {type: 'none'}
		}
		const newStart = start.startOf('day').add(clamped, 'minute')
		return update(newStart, newStart.add(end.diff(start), 'millisecond'))
	}

	if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
		if (event.shiftKey || withCtrl) {
			return null
		}
		const dir = event.key === 'ArrowRight' ? 1 : -1
		// Clamp to the visible range: past the edge the block would leave the
		// view (dropping keyboard focus), which a pointer drag can't do either.
		const targetDay = dayjs(ctx.day).startOf('day').add(dir, 'day')
		if (ctx.firstDay && targetDay.isBefore(dayjs(ctx.firstDay).startOf('day'))) {
			return {type: 'none'}
		}
		if (ctx.lastDay && targetDay.isAfter(dayjs(ctx.lastDay).startOf('day'))) {
			return {type: 'none'}
		}
		return update(start.add(dir, 'day'), end.add(dir, 'day'))
	}

	return null
}
