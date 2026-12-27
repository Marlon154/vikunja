<template>
	<BaseButton
		class="subtask-toggle"
		:aria-expanded="!isCollapsed(task.id)"
		@click.stop="toggle(task.id)"
	>
		<Icon
			icon="chevron-down"
			class="subtask-toggle__chevron"
		/>
		<SubtaskCount :task="task" />
	</BaseButton>
</template>

<script setup lang="ts">
import BaseButton from '@/components/base/BaseButton.vue'
import SubtaskCount from '@/components/tasks/partials/SubtaskCount.vue'
import {useCollapsedSubtasks} from '@/composables/useCollapsedSubtasks'
import type {Task} from '@/client/generated'

defineProps<{
	task: Task & {id: number}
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
