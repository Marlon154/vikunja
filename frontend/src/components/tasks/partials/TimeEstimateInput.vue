<template>
	<div class="time-estimate">
		<input
			v-model.number="amount"
			class="input"
			type="number"
			min="0"
			step="any"
			:placeholder="$t('misc.notSet')"
			:aria-label="$t('task.attributes.timeEstimate')"
			:disabled="disabled"
			@change="save"
		>
		<FormSelect
			v-model="unit"
			:disabled="disabled"
			flat
			:aria-label="$t('task.attributes.timeEstimateUnit')"
			@update:modelValue="save"
		>
			<option value="minutes">
				{{ $t('time.units.minutes', Number(amount)) }}
			</option>
			<option value="hours">
				{{ $t('time.units.hours', Number(amount)) }}
			</option>
		</FormSelect>
	</div>
</template>

<script setup lang="ts">
import {ref, watch} from 'vue'

import FormSelect from '@/components/input/FormSelect.vue'
import {SECONDS_A_HOUR, SECONDS_A_MINUTE} from '@/constants/date'
import {periodToSeconds} from '@/helpers/time/period'

withDefaults(defineProps<{
	disabled?: boolean
}>(), {
	disabled: false,
})

// In seconds, 0 means no estimate.
const estimate = defineModel<number>({required: true})

const amount = ref<number | ''>('')
// No days: whether one means 24 hours or a working day is ambiguous for an estimate.
const unit = ref<'minutes' | 'hours'>('minutes')

function showEstimate(seconds: number) {
	if (seconds <= 0) {
		amount.value = ''
		return
	}
	unit.value = seconds % SECONDS_A_HOUR === 0 ? 'hours' : 'minutes'
	amount.value = seconds / (unit.value === 'hours' ? SECONDS_A_HOUR : SECONDS_A_MINUTE)
}

watch(estimate, showEstimate, {immediate: true})

function save() {
	const seconds = Math.round(periodToSeconds(Number(amount.value), unit.value))
	if (seconds < 0) {
		showEstimate(estimate.value)
		return
	}
	if (seconds !== estimate.value) {
		estimate.value = seconds
	}
}
</script>

<style lang="scss" scoped>
.time-estimate {
	display: flex;
	align-items: center;
	gap: .25rem;

	// Matches the flat FormSelect next to it.
	.input {
		inline-size: 5rem;
		block-size: 2rem;
		margin-block: .1rem;
		padding-block: 0;
		padding-inline: .5rem;

		&:not(:hover, :focus) {
			background: transparent;
			border-color: transparent;
			box-shadow: none;
		}

		&:disabled {
			color: var(--text);
			cursor: default;
		}
	}
}
</style>
