import {useStorage} from '@vueuse/core'

import {DEFAULT_PLANNER_SIDEBAR_SORT, type PlannerSidebarSort} from './usePlannerTasks'

// 'full': a calendar week from the user's first weekday. 'work': the same week, with the
// days outside the account's work week folded into strips. 'days': `days_to_show` days
// from the anchor.
export type PlannerWeekShape = 'full' | 'work' | 'days'
export const PLANNER_WEEK_SHAPES: PlannerWeekShape[] = ['full', 'work', 'days']

export interface PlannerSettings {
	// Working hours ("HH:MM") define the initial zoom/scroll window — the grid
	// still renders the full 0–24h so off-hours stay reachable by scrolling.
	day_start: string
	day_end: string
	default_duration_minutes: number
	slot_minutes: number
	week_shape: PlannerWeekShape
	// Number of days shown when week_shape is 'days' (rolling window, 1–31).
	days_to_show: number
	show_done: boolean
	// Show all overdue tasks in a sidebar section. Grid layout is unaffected.
	show_overdue: boolean
	sidebar_sort: PlannerSidebarSort
	// Project planner views: show the user's scheduled tasks from other projects as busy
	// time. A view can override this default.
	show_busy: boolean
}

export function defaultPlannerSettings(): PlannerSettings {
	return {
		day_start: '08:00',
		day_end: '18:00',
		default_duration_minutes: 60,
		slot_minutes: 30,
		week_shape: 'full',
		days_to_show: 7,
		show_done: false,
		show_overdue: false,
		sidebar_sort: DEFAULT_PLANNER_SIDEBAR_SORT,
		show_busy: false,
	}
}

// Module-level so every caller shares the same reactive ref within the tab.
const settings = useStorage<PlannerSettings>('planner-settings-v2', defaultPlannerSettings(), localStorage, {mergeDefaults: true})

export function useCalendarSettings() {
	return {settings}
}
