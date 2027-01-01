import type {BasicColorSchema} from '@vueuse/core'
import type {SupportedLocale} from '@/i18n'
import type {DefaultProjectViewKind} from '@/constants/projectView'
import type {Priority} from '@/constants/priorities'
import type {DateDisplay} from '@/constants/dateDisplay'
import type {TimeFormat} from '@/constants/timeFormat'
import type {IRelationKind} from '@/types/IRelationKind'
import type {TaskReminder, UserGeneralSettings} from '@/client/generated'
import {
	PrefixMode,
	resolveDateOrder,
	resolvePrefixes,
	resolveQuickAddLanguages,
	type DateOrder,
	type Prefixes,
	type QuickAddLanguage,
	type QuickAddSyntax,
} from '@/modules/quickAddMagic'
import {DEFAULT_PROJECT_VIEW_SETTINGS} from '@/constants/projectView'
import {PRIORITIES} from '@/constants/priorities'
import {DATE_DISPLAY} from '@/constants/dateDisplay'
import {TIME_FORMAT} from '@/constants/timeFormat'
import {RELATION_KIND} from '@/types/IRelationKind'
import {REMINDER_PERIOD_RELATIVE_TO_TYPES} from '@/types/IReminderPeriodRelativeTo'
import type {PlannerSettings} from '@/helpers/plannerSettings'
import type {TaskDragSettings} from '@/helpers/taskDragSettings'
import type {QuickTimer} from '@/helpers/quickTimers'

export interface FrontendSettings {
	play_sound_when_done: boolean
	quick_add_magic_mode: PrefixMode
	/** The characters used when `quick_add_magic_mode` is custom. */
	quick_add_magic_prefixes?: Prefixes
	/** Read through resolveQuickAddLanguages(): absent means English and the interface language. */
	quick_add_magic_languages?: readonly QuickAddLanguage[]
	/** Read through resolveDateOrder(): absent means what the interface language does. */
	quick_add_magic_date_order?: DateOrder
	color_schema: BasicColorSchema
	allow_icon_changes: boolean
	filter_id_used_on_overview: number | null
	default_view?: DefaultProjectViewKind
	minimum_priority?: Priority
	date_display: DateDisplay
	time_format: TimeFormat
	default_task_relation_type: IRelationKind
	background_brightness: number | null
	always_show_bucket_task_count: boolean
	show_kanban_card_updated: boolean
	show_last_viewed: boolean
	sidebar_width: number | null
	comment_sort_order: 'asc' | 'desc'
	filter_editor_mode: 'simple' | 'advanced'
	desktop_quick_entry_shortcut: string
	quick_add_default_reminders: {relative_period?: number}[]
	time_tracking_default_start?: string
	default_due_time?: string
	/**
	 * The planner's settings, complete once the account has any. Absent until a device
	 * saved some: the first planner opened then brings over what that device kept locally.
	 */
	planner?: PlannerSettings
	/** Read through resolveTaskDragSettings(): absent or partial means defaults. */
	task_drag?: TaskDragSettings
	/** Read through useQuickTimers(): absent means the default ones. */
	quick_timers?: QuickTimer[]
}

export function taskRemindersFromSettings(
	reminders: Readonly<FrontendSettings['quick_add_default_reminders']> | undefined,
): TaskReminder[] {
	return (reminders ?? []).map(reminder => ({
		relative_period: reminder.relative_period,
		relative_to: REMINDER_PERIOD_RELATIVE_TO_TYPES.DUEDATE,
	}))
}

/** The user's prefix characters, with the languages and the date order they type in. */
export function getQuickAddPrefixes({language, frontend_settings: settings}: {
	language: SupportedLocale,
	frontend_settings: Pick<
		FrontendSettings,
		'quick_add_magic_mode' | 'quick_add_magic_prefixes' | 'quick_add_magic_languages' | 'quick_add_magic_date_order'
	>,
}): QuickAddSyntax | null {
	const prefixes = resolvePrefixes(settings.quick_add_magic_mode, settings.quick_add_magic_prefixes)
	return prefixes && {
		...prefixes,
		languages: resolveQuickAddLanguages(settings.quick_add_magic_languages, language),
		dateOrder: resolveDateOrder(settings.quick_add_magic_date_order, language),
	}
}

export interface ExtraSettingsLink {
	text: string
	url: string
}

export interface ExtraSettingsLinks {
	[key: string]: ExtraSettingsLink
}

export function isNavigableUrl(url: string): boolean {
	try {
		const {protocol} = new URL(url, window.location.origin)
		return protocol === 'http:' || protocol === 'https:'
	} catch {
		return false
	}
}

export type UserSettings = Required<Omit<UserGeneralSettings, '$schema' | 'frontend_settings' | 'extra_settings_links' | 'language'>> & {
	frontend_settings: FrontendSettings
	extra_settings_links: ExtraSettingsLinks
	language: SupportedLocale
}

// A const would read PrefixMode at module-init time, which the import cycle through
// @/modules/quickAddMagic leaves undefined.
export function defaultFrontendSettings(): FrontendSettings {
	return {
		play_sound_when_done: true,
		quick_add_magic_mode: PrefixMode.Default,
		color_schema: 'auto',
		allow_icon_changes: true,
		filter_id_used_on_overview: null,
		default_view: DEFAULT_PROJECT_VIEW_SETTINGS.FIRST,
		minimum_priority: PRIORITIES.MEDIUM,
		date_display: DATE_DISPLAY.RELATIVE,
		time_format: TIME_FORMAT.HOURS_24,
		default_task_relation_type: RELATION_KIND.RELATED,
		background_brightness: null,
		always_show_bucket_task_count: false,
		show_kanban_card_updated: false,
		show_last_viewed: true,
		sidebar_width: null,
		comment_sort_order: 'asc',
		filter_editor_mode: 'simple',
		desktop_quick_entry_shortcut: 'CmdOrCtrl+Shift+A',
		default_due_time: undefined,
		time_tracking_default_start: '09:00',
		quick_add_default_reminders: [],
	}
}
