<template>
	<span
		v-if="parents && !hideParent"
		class="planner-mark has-text"
		:title="$t('task.relation.subtaskOf', {task: parents})"
	>
		<Icon icon="sitemap" />
		<span class="planner-mark__text">{{ parents }}</span>
	</span>
	<!-- The row these marks are on opens the task with the same keys. -->
	<SubtaskToggle
		v-if="hasSubtasksBelow"
		:task="task"
		@keydown.enter.stop
		@keydown.space.stop
	/>
	<SubtaskCount
		v-else
		:task="task"
		class="planner-mark"
	/>
	<span
		v-if="waiting"
		class="planner-mark has-text"
		:title="$t('task.relation.waitingFor', {task: waiting})"
		data-cy="plannerWaiting"
	>
		<Icon icon="hourglass-end" />
		<span class="planner-mark__text">{{ $t('task.relation.waitingFor', {task: waiting}) }}</span>
	</span>
</template>

<script setup lang="ts">
import {computed, inject} from 'vue'

import type {TaskResponse} from '@/client/queries/tasks'
import SubtaskCount from '@/components/tasks/partials/SubtaskCount.vue'
import SubtaskToggle from '@/components/tasks/partials/SubtaskToggle.vue'
import {parentTasks} from '@/helpers/taskRelations'
import {PLANNER_RELATIONS} from './helpers/types'

const props = defineProps<{
	task: TaskResponse
	/** The task is already shown below its parent. */
	hideParent?: boolean
	/** Its subtasks are listed below the task, which can be collapsed. */
	hasSubtasksBelow?: boolean
}>()

const relations = inject(PLANNER_RELATIONS, null)
const parents = computed(() => parentTasks(props.task).map(({title}) => title).join(', '))
const waiting = computed(() => relations?.waitingFor(props.task).join(', ') ?? '')
</script>

<style lang="scss" scoped>
.planner-mark {
	display: inline-flex;
	align-items: center;
	gap: .25rem;
	min-inline-size: 0;
	max-inline-size: 100%;
	font-size: .75rem;
	opacity: .85;
}

.planner-mark__text {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}
</style>

<style lang="scss">
// The tasks linked to the one under the pointer, on every surface of the planner.
.is-linked-task {
	outline: 2px solid var(--primary);
	outline-offset: 1px;
}
</style>
