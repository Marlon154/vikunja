<template>
	<BaseButton
		class="subtask-toggle"
		:class="{'has-bar': withBar}"
		:aria-expanded="!isCollapsed(task.id)"
		@click.stop="toggle(task.id)"
	>
		<Icon
			icon="chevron-down"
			class="subtask-toggle__chevron"
		/>
		<SubtaskCount
			:task="task"
			:with-bar="withBar"
			class="subtask-toggle__count"
		/>
	</BaseButton>
</template>

<script setup lang="ts">
import BaseButton from '@/components/base/BaseButton.vue'
import SubtaskCount from '@/components/tasks/partials/SubtaskCount.vue'
import {useCollapsedSubtasks} from '@/composables/useCollapsedSubtasks'
import type {Task} from '@/client/generated'

defineProps<{
	task: Task & {id: number}
	withBar?: boolean
}>()

const {isCollapsed, toggle} = useCollapsedSubtasks()
</script>

<style lang="scss" scoped>
.subtask-toggle {
	display: inline-flex;
	align-items: center;
	gap: .35rem;
	padding: .25rem .4rem;
	border-radius: $radius;
	background: var(--grey-100);
	color: inherit;
	font-size: .75rem;

	// Above the drag handle, which covers the whole card on touch devices.
	position: relative;
	z-index: 2;

	&:hover {
		background: var(--grey-200);
	}

	&.has-bar {
		inline-size: 100%;
		padding: 0;
		background: transparent;
		font-size: inherit;

		@media (pointer: coarse) {
			min-block-size: 2.75rem;
			margin-block: -.5rem;
		}

		.subtask-toggle__count {
			flex: 1;
		}
	}
}

.subtask-toggle__chevron {
	transition: transform $transition;

	[aria-expanded="false"] > & {
		transform: rotate(-90deg);
	}

	[dir="rtl"] [aria-expanded="false"] > & {
		transform: rotate(90deg);
	}
}
</style>
