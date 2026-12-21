<template>
	<div
		class="field-group"
		data-cy="taskDragSettings"
	>
		<FormCheckbox
			:model-value="settings.relate"
			:label="$t('user.settings.taskDrag.relate')"
			data-cy="taskDragRelate"
			@update:modelValue="relate => update({relate})"
		/>
		<p class="help">
			{{ $t('user.settings.taskDrag.relateHelp') }}
		</p>
		<template v-if="settings.relate">
			<FormField
				v-for="key in NUMBER_KEYS"
				:key="key"
				:model-value="settings[key]"
				:label="$t(`user.settings.taskDrag.${key}`)"
				:error="errors[key]"
				layout="two-col"
				type="number"
				:min="TASK_DRAG_LIMITS[key].min"
				:max="TASK_DRAG_LIMITS[key].max"
				:step="TASK_DRAG_LIMITS[key].step"
				:data-cy="`taskDrag_${key}`"
				@update:modelValue="value => update({[key]: value === '' ? '' : Number(value)})"
			/>
			<FormField
				:label="$t('user.settings.taskDrag.withSubtasks')"
				layout="two-col"
			>
				<FormSelect
					:model-value="settings.with_subtasks"
					:options="subtreeOptions"
					data-cy="taskDragWithSubtasks"
					@update:modelValue="value => update({with_subtasks: value as SubtreeChoice})"
				/>
			</FormField>
			<XButton
				variant="secondary"
				:shadow="false"
				class="reset"
				@click="emit('update:modelValue', defaultTaskDragSettings())"
			>
				{{ $t('user.settings.taskDrag.reset') }}
			</XButton>
		</template>
	</div>
</template>

<script setup lang="ts">
import {computed} from 'vue'
import {useI18n} from 'vue-i18n'

import FormCheckbox from '@/components/input/FormCheckbox.vue'
import FormField from '@/components/input/FormField.vue'
import FormSelect from '@/components/input/FormSelect.vue'
import {
	defaultTaskDragSettings,
	SUBTREE_CHOICES,
	TASK_DRAG_LIMITS,
	taskDragErrors,
	type SubtreeChoice,
	type TaskDragNumberKey,
	type TaskDragSettings,
} from '@/helpers/taskDragSettings'

const props = defineProps<{
	modelValue: TaskDragSettings | undefined
}>()

const emit = defineEmits<{
	'update:modelValue': [settings: TaskDragSettings]
}>()

const NUMBER_KEYS = Object.keys(TASK_DRAG_LIMITS) as TaskDragNumberKey[]

const {t} = useI18n({useScope: 'global'})

const settings = computed<TaskDragSettings>(() => ({
	...defaultTaskDragSettings(),
	...props.modelValue,
}))

const errors = computed(() => Object.fromEntries(
	taskDragErrors(settings.value).map(({key, problem}) => [
		key,
		problem === 'order'
			? t('user.settings.taskDrag.invalidOrder')
			: t('user.settings.taskDrag.invalidNumber', {...TASK_DRAG_LIMITS[key]}),
	]),
))

const subtreeOptions = computed(() => SUBTREE_CHOICES.map(choice => ({
	value: choice,
	label: t(`user.settings.taskDrag.withSubtasksOptions.${choice}`),
})))

// An emptied field stays empty while typing; the form does not save until it is valid.
function update(changes: Record<string, unknown>) {
	emit('update:modelValue', {
		...settings.value,
		...changes,
	} as TaskDragSettings)
}
</script>

<style lang="scss" scoped>
.field-group {
	display: grid;
	grid-template-columns: 1fr;
}

.reset {
	justify-self: start;
	margin-block-start: .5rem;
}
</style>
