import dayjs from 'dayjs'
import type {LocationQuery, LocationQueryRaw} from 'vue-router'

import {PLANNER_VIEW_MODES, type PlannerViewMode} from './types'

// The date the planner shows and its mode live in the url as `?date=2026-12-14&mode=week`.
export const PLANNER_DATE_PARAM = 'date'
export const PLANNER_MODE_PARAM = 'mode'

// A task to choose a time for, as `?plan=12`. Dropped from the url once it is picked.
export const PLANNER_PICK_PARAM = 'plan'

const DATE_FORMAT = 'YYYY-MM-DD'

function single(value: LocationQuery[string] | undefined): string | null {
	const first = Array.isArray(value) ? value[0] : value
	return typeof first === 'string' ? first : null
}

/** The local day a `YYYY-MM-DD` value names, or null for anything else (including 2026-02-30). */
export function parsePlannerDate(value: LocationQuery[string] | undefined): Date | null {
	const raw = single(value)
	const match = raw === null ? null : /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw)
	if (!match) {
		return null
	}
	const [year, month, day] = match.slice(1).map(Number)
	const date = new Date(year, month - 1, day)
	if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
		return null
	}
	return date
}

export function parsePlannerPick(value: LocationQuery[string] | undefined): number | null {
	const id = Number(single(value))
	return Number.isInteger(id) && id > 0 ? id : null
}

export function parsePlannerMode(value: LocationQuery[string] | undefined): PlannerViewMode | null {
	const raw = single(value)
	return PLANNER_VIEW_MODES.includes(raw as PlannerViewMode) ? raw as PlannerViewMode : null
}

export function formatPlannerDate(date: Date): string {
	return dayjs(date).format(DATE_FORMAT)
}

/** The query with the planner's date and mode set, everything else in it kept. */
export function plannerQuery(current: LocationQuery, date: Date, mode: PlannerViewMode): LocationQueryRaw {
	return {
		...current,
		[PLANNER_DATE_PARAM]: formatPlannerDate(date),
		[PLANNER_MODE_PARAM]: mode,
	}
}
