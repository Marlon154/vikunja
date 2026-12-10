<template>
	<input
		v-bind="$attrs"
		v-model="text"
		class="duration-input"
		:class="{'is-invalid': invalid, 'is-empty': modelValue === 0}"
		type="text"
		autocomplete="off"
		:list="listId"
		:placeholder="$t('misc.notSet')"
		:title="$t('task.detail.durationHint')"
		:disabled="disabled || undefined"
		:aria-invalid="invalid || undefined"
		@input="invalid = false"
		@change="commit"
		@blur="commit"
		@keydown.enter.prevent="commit"
		@keydown.esc.stop="reset"
	>
	<datalist :id="listId">
		<option
			v-for="preset in PRESETS"
			:key="preset"
			:value="preset"
		/>
	</datalist>
</template>

<script setup lang="ts">
import {ref, useId, watch} from 'vue'

import {formatDuration, parseDuration} from '@/helpers/time/taskDuration'

const props = withDefaults(defineProps<{
	// Seconds, 0 for none.
	modelValue: number
	disabled?: boolean
}>(), {
	disabled: false,
})

const emit = defineEmits<{
	'update:modelValue': [seconds: number]
}>()

// The datalist makes this a fragment, so attributes such as aria-labelledby go to the input.
defineOptions({inheritAttrs: false})

const PRESETS = ['15m', '30m', '45m', '1h', '1h 30m', '2h', '3h', '4h', '8h']

const listId = useId()
const text = ref('')
const invalid = ref(false)
// What was last handed to the parent, which may take a moment to send it back down.
let committed = 0

watch(() => props.modelValue, value => {
	committed = value
	reset()
}, {immediate: true})

function reset() {
	text.value = formatDuration(committed)
	invalid.value = false
}

// Fires for change, blur and Enter alike, so it only emits when the value differs.
function commit() {
	const seconds = text.value.trim() === '' ? 0 : parseDuration(text.value)
	if (seconds === null) {
		invalid.value = true
		return
	}
	invalid.value = false
	text.value = formatDuration(seconds)
	if (seconds !== committed) {
		committed = seconds
		emit('update:modelValue', seconds)
	}
}
</script>

<style lang="scss" scoped>
.duration-input {
	flex: 1;
	min-inline-size: 0;
	block-size: 2rem;
	margin-block: .1rem;
	padding-inline: .5rem;
	border: 1px solid transparent;
	border-radius: $radius;
	background: transparent;
	color: var(--text);
	font: inherit;
	transition: background-color $transition, border-color $transition;

	&::placeholder {
		color: var(--grey-600);
		font-style: italic;
		opacity: 1;
	}

	&:not(:disabled) {
		&:hover {
			background: var(--grey-100);
		}

		&:focus {
			outline: none;
			border-color: var(--primary);
			background: var(--scheme-main);
		}
	}

	&.is-invalid {
		border-color: var(--danger);
	}
}
</style>
