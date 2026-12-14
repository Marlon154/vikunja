// The planner's settings, kept in the account as `frontend_settings.planner`.
// Plain data and checks only: the settings page and the account queries use
// these too, so nothing here may reach into the planner view.

// 'full': a calendar week from the user's first weekday. 'work': the same week, with the
// days outside the account's work week folded into strips. 'days': `days_to_show` days
// from the anchor.
export type PlannerWeekShape = 'full' | 'work' | 'days'
export const PLANNER_WEEK_SHAPES: PlannerWeekShape[] = ['full', 'work', 'days']

// Sidebar sort is a "<field>:<order>" string, or 'random' (no backend equivalent,
// so we shuffle client-side). Date fields are intentionally excluded: dated tasks
// live in the grid, not the unscheduled sidebar.
export type PlannerSidebarSort =
	| 'none'
	| 'priority:desc' | 'priority:asc'
	| 'title:asc' | 'title:desc'
	| 'created:desc' | 'created:asc'
	| 'percent_done:desc' | 'percent_done:asc'
	| 'duration:desc' | 'duration:asc'
	| 'random'

export const PLANNER_SIDEBAR_SORTS: PlannerSidebarSort[] = [
	'none',
	'priority:desc', 'priority:asc',
	'title:asc', 'title:desc',
	'created:desc', 'created:asc',
	'percent_done:desc', 'percent_done:asc',
	'duration:desc', 'duration:asc',
	'random',
]

// Default: no explicit sort — show the order the server returns.
export const DEFAULT_PLANNER_SIDEBAR_SORT: PlannerSidebarSort = 'none'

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

export type PlannerSettingKey = keyof PlannerSettings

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

export const PLANNER_SETTING_KEYS = Object.keys(defaultPlannerSettings()) as PlannerSettingKey[]

const MINUTES_PER_DAY = 24 * 60

/** Minutes after midnight of a complete 24h "HH:MM" time, or null for anything else. */
export function plannerTimeToMinutes(time: unknown): number | null {
	if (typeof time !== 'string') return null
	const match = /^(\d{1,2}):(\d{2})$/.exec(time.trim())
	if (!match) return null
	const hours = Number(match[1])
	const minutes = Number(match[2])
	if (hours > 23 || minutes > 59) return null
	return hours * 60 + minutes
}

function isMinutes(value: unknown): boolean {
	return typeof value === 'number' && Number.isFinite(value) && value >= 1 && value <= MINUTES_PER_DAY
}

const VALIDATORS: {[K in PlannerSettingKey]: (value: unknown) => boolean} = {
	day_start: value => plannerTimeToMinutes(value) !== null,
	day_end: value => plannerTimeToMinutes(value) !== null,
	default_duration_minutes: isMinutes,
	slot_minutes: isMinutes,
	week_shape: value => PLANNER_WEEK_SHAPES.includes(value as PlannerWeekShape),
	days_to_show: value => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 31,
	show_done: value => typeof value === 'boolean',
	show_overdue: value => typeof value === 'boolean',
	sidebar_sort: value => PLANNER_SIDEBAR_SORTS.includes(value as PlannerSidebarSort),
	show_busy: value => typeof value === 'boolean',
}

export function isValidPlannerSetting<K extends PlannerSettingKey>(key: K, value: unknown): value is PlannerSettings[K] {
	return VALIDATORS[key](value)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The known keys of a stored value that hold something usable; anything else is left out. */
export function validPlannerSettings(raw: unknown): Partial<PlannerSettings> {
	if (!isPlainObject(raw)) return {}
	const valid: Partial<PlannerSettings> = {}
	for (const key of PLANNER_SETTING_KEYS) {
		if (isValidPlannerSetting(key, raw[key])) (valid as Record<string, unknown>)[key] = raw[key]
	}
	return valid
}

/** A stored value over the defaults: missing or invalid keys get their default. */
export function resolvePlannerSettings(raw: unknown): PlannerSettings {
	return {...defaultPlannerSettings(), ...validPlannerSettings(raw)}
}

// Where the planner kept its settings on each device before they moved into the account.
export const LEGACY_PLANNER_SETTINGS_KEY = 'planner-settings'
export const LEGACY_PLANNER_SIDEBAR_SORT_KEY = 'planner-sidebar-sort'
// Used by a build that was never released.
const UNRELEASED_PLANNER_SETTINGS_KEY = 'planner-settings-v2'
export const LEGACY_PLANNER_STORAGE_KEYS = [
	LEGACY_PLANNER_SETTINGS_KEY,
	LEGACY_PLANNER_SIDEBAR_SORT_KEY,
	UNRELEASED_PLANNER_SETTINGS_KEY,
]

const LEGACY_KEYS: Record<string, PlannerSettingKey> = {
	dayStart: 'day_start',
	dayEnd: 'day_end',
	defaultDurationMinutes: 'default_duration_minutes',
	slotMinutes: 'slot_minutes',
	daysToShow: 'days_to_show',
	showDone: 'show_done',
	showOverdue: 'show_overdue',
}

/**
 * The settings a device kept locally, as the account stores them: `settings` is the
 * JSON under 'planner-settings' (camelCase keys), `sidebarSort` the string under
 * 'planner-sidebar-sort'. Only valid values are taken.
 */
export function plannerSettingsFromLegacy(settings: string | null, sidebarSort: string | null): Partial<PlannerSettings> {
	const converted: Record<string, unknown> = {}
	let parsed: unknown
	try {
		parsed = settings === null ? null : JSON.parse(settings)
	} catch {
		parsed = null
	}
	if (isPlainObject(parsed)) {
		for (const [legacy, key] of Object.entries(LEGACY_KEYS)) {
			if (legacy in parsed) converted[key] = parsed[legacy]
		}
		if (typeof parsed.fullWeek === 'boolean') converted.week_shape = parsed.fullWeek ? 'full' : 'days'
	}
	if (sidebarSort !== null) {
		// useStorage wrote the plain string; be lenient with a JSON-quoted one.
		let sort: unknown = sidebarSort
		try {
			const json = JSON.parse(sidebarSort)
			if (typeof json === 'string') sort = json
		} catch {
			// The plain string.
		}
		converted.sidebar_sort = sort
	}
	return validPlannerSettings(converted)
}
