<template>
	<div class="control repeat-after-input">
		<div
			class="button-group mbs-2 mbe-2"
			role="group"
			:aria-label="$t('task.repeat.presets')"
		>
			<XButton
				v-for="preset in presets"
				:key="preset.key"
				variant="secondary"
				class="is-small"
				:class="{'is-active': isActivePreset(preset)}"
				:aria-pressed="isActivePreset(preset)"
				:disabled="disabled || undefined"
				@click="() => applyPreset(preset)"
			>
				{{ preset.label }}
			</XButton>
		</div>

		<div class="is-flex is-align-items-center mbe-2 repeat-custom">
			<label
				for="repeatInterval"
				class="pie-2"
			>
				{{ $t('task.repeat.every') }}
			</label>
			<div class="field has-addons mbe-0">
				<div class="control">
					<input
						id="repeatInterval"
						v-model.number="interval"
						:disabled="disabled || undefined"
						class="input"
						type="number"
						min="1"
						step="1"
						@change="update"
					>
				</div>
				<div class="control">
					<div class="select">
						<select
							v-model="unit"
							:aria-label="$t('task.repeat.unit')"
							:disabled="disabled || undefined"
							@change="update"
						>
							<option
								v-for="option in unitOptions"
								:key="option"
								:value="option"
							>
								{{ $t(`task.repeat.units.${option}`, unitCount) }}
							</option>
						</select>
					</div>
				</div>
			</div>
		</div>

		<template v-if="unit === REPEAT_UNITS.Weekday">
			<div
				class="weekday-chips mbe-1"
				role="group"
				:aria-label="$t('task.repeat.weekdays')"
			>
				<button
					v-for="day in orderedDays"
					:key="day"
					type="button"
					class="weekday-chip"
					:class="{'is-selected': isDaySelected(day)}"
					:aria-pressed="isDaySelected(day)"
					:aria-label="weekdayName(day, 'dddd')"
					:disabled="disabled || undefined"
					@click="toggleDay(day)"
				>
					{{ weekdayName(day, 'dd') }}
				</button>
			</div>
			<FancyCheckbox
				:model-value="weekdays === 0"
				:disabled="disabled"
				is-block
				@update:modelValue="useWorkWeek"
			>
				{{ $t('task.repeat.useWorkWeek') }}
			</FancyCheckbox>
		</template>

		<FancyCheckbox
			v-model="fromCompletion"
			:disabled="disabled"
			is-block
			@update:modelValue="onFromCompletionChange"
		>
			{{ $t('task.repeat.fromCurrentDate') }}
		</FancyCheckbox>

		<p
			v-if="repeating"
			class="help repeat-next"
		>
			{{ nextPreview ? $t('task.repeat.next', {date: nextPreview}) : $t('task.repeat.needsDate') }}
		</p>
	</div>
</template>

<script setup lang="ts">
import {computed, ref, watch} from 'vue'
import {useI18n} from 'vue-i18n'

import FancyCheckbox from '@/components/input/FancyCheckbox.vue'
import {error} from '@/message'
import {useAuthStore} from '@/stores/auth'

import type {Task as ITask} from '@/client/generated'
import {createTaskDraft} from '@/helpers/task'
import {
	DEFAULT_WORK_DAYS,
	REPEAT_UNITS,
	WEEKDAY_MASK_ALL,
	isRepeatingTask,
	nextOccurrence,
	repeatReferenceDate,
	repeatRuleFor,
	repeatToLegacy,
	taskRepeat,
	type RepeatUnit,
} from '@/helpers/repeat'
import {weekdayName} from '@/helpers/repeatSummary'
import {weekdayOrder} from '@/helpers/time/calendarGrid'
import {formatDateLong} from '@/helpers/time/formatDate'

const props = withDefaults(defineProps<{
	modelValue: ITask | undefined,
	disabled?: boolean
}>(), {
	disabled: false,
})

const emit = defineEmits<{
	'update:modelValue': [value: ITask | undefined],
}>()

const {t} = useI18n({useScope: 'global'})
const authStore = useAuthStore()

type EditableUnit = Exclude<RepeatUnit, ''>

interface Preset {
	key: string
	label: string
	unit: EditableUnit
}

const presets = computed<Preset[]>(() => [
	{key: 'day', label: t('task.repeat.everyDay'), unit: REPEAT_UNITS.Day},
	{key: 'workday', label: t('task.repeat.everyWorkday'), unit: REPEAT_UNITS.Weekday},
	{key: 'week', label: t('task.repeat.everyWeek'), unit: REPEAT_UNITS.Week},
	{key: 'month', label: t('task.repeat.everyMonth'), unit: REPEAT_UNITS.Month},
	{key: 'year', label: t('task.repeat.everyYear'), unit: REPEAT_UNITS.Year},
])

const task = ref<ITask>(createTaskDraft())
// The editor shows "every 1 day" until the task repeats; nothing is saved before a change.
const unit = ref<EditableUnit>(REPEAT_UNITS.Day)
const interval = ref(1)
// 0 follows the work week of the task's creator.
const weekdays = ref(0)
const fromCompletion = ref(false)

watch(
	() => props.modelValue,
	(value) => {
		if (!value) return
		task.value = {...value}
		const repeat = taskRepeat(value)
		unit.value = repeat.unit === REPEAT_UNITS.None ? REPEAT_UNITS.Day : repeat.unit
		interval.value = Math.max(repeat.interval, 1)
		weekdays.value = repeat.weekdays
		fromCompletion.value = repeat.fromCompletion
	},
	{immediate: true, deep: true},
)

const repeating = computed(() => isRepeatingTask(task.value))
const unitCount = computed(() => Number.isInteger(interval.value) && interval.value > 0 ? interval.value : 1)

const unitOptions = computed<EditableUnit[]>(() => {
	const options: EditableUnit[] = [
		REPEAT_UNITS.Hour,
		REPEAT_UNITS.Day,
		REPEAT_UNITS.Week,
		REPEAT_UNITS.Weekday,
		REPEAT_UNITS.Month,
		REPEAT_UNITS.Year,
	]
	// Shorter units only come from older clients, quick add or the API; keep them selectable when set.
	if (!options.includes(unit.value)) options.unshift(unit.value)
	return options
})

const workDays = computed(() => (authStore.settings.work_days ?? 0) & WEEKDAY_MASK_ALL || DEFAULT_WORK_DAYS)
const orderedDays = computed(() => weekdayOrder(authStore.settings.week_start ?? 0))
const selectedDays = computed(() => weekdays.value || workDays.value)

function isDaySelected(day: number) {
	return (selectedDays.value & (1 << day)) !== 0
}

function isActivePreset(preset: Preset) {
	return repeating.value
		&& unit.value === preset.unit
		&& interval.value === 1
		&& (preset.unit !== REPEAT_UNITS.Weekday || weekdays.value === 0)
}

function applyPreset(preset: Preset) {
	unit.value = preset.unit
	interval.value = 1
	weekdays.value = 0
	update()
}

function toggleDay(day: number) {
	const mask = selectedDays.value ^ (1 << day)
	// A weekday repeat needs at least one day.
	if (mask === 0) return
	weekdays.value = mask
	update()
}

function useWorkWeek(use: boolean) {
	weekdays.value = use ? 0 : workDays.value
	update()
}

function onFromCompletionChange() {
	// Ticking the box alone does not make a task repeat.
	if (repeating.value) update()
}

function update() {
	if (!Number.isInteger(interval.value) || interval.value < 1) {
		error({message: t('task.repeat.invalidAmount')})
		return
	}
	const weekdayMask = unit.value === REPEAT_UNITS.Weekday ? weekdays.value : 0
	task.value = {
		...task.value,
		repeat_unit: unit.value,
		repeat_interval: interval.value,
		repeat_weekdays: weekdayMask,
		repeat_from_completion: fromCompletion.value,
		...repeatToLegacy(unit.value, interval.value, weekdayMask, fromCompletion.value),
	}
	emit('update:modelValue', task.value)
}

const timeZone = computed(() => authStore.settings.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone)

// When the task would be due next if it were marked done now.
const nextPreview = computed(() => {
	const ref = repeatReferenceDate(task.value)
	const rule = repeatRuleFor(task.value, {timeZone: timeZone.value, workDays: workDays.value})
	if (!ref || !rule) return ''
	return formatDateLong(nextOccurrence(rule, ref, new Date()))
})
</script>

<style lang="scss" scoped>
.input {
	min-inline-size: 2rem;
	max-inline-size: 5rem;
}

.button-group {
	display: flex;
	flex-wrap: wrap;
	justify-content: center;

	:deep(.button:not(:last-child)) {
		border-start-end-radius: 0;
		border-end-end-radius: 0;
	}

	:deep(.button:not(:first-child)) {
		border-start-start-radius: 0;
		border-end-start-radius: 0;
	}

	:deep(.button.is-active) {
		background-color: var(--primary);
		border-color: var(--primary);
		color: var(--white);
	}
}

.weekday-chips {
	display: flex;
	flex-wrap: wrap;
	gap: .25rem;
}

.weekday-chip {
	min-inline-size: 2.25rem;
	padding: .25rem .5rem;
	border: 1px solid var(--grey-300);
	border-radius: 999px;
	background: transparent;
	color: var(--text);
	font-size: .8rem;
	cursor: pointer;

	&.is-selected {
		background-color: var(--primary);
		border-color: var(--primary);
		color: var(--white);
	}

	&:disabled {
		cursor: default;
		opacity: .6;
	}

	&:focus-visible {
		outline: 2px solid var(--primary);
		outline-offset: 2px;
	}
}

.repeat-next {
	color: var(--grey-500);
}
</style>
