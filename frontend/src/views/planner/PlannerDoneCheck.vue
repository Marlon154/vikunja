<template>
	<button
		type="button"
		class="planner-done-check"
		:class="{'is-checked': task.done}"
		:aria-label="label"
		:title="label"
		@pointerdown.stop
		@dblclick.stop
		@keydown.enter.stop
		@keydown.space.stop
		@click.stop="quickDone?.toggle(task)"
	>
		<svg
			viewBox="0 0 18 18"
			aria-hidden="true"
		>
			<path d="M1,9 L1,3.5 C1,2 2,1 3.5,1 L14.5,1 C16,1 17,2 17,3.5 L17,14.5 C17,16 16,17 14.5,17 L3.5,17 C2,17 1,16 1,14.5 L1,9 Z" />
			<polyline points="4.5 9.5 7.5 12.5 13.5 5.5" />
		</svg>
	</button>
</template>

<script setup lang="ts">
import {computed, inject} from 'vue'
import {useI18n} from 'vue-i18n'

import type {TaskResponse} from '@/client/queries/tasks'
import {PLANNER_QUICK_DONE} from './helpers/types'

const props = defineProps<{
	task: TaskResponse
}>()

const {t} = useI18n({useScope: 'global'})
const quickDone = inject(PLANNER_QUICK_DONE, null)

const label = computed(() => props.task.done
	? t('task.detail.undone')
	: t('task.detail.markAsDone', {task: props.task.title}))
</script>

<style lang="scss" scoped>
// The pointerdown/dblclick/keydown stops above keep a click on the check from
// also starting a drag, creating a task or opening the task it sits on.
.planner-done-check {
	position: absolute;
	inset-block-start: 1px;
	inset-inline-end: 2px;
	display: flex;
	align-items: center;
	justify-content: center;
	inline-size: 1.25rem;
	block-size: 1.25rem;
	padding: 0;
	border: 0;
	border-radius: 4px;
	background: transparent;
	color: inherit;
	cursor: pointer;
	opacity: 0;
	transition: opacity .12s ease, background-color .12s ease;

	// Shown while its item is hovered or focused, and always once done or on
	// touch screens, which have no hover to reveal it.
	:hover > &,
	:focus-within > &,
	&.is-checked {
		opacity: 1;
	}

	@media (hover: none) {
		opacity: 1;
	}

	&:hover {
		background-color: hsla(0, 0%, 100%, .3);
	}

	&:focus-visible {
		opacity: 1;
		outline: 2px solid currentColor;
		outline-offset: 0;
	}

	// A larger invisible hit area for fingers; the item clips it at its edges.
	@media (pointer: coarse) {
		&::before {
			content: '';
			position: absolute;
			inset: -.45rem;
		}
	}

	svg {
		inline-size: 1rem;
		block-size: 1rem;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.7;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	polyline {
		stroke-dasharray: 14;
		stroke-dashoffset: 14;
		transition: stroke-dashoffset .2s ease;
	}

	&:hover polyline {
		stroke-dashoffset: 0;
		opacity: .55;
	}

	&.is-checked polyline {
		stroke-dashoffset: 0;
		opacity: 1;
	}

	&.is-checked path {
		fill: currentColor;
		fill-opacity: .22;
	}
}
</style>
