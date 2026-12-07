<template>
	<div
		class="weekday-picker"
		role="group"
	>
		<button
			v-for="day in orderedDays"
			:key="day"
			type="button"
			class="weekday-chip"
			:class="{'is-selected': isSelected(day)}"
			:aria-pressed="isSelected(day)"
			:aria-label="weekdayName(day, 'dddd')"
			:disabled="disabled || undefined"
			@click="toggle(day)"
		>
			{{ weekdayName(day, 'dd') }}
		</button>
	</div>
</template>

<script setup lang="ts">
import {computed} from 'vue'

import {weekdayName} from '@/helpers/repeatSummary'
import {weekdayOrder} from '@/helpers/time/calendarGrid'

const props = withDefaults(defineProps<{
	// The selected days as a bitmask, bit 0 is Sunday.
	modelValue: number
	// 0 is Sunday.
	weekStart?: number
	disabled?: boolean
}>(), {
	weekStart: 0,
	disabled: false,
})

const emit = defineEmits<{
	'update:modelValue': [days: number],
}>()

const orderedDays = computed(() => weekdayOrder(props.weekStart))

function isSelected(day: number) {
	return (props.modelValue & (1 << day)) !== 0
}

function toggle(day: number) {
	const days = props.modelValue ^ (1 << day)
	// At least one day stays selected.
	if (days === 0) return
	emit('update:modelValue', days)
}
</script>

<style lang="scss" scoped>
.weekday-picker {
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
</style>
