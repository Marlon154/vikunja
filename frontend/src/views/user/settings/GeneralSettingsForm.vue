<template>
	<Card
		:title="$t('user.settings.sections.personalInformation')"
		class="general-settings"
		:loading="saving"
	>
		<div class="field-group">
			<FormField
				:label="$t('user.settings.general.name')"
				layout="two-col"
			>
				<FormInput
					v-model="settings.name"
					:disabled="isExternalUser"
					:placeholder="$t('user.settings.general.newName')"
					type="text"
					@keyup.enter="updateSettings"
				/>
			</FormField>
			<p
				v-if="isExternalUser"
				class="help"
			>
				{{ $t('user.settings.general.externalUserNameChange', {provider: authProvider}) }}
			</p>
			<FormField
				v-if="ownAccount"
				:label="$t('user.settings.general.defaultProject')"
				layout="two-col"
			>
				<ProjectSearch v-model="defaultProject" />
			</FormField>
		</div>
	</Card>

	<Card
		:title="$t('user.settings.sections.taskAndNotifications')"
		class="general-settings section-block"
		:loading="saving"
	>
		<div class="field-group">
			<FormField
				:label="$t('user.settings.general.defaultView')"
				layout="two-col"
			>
				<FormSelect
					v-model="settings.frontend_settings.default_view"
					:options="defaultViewOptions"
				/>
			</FormField>
			<FormField
				:label="$t('user.settings.general.minimumPriority')"
				layout="two-col"
			>
				<FormSelect
					v-model="settings.frontend_settings.minimum_priority"
					:options="minimumPriorityOptions"
				/>
			</FormField>
			<FormField
				:label="$t('user.settings.general.defaultDueTime')"
				layout="two-col"
			>
				<FormInput
					v-model="settings.frontend_settings.default_due_time"
					type="time"
				/>
			</FormField>
			<p class="help">
				{{ $t('user.settings.general.defaultDueTimeDescription') }}
			</p>
			<FormField
				v-if="ownAccount && hasFilters"
				:label="$t('user.settings.general.filterUsedOnOverview')"
				layout="two-col"
			>
				<ProjectSearch
					v-model="filterUsedInOverview"
					:saved-filters-only="true"
				/>
			</FormField>
			<FormCheckbox
				v-model="settings.frontend_settings.show_last_viewed"
				:label="$t('user.settings.general.showLastViewed')"
			/>
			<FormCheckbox
				v-model="settings.email_reminders_enabled"
				:label="$t('user.settings.general.emailReminders')"
			/>
			<FormCheckbox
				v-model="settings.overdue_tasks_reminders_enabled"
				:label="$t('user.settings.general.overdueReminders')"
			/>
			<FormField
				v-if="settings.overdue_tasks_reminders_enabled"
				:label="$t('user.settings.general.overdueTasksRemindersTime')"
				layout="two-col"
			>
				<FormInput
					v-model="settings.overdue_tasks_reminders_time"
					type="time"
					@keyup.enter="updateSettings"
				/>
			</FormField>
		</div>
	</Card>

	<Card
		:title="$t('user.settings.sections.planner')"
		class="general-settings section-block"
		:loading="saving"
	>
		<div
			class="field-group"
			data-cy="plannerSettings"
		>
			<FormField
				v-model="planner.day_start"
				:label="$t('planner.settings.dayStart')"
				:error="plannerErrors.day_start"
				layout="two-col"
				type="text"
				placeholder="HH:MM"
				pattern="[0-2][0-9]:[0-5][0-9]"
				inputmode="numeric"
				data-cy="plannerDayStart"
			/>
			<FormField
				v-model="planner.day_end"
				:label="$t('planner.settings.dayEnd')"
				:error="plannerErrors.day_end"
				layout="two-col"
				type="text"
				placeholder="HH:MM"
				pattern="[0-2][0-9]:[0-5][0-9]"
				inputmode="numeric"
				data-cy="plannerDayEnd"
			/>
			<p class="help">
				{{ $t('user.settings.planner.workingHoursHelp') }}
			</p>
			<FormField
				:model-value="planner.default_duration_minutes"
				:label="$t('planner.settings.defaultDuration')"
				:error="plannerErrors.default_duration_minutes"
				layout="two-col"
				type="number"
				min="5"
				step="5"
				data-cy="plannerDefaultDuration"
				@update:modelValue="value => planner.default_duration_minutes = asNumber(value)"
			/>
			<FormField
				:model-value="planner.slot_minutes"
				:label="$t('planner.settings.slotDuration')"
				:error="plannerErrors.slot_minutes"
				layout="two-col"
				type="number"
				min="5"
				step="5"
				data-cy="plannerSlotMinutes"
				@update:modelValue="value => planner.slot_minutes = asNumber(value)"
			/>
			<FormField
				:label="$t('planner.settings.weekShape')"
				layout="two-col"
			>
				<FormSelect
					v-model="planner.week_shape"
					:options="weekShapeOptions"
					data-cy="plannerWeekShape"
				/>
			</FormField>
			<FormField
				v-if="planner.week_shape === 'days'"
				:model-value="planner.days_to_show"
				:label="$t('planner.settings.daysToShow')"
				:error="plannerErrors.days_to_show"
				layout="two-col"
				type="number"
				min="1"
				max="31"
				step="1"
				data-cy="plannerDaysToShow"
				@update:modelValue="value => planner.days_to_show = asNumber(value)"
			/>
			<FormCheckbox
				v-model="planner.show_done"
				:label="$t('planner.settings.showDone')"
				data-cy="plannerShowDone"
			/>
			<FormCheckbox
				v-model="planner.show_overdue"
				:label="$t('planner.settings.showOverdue')"
				data-cy="plannerShowOverdue"
			/>
			<FormCheckbox
				v-model="planner.show_busy"
				:label="$t('user.settings.planner.showBusy')"
				data-cy="plannerShowBusy"
			/>
			<p class="help">
				{{ $t('user.settings.planner.showBusyHelp') }}
			</p>
		</div>
	</Card>

	<Card
		:title="$t('user.settings.sections.taskDrag')"
		class="general-settings section-block"
		:loading="saving"
	>
		<TaskDragSettingsFields v-model="settings.frontend_settings.task_drag" />
	</Card>

	<Card
		:title="$t('user.settings.sections.localization')"
		class="general-settings section-block"
		:loading="saving"
	>
		<div class="field-group">
			<FormField
				:label="$t('user.settings.general.language')"
				layout="two-col"
			>
				<FormSelect
					v-model="settings.language"
					:options="languageOptions"
				/>
			</FormField>
			<FormField
				:label="$t('user.settings.general.timezone')"
				layout="two-col"
			>
				<Multiselect
					v-model="timezoneObject"
					:placeholder="$t('user.settings.general.timezone')"
					:search-results="timezoneSearchResults"
					:show-empty="true"
					class="timezone-select"
					label="label"
					select-placeholder=""
					@search="searchTimezones"
				/>
			</FormField>
			<FormField
				:label="$t('user.settings.general.weekStart')"
				layout="two-col"
			>
				<FormSelect
					v-model.number="settings.week_start"
					data-cy="weekStartSelect"
					:options="weekStartOptions"
				/>
			</FormField>
			<!-- Not a FormField: its label would toggle the first day when clicked. -->
			<div class="field labelled-group">
				<span :id="workWeekLabelId">{{ $t('user.settings.general.workWeek') }}</span>
				<div>
					<WeekdayPicker
						v-model="settings.work_days"
						:week-start="settings.week_start"
						:aria-labelledby="workWeekLabelId"
						:aria-describedby="`${workWeekLabelId}-help`"
						data-cy="workWeekPicker"
					/>
					<p
						:id="`${workWeekLabelId}-help`"
						class="help"
					>
						{{ $t('user.settings.general.workWeekHelp') }}
					</p>
				</div>
			</div>
			<!-- Stored the other way round, so clients that don't know it keep reopening. -->
			<FormCheckbox
				:model-value="!settings.keep_subtasks_on_repeat"
				:label="$t('user.settings.general.reopenSubtasks')"
				data-cy="reopenSubtasksCheckbox"
				@update:modelValue="reopen => settings.keep_subtasks_on_repeat = !reopen"
			/>
			<FormField
				:label="$t('user.settings.general.dateDisplay')"
				layout="two-col"
			>
				<FormSelect
					v-model="settings.frontend_settings.date_display"
					:options="dateDisplayOptions"
				/>
			</FormField>
			<FormField
				v-if="settings.frontend_settings.date_display !== 'relative'"
				:label="$t('user.settings.general.timeFormat')"
				layout="two-col"
			>
				<FormSelect
					v-model="settings.frontend_settings.time_format"
					:options="timeFormatOptions"
				/>
			</FormField>
			<FormField
				v-if="timeTrackingEnabled"
				:label="$t('user.settings.general.timeTrackingDefaultStart')"
				layout="two-col"
			>
				<FormInput
					v-model="settings.frontend_settings.time_tracking_default_start"
					type="time"
				/>
			</FormField>
		</div>
	</Card>

	<Card
		:title="$t('user.settings.sections.appearance')"
		class="general-settings section-block"
		:loading="saving"
	>
		<div class="field-group">
			<FormField
				:label="$t('user.settings.appearance.title')"
				layout="two-col"
			>
				<FormSelect
					v-model="settings.frontend_settings.color_schema"
					:options="colorSchemeOptions"
				/>
			</FormField>
			<FormField
				:label="$t('user.settings.quickAddMagic.title')"
				layout="two-col"
			>
				<FormSelect
					v-model="settings.frontend_settings.quick_add_magic_mode"
					:options="quickAddMagicModeOptions"
				/>
			</FormField>
			<div
				v-if="settings.frontend_settings.quick_add_magic_mode === PrefixMode.Custom"
				class="field quick-add-custom-prefixes"
			>
				<p class="help">
					{{ $t('user.settings.quickAddMagic.customHelp') }}
				</p>
				<div class="quick-add-custom-prefixes__grid">
					<FormField
						v-for="kind in PREFIX_KINDS"
						:key="kind"
						:label="$t(PREFIX_KIND_LABELS[kind])"
					>
						<FormSelect
							:model-value="customPrefixes[kind]"
							:options="prefixCharacterOptions"
							@update:modelValue="setCustomPrefix(kind, String($event))"
						/>
					</FormField>
				</div>
				<p
					v-if="customPrefixesError"
					class="help is-danger"
				>
					{{ $t('user.settings.quickAddMagic.duplicate') }}
				</p>
				<p
					v-else
					class="help"
				>
					{{ $t('user.settings.quickAddMagic.example', {...customPrefixes}) }}
				</p>
			</div>
			<template v-if="settings.frontend_settings.quick_add_magic_mode !== PrefixMode.Disabled">
				<!-- Not a FormField: its label would toggle the first language when clicked. -->
				<div class="field labelled-group">
					<span :id="quickAddLanguagesLabelId">{{ $t('user.settings.quickAddMagic.languages') }}</span>
					<div
						role="group"
						:aria-labelledby="quickAddLanguagesLabelId"
						:aria-describedby="`${quickAddLanguagesLabelId}-help`"
						data-cy="quickAddLanguages"
					>
						<FormCheckbox
							v-for="language in QUICK_ADD_LANGUAGES"
							:key="language"
							:model-value="quickAddLanguages.includes(language)"
							:label="getQuickAddLanguageName(language, locale)"
							@update:modelValue="active => setQuickAddLanguage(language, active)"
						/>
						<p
							:id="`${quickAddLanguagesLabelId}-help`"
							class="help"
						>
							{{ $t('user.settings.quickAddMagic.languagesHelp') }}
						</p>
					</div>
				</div>
				<FormField
					:label="$t('user.settings.quickAddMagic.dateOrder')"
					layout="two-col"
				>
					<FormSelect
						v-model="quickAddDateOrder"
						:options="quickAddDateOrderOptions"
						data-cy="quickAddDateOrder"
					/>
				</FormField>
				<p class="help">
					{{ $t('user.settings.quickAddMagic.dateOrderHelp') }}
				</p>
			</template>
			<div
				v-if="settings.frontend_settings.quick_add_magic_mode !== PrefixMode.Disabled"
				class="field"
			>
				<label class="label">{{ $t('user.settings.general.quickAddDefaultReminders') }}</label>
				<p class="help">
					{{ $t('user.settings.general.quickAddDefaultRemindersDescription') }}
				</p>
				<p class="help">
					{{ $t('user.settings.general.quickAddDefaultRemindersHint') }}
				</p>
				<Reminders
					v-model="quickAddDefaultReminders"
					:default-relative-to="REMINDER_PERIOD_RELATIVE_TO_TYPES.DUEDATE"
					:allow-absolute="false"
				/>
			</div>
			<FormField
				:label="$t('user.settings.general.defaultTaskRelationType')"
				layout="two-col"
			>
				<FormSelect
					v-model="settings.frontend_settings.default_task_relation_type"
					:options="defaultTaskRelationTypeOptions"
				/>
			</FormField>
			<FormCheckbox
				v-model="settings.frontend_settings.play_sound_when_done"
				:label="$t('user.settings.general.playSoundWhenDone')"
			/>
			<FormCheckbox
				v-model="settings.frontend_settings.allow_icon_changes"
				:label="$t('user.settings.general.allowIconChanges')"
			/>
			<FormCheckbox
				v-model="settings.frontend_settings.always_show_bucket_task_count"
				:label="$t('user.settings.general.alwaysShowBucketTaskCount')"
			/>
			<FormCheckbox
				v-model="settings.frontend_settings.show_kanban_card_updated"
				:label="$t('user.settings.general.showKanbanCardUpdated')"
			/>
			<FormField
				:label="$t('user.settings.backgroundBrightness.title')"
				layout="two-col"
			>
				<FormInput
					v-model.number="settings.frontend_settings.background_brightness"
					type="number"
					min="0"
					max="100"
					@blur="enforceBackgroundBrightnessBounds"
				/>
			</FormField>
		</div>
	</Card>

	<Card
		v-if="ownAccount && isDesktop"
		:title="$t('user.settings.sections.desktop')"
		class="general-settings section-block"
		:loading="saving"
	>
		<div class="field-group">
			<FormField
				:label="$t('user.settings.desktop.quickEntryShortcut')"
				layout="two-col"
			>
				<ShortcutRecorder
					v-model="settings.frontend_settings.desktop_quick_entry_shortcut"
					@update:modelValue="updateSettings"
				/>
			</FormField>
		</div>
	</Card>

	<Card
		:title="$t('user.settings.sections.privacy')"
		class="general-settings section-block"
		:loading="saving"
	>
		<div class="field-group">
			<FormCheckbox
				v-model="settings.discoverable_by_name"
				:label="$t('user.settings.general.discoverableByName')"
			/>
			<FormCheckbox
				v-model="settings.discoverable_by_email"
				:label="$t('user.settings.general.discoverableByEmail')"
			/>
		</div>
	</Card>

	<div class="sticky-save">
		<CustomTransition name="fade">
			<XButton
				v-if="isDirty"
				v-cy="'saveGeneralSettings'"
				:loading="saving"
				:disabled="hasErrors"
				class="is-fullwidth"
				@click="updateSettings()"
			>
				{{ $t('misc.save') }}
			</XButton>
		</CustomTransition>
	</div>
</template>


<script setup lang="ts">
import {
	createUserSettingsDraft,
	diffUserSettings,
	type UserSettingsEdits,
} from '@/client/queries/account'
import {computed, ref, useId, watch, type DeepReadonly, type Ref} from 'vue'
import {useI18n} from 'vue-i18n'
import isEqual from 'fast-deep-equal'

import {
	CUSTOM_PREFIX_CHARACTERS,
	DATE_ORDERS,
	getPrefixesError,
	getQuickAddLanguageName,
	PREFIX_KINDS,
	PREFIXES,
	PrefixMode,
	QUICK_ADD_LANGUAGES,
	resolveDateOrder,
	resolveQuickAddLanguages,
	type Prefixes,
	type QuickAddLanguage,
} from '@/modules/quickAddMagic'

import ProjectSearch from '@/components/tasks/partials/ProjectSearch.vue'
import Multiselect from '@/components/input/Multiselect.vue'
import CustomTransition from '@/components/misc/CustomTransition.vue'
import FormField from '@/components/input/FormField.vue'
import FormInput from '@/components/input/FormInput.vue'
import FormSelect from '@/components/input/FormSelect.vue'
import FormCheckbox from '@/components/input/FormCheckbox.vue'
import WeekdayPicker from '@/components/input/WeekdayPicker.vue'

import {SUPPORTED_LOCALES} from '@/i18n'
import {useQuery} from '@tanstack/vue-query'
import {timezonesQuery} from '@/client/queries/account'
import {formatDisplayDateFormat} from '@/helpers/time/formatDate'

import {useProjects} from '@/composables/useProjects'
import {useConfigStore} from '@/stores/config'
import {taskRemindersFromSettings, type UserSettings} from '@/helpers/userSettings'
import {isSavedFilterProject} from '@/client/queries/projects'
import {DEFAULT_PROJECT_VIEW_SETTINGS} from '@/constants/projectView'
import {PRIORITIES} from '@/constants/priorities'
import {DATE_DISPLAY} from '@/constants/dateDisplay'
import {TIME_FORMAT} from '@/constants/timeFormat'
import {PRO_FEATURE} from '@/constants/proFeatures'
import {RELATION_KINDS} from '@/types/IRelationKind'
import {taskDragErrors} from '@/helpers/taskDragSettings'
import TaskDragSettingsFields from './TaskDragSettingsFields.vue'
import {isDesktopApp} from '@/helpers/desktopAuth'
import ShortcutRecorder from '@/components/misc/ShortcutRecorder.vue'
import Reminders from '@/components/tasks/partials/Reminders.vue'
import {REMINDER_PERIOD_RELATIVE_TO_TYPES} from '@/types/IReminderPeriodRelativeTo'
import {
	defaultPlannerSettings,
	isValidPlannerSetting,
	PLANNER_WEEK_SHAPES,
	plannerTimeToMinutes,
	type PlannerSettingKey,
} from '@/helpers/plannerSettings'

const props = defineProps<{
	initialSettings: DeepReadonly<UserSettings>
	isExternalUser: boolean
	authProvider?: string
	saving: boolean
	// False when an admin edits someone else: hides fields tied to the editor's projects or device.
	ownAccount: boolean
}>()

const emit = defineEmits<{
	save: [edits: UserSettingsEdits, submitted: UserSettings]
}>()

defineOptions({name: 'UserSettingsGeneralForm'})

const isDesktop = isDesktopApp()

const {t, locale} = useI18n({useScope: 'global'})

const DEFAULT_PROJECT_ID = 0

const workWeekLabelId = useId()
const quickAddLanguagesLabelId = useId()

const defaultViewOptions = computed(() =>
	Object.values(DEFAULT_PROJECT_VIEW_SETTINGS).map(view => ({
		value: view,
		label: t(`project.${view}.title`),
	})),
)

const minimumPriorityOptions = computed(() => [
	{value: PRIORITIES.LOW, label: t('task.priority.low')},
	{value: PRIORITIES.MEDIUM, label: t('task.priority.medium')},
	{value: PRIORITIES.HIGH, label: t('task.priority.high')},
	{value: PRIORITIES.URGENT, label: t('task.priority.urgent')},
	{value: PRIORITIES.DO_NOW, label: t('task.priority.doNow')},
])

const weekStartOptions = computed(() => [
	{value: 0, label: t('user.settings.general.weekStartSunday')},
	{value: 1, label: t('user.settings.general.weekStartMonday')},
	{value: 2, label: t('user.settings.general.weekStartTuesday')},
	{value: 3, label: t('user.settings.general.weekStartWednesday')},
	{value: 4, label: t('user.settings.general.weekStartThursday')},
	{value: 5, label: t('user.settings.general.weekStartFriday')},
	{value: 6, label: t('user.settings.general.weekStartSaturday')},
])

const dateDisplayOptions = computed(() => [
	{value: DATE_DISPLAY.RELATIVE, label: t('user.settings.general.dateDisplayOptions.relative')},
	{value: DATE_DISPLAY.MM_DD_YYYY, label: t('user.settings.general.dateDisplayOptions.mm-dd-yyyy')},
	{value: DATE_DISPLAY.DD_MM_YYYY, label: t('user.settings.general.dateDisplayOptions.dd-mm-yyyy')},
	{value: DATE_DISPLAY.YYYY_MM_DD, label: t('user.settings.general.dateDisplayOptions.yyyy-mm-dd')},
	{value: DATE_DISPLAY.MM_SLASH_DD_YYYY, label: t('user.settings.general.dateDisplayOptions.mm/dd/yyyy')},
	{value: DATE_DISPLAY.DD_SLASH_MM_YYYY, label: t('user.settings.general.dateDisplayOptions.dd/mm/yyyy')},
	{value: DATE_DISPLAY.YYYY_SLASH_MM_DD, label: t('user.settings.general.dateDisplayOptions.yyyy/mm/dd')},
	{value: DATE_DISPLAY.DAY_MONTH_YEAR, label: formatDisplayDateFormat(new Date(), DATE_DISPLAY.DAY_MONTH_YEAR, settings.value?.frontend_settings?.time_format)},
	{value: DATE_DISPLAY.WEEKDAY_DAY_MONTH_YEAR, label: formatDisplayDateFormat(new Date(), DATE_DISPLAY.WEEKDAY_DAY_MONTH_YEAR, settings.value?.frontend_settings?.time_format)},
])

const timeFormatOptions = computed(() => [
	{value: TIME_FORMAT.HOURS_12, label: t('user.settings.general.timeFormatOptions.12h')},
	{value: TIME_FORMAT.HOURS_24, label: t('user.settings.general.timeFormatOptions.24h')},
])

const colorSchemeOptions = computed(() => [
	{value: 'light', label: t('user.settings.appearance.colorScheme.light')},
	{value: 'auto', label: t('user.settings.appearance.colorScheme.system')},
	{value: 'dark', label: t('user.settings.appearance.colorScheme.dark')},
])

const quickAddMagicModeOptions = computed(() =>
	(Object.values(PrefixMode) as PrefixMode[]).map(mode => ({
		value: mode,
		label: t(`user.settings.quickAddMagic.${mode}`),
	})),
)

const defaultTaskRelationTypeOptions = computed(() =>
	RELATION_KINDS.map(kind => ({
		value: kind,
		label: t(`task.relation.kinds.${kind}`, 1),
	})),
)

const languageOptions = computed(() =>
	Object.entries(SUPPORTED_LOCALES)
		.map(([code, title]) => ({value: code, label: title}))
		.sort((a, b) => a.label.localeCompare(b.label)),
)

const configStore = useConfigStore()
const timeTrackingEnabled = computed(() => configStore.isProFeatureEnabled(PRO_FEATURE.TIME_TRACKING))

// eslint-disable-next-line vue/no-setup-props-reactivity-loss -- seeded once; parents key the form
const seed = createUserSettingsDraft(props.initialSettings)
// An account without planner settings uses the defaults; only what is changed here gets saved.
seed.frontend_settings.planner ??= defaultPlannerSettings()
const savedSettings = ref(seed)
const settings = ref(createUserSettingsDraft(seed))

const weekShapeOptions = computed(() => PLANNER_WEEK_SHAPES.map(shape => ({
	value: shape,
	label: t(`planner.settings.weekShapes.${shape}`),
})))

const planner = computed(() => settings.value.frontend_settings.planner ?? defaultPlannerSettings())

const PLANNER_FIELD_ERRORS: Partial<Record<PlannerSettingKey, string>> = {
	day_start: 'user.settings.planner.invalidTime',
	day_end: 'user.settings.planner.invalidTime',
	default_duration_minutes: 'user.settings.planner.invalidMinutes',
	slot_minutes: 'user.settings.planner.invalidMinutes',
	days_to_show: 'user.settings.planner.invalidDays',
}

const plannerErrors = computed(() => {
	const errors: Partial<Record<PlannerSettingKey, string>> = {}
	for (const [key, message] of Object.entries(PLANNER_FIELD_ERRORS) as [PlannerSettingKey, string][]) {
		// Days to show only counts while it is shown.
		if (key === 'days_to_show' && planner.value.week_shape !== 'days') continue
		if (!isValidPlannerSetting(key, planner.value[key])) errors[key] = t(message)
	}
	return errors
})
const hasPlannerErrors = computed(() => Object.keys(plannerErrors.value).length > 0)

// An emptied field stays empty while typing; the validation above holds the save back.
function asNumber(value: string | number): number {
	return (value === '' ? '' : Number(value)) as number
}

// Plain 24h "HH:MM" text fields (no native time picker, so no OS-locale AM/PM).
// Compare as minutes, not lexically, and only once both fields hold complete
// valid times — the watcher fires per keystroke, and clamping a half-typed
// value (e.g. '9') would hijack the input. After rendering: clamped back to the
// value the field showed before, it would not render again and keep the typed time.
watch(() => planner.value.day_start, start => {
	const startMinutes = plannerTimeToMinutes(start)
	const endMinutes = plannerTimeToMinutes(planner.value.day_end)
	if (startMinutes !== null && endMinutes !== null && startMinutes > endMinutes) {
		planner.value.day_start = planner.value.day_end
	}
}, {flush: 'post'})
watch(() => planner.value.day_end, end => {
	const endMinutes = plannerTimeToMinutes(end)
	const startMinutes = plannerTimeToMinutes(planner.value.day_start)
	if (endMinutes !== null && startMinutes !== null && endMinutes < startMinutes) {
		planner.value.day_end = planner.value.day_start
	}
}, {flush: 'post'})

const quickAddDefaultReminders = computed({
	get: () => taskRemindersFromSettings(settings.value.frontend_settings.quick_add_default_reminders),
	set: reminders => {
		settings.value.frontend_settings.quick_add_default_reminders = reminders.map(reminder => ({
			relative_period: reminder.relative_period,
		}))
	},
})

const isDirty = computed(() => !isEqual(settings.value, savedSettings.value))

const PREFIX_KIND_LABELS = {
	label: 'task.attributes.labels',
	project: 'task.attributes.project',
	priority: 'task.attributes.priority',
	assignee: 'task.attributes.assignees',
} as const

const prefixCharacterOptions = CUSTOM_PREFIX_CHARACTERS.map(character => ({value: character, label: character}))

const customPrefixes = computed<Prefixes>(() => ({
	...PREFIXES[PrefixMode.Default],
	...settings.value.frontend_settings.quick_add_magic_prefixes,
}))

// Start from the characters the user is used to.
watch(() => settings.value.frontend_settings.quick_add_magic_mode, (mode, previous) => {
	const frontend = settings.value.frontend_settings
	if (mode === PrefixMode.Custom && getPrefixesError(frontend.quick_add_magic_prefixes) !== null) {
		frontend.quick_add_magic_prefixes = {...(previous && PREFIXES[previous]) || PREFIXES[PrefixMode.Default]}
	}
})

function setCustomPrefix(kind: keyof Prefixes, character: string) {
	// Replaced, not mutated: the saved settings share this object.
	settings.value.frontend_settings.quick_add_magic_prefixes = {...customPrefixes.value, [kind]: character}
}

const customPrefixesError = computed(() => settings.value.frontend_settings.quick_add_magic_mode === PrefixMode.Custom
	? getPrefixesError(customPrefixes.value)
	: null)

const quickAddLanguages = computed(() => resolveQuickAddLanguages(
	settings.value.frontend_settings.quick_add_magic_languages,
	settings.value.language,
))

function setQuickAddLanguage(language: QuickAddLanguage, isActive: boolean) {
	// Replaced, not mutated: the saved settings share this array.
	settings.value.frontend_settings.quick_add_magic_languages = QUICK_ADD_LANGUAGES.filter(candidate =>
		candidate === language ? isActive : quickAddLanguages.value.includes(candidate))
}

const quickAddDateOrder = computed({
	get: () => resolveDateOrder(
		settings.value.frontend_settings.quick_add_magic_date_order,
		settings.value.language,
	),
	set: order => {
		settings.value.frontend_settings.quick_add_magic_date_order = order
	},
})

const quickAddDateOrderOptions = computed(() => DATE_ORDERS.map(order => ({
	value: order,
	label: t(`user.settings.quickAddMagic.dateOrders.${order}`),
})))

const hasTaskDragErrors = computed(() => {
	const taskDrag = settings.value.frontend_settings.task_drag
	return taskDrag !== undefined && taskDrag.relate && taskDragErrors(taskDrag).length > 0
})
const hasErrors = computed(() =>
	customPrefixesError.value !== null || hasPlannerErrors.value || hasTaskDragErrors.value)

function enforceBackgroundBrightnessBounds() {
	const value = Number(settings.value.frontend_settings.background_brightness)
    
	if (!value || isNaN(value)) {
		settings.value.frontend_settings.background_brightness = null
	} else if (value < 0) {
		settings.value.frontend_settings.background_brightness = 0
	} else if (value > 100) {
		settings.value.frontend_settings.background_brightness = 100
	}
}

function useAvailableTimezones(settingsRef: Ref<UserSettings>) {
	const zones = useQuery(timezonesQuery())
	const searchText = ref('')
	const availableTimezones = computed(() => [...(zones.data.value ?? [])]
		.sort((a, b) => a.localeCompare(b))
		.map(value => ({value, label: value.replace(/_/g, ' ')})))
	const searchResults = computed(() => availableTimezones.value.filter(zone => zone.label.toLowerCase().includes(searchText.value.toLowerCase())))
	function search(query: string) {searchText.value = query}

	const timezoneObject = computed({
		get: () => ({
			value: settingsRef.value.timezone,
			label: settingsRef.value.timezone?.replace(/_/g, ' '),
		}),
		set: (obj) => {
			if (obj === null) {
				settingsRef.value.timezone = ''
				return
			}
			if (typeof obj === 'object' && 'value' in obj) {
				settingsRef.value.timezone = obj.value
			}
		},
	})

	return {
		availableTimezones,
		searchResults,
		search,
		timezoneObject,
	}
}

// Use the timezone composable and destructure its return values
const { 
	searchResults: timezoneSearchResults,
	search: searchTimezones, 
	timezoneObject,
} = useAvailableTimezones(settings)

const projectList = useProjects()
const defaultProject = computed({
	get: () => projectList.projects[settings.value.default_project_id],
	set(l) {
		settings.value.default_project_id = l ? l.id : DEFAULT_PROJECT_ID
	},
})
const filterUsedInOverview = computed({
	get: () => {
		const filterId = settings.value.frontend_settings.filter_id_used_on_overview
		return filterId === null ? undefined : projectList.projects[filterId]
	},
	set(l) {
		settings.value.frontend_settings.filter_id_used_on_overview = l ? l.id : null
	},
})
const hasFilters = computed(() => projectList.projectsArray.some(isSavedFilterProject))

function updateSettings() {
	if (props.saving || hasErrors.value) return
	const submitted = createUserSettingsDraft(settings.value)
	emit('save', diffUserSettings(savedSettings.value, submitted), submitted)
}

defineExpose({
	markSaved(submitted: UserSettings) {
		savedSettings.value = submitted
	},
})
</script>

<style lang="scss" scoped>
.labelled-group {
	display: flex;
	align-items: center;
	gap: .5rem;

	> span {
		flex: 0 0 50%;
	}
}

.timezone-select {
	min-inline-size: 200px;
	flex-grow: 1;

	@media screen and (max-width: $tablet) {
		min-inline-size: unset;
	}
}

.section-block + .section-block {
	margin-block-start: 1.5rem;
}

.field-group {
	display: grid;
	grid-template-columns: 1fr;
}

.quick-add-custom-prefixes__grid {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(8rem, 1fr));
	gap: .5rem 1rem;
	margin-block: .5rem;
}

.sticky-save {
	position: sticky;
	inset-block-end: 0;
	padding: .25rem 1rem 1rem;
}
</style>
