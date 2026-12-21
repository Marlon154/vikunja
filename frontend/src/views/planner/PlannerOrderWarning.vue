<template>
	<button
		v-if="conflict"
		type="button"
		class="planner-order-warning"
		data-cy="plannerOrderWarning"
		:aria-label="label"
		:title="label"
		@pointerdown.stop
		@dblclick.stop
		@keydown.enter.stop
		@keydown.space.stop
		@click.stop="relations?.moveBehind(task)"
	>
		<Icon icon="exclamation-circle" />
	</button>
</template>

<script setup lang="ts">
import {computed, inject} from 'vue'
import {useI18n} from 'vue-i18n'

import type {TaskResponse} from '@/client/queries/tasks'
import {PLANNER_RELATIONS} from './helpers/types'

const props = defineProps<{
	task: TaskResponse
}>()

const {t} = useI18n({useScope: 'global'})
const relations = inject(PLANNER_RELATIONS, null)

const conflict = computed(() => relations?.conflictOf(props.task) ?? null)
const label = computed(() => t('planner.order.warning', {task: conflict.value?.title ?? ''}))
</script>

<style lang="scss" scoped>
// Sits beside the done check, on a ground of its own: the item can have any colour.
.planner-order-warning {
	position: absolute;
	inset-block-start: 2px;
	inset-inline-end: 1.5rem;
	z-index: 1;
	display: flex;
	align-items: center;
	justify-content: center;
	inline-size: 1.05rem;
	block-size: 1.05rem;
	padding: 0;
	border: 0;
	border-radius: 50%;
	background: var(--white);
	color: var(--danger);
	font-size: 1.05rem;
	cursor: pointer;

	&:hover {
		box-shadow: 0 0 0 2px var(--danger);
	}

	&:focus-visible {
		outline: 2px solid var(--danger);
		outline-offset: 1px;
	}

	@media (pointer: coarse) {
		&::before {
			content: '';
			position: absolute;
			inset: -.45rem;
		}
	}
}
</style>
