<template>
	<Modal
		:enabled="true"
		@close="emit('answer', null)"
	>
		<template #header>
			<span>{{ $t('planner.sequence.title') }}</span>
		</template>
		<template #text>
			<p>{{ $t('planner.sequence.text', {task: parent.title, count: steps.length}, steps.length) }}</p>
			<ol
				class="sequence-steps"
				data-cy="planSequence"
			>
				<li
					v-for="{task, start, end} in steps"
					:key="task.id"
				>
					<span class="sequence-time">{{ formatDate(start, 'dd') }} {{ formatTime(start) }} – {{ formatTime(end) }}</span>
					{{ task.title }}
				</li>
			</ol>
		</template>
		<template #actions>
			<div class="sequence-actions">
				<XButton
					variant="tertiary"
					@click="emit('answer', null)"
				>
					{{ $t('misc.cancel') }}
				</XButton>
				<XButton
					variant="secondary"
					data-cy="planOnlyTask"
					@click="emit('answer', 'task')"
				>
					{{ $t('task.relation.drag.onlyTask') }}
				</XButton>
				<XButton
					data-cy="planSubtasks"
					@click="emit('answer', 'subtasks')"
				>
					{{ $t('planner.sequence.plan', {count: steps.length}, steps.length) }}
				</XButton>
			</div>
		</template>
	</Modal>
</template>

<script setup lang="ts">
import type {TaskResponse} from '@/client/queries/tasks'
import Modal from '@/components/misc/Modal.vue'
import {formatDate} from '@/helpers/time/formatDate'
import type {SequenceStep} from './helpers/plannerRelations'
import {usePlannerTimeFormatter} from './helpers/usePlannerTimeFormatter'

defineProps<{
	parent: TaskResponse
	steps: SequenceStep[]
}>()

const emit = defineEmits<{
	answer: [answer: 'subtasks' | 'task' | null]
}>()

const formatTime = usePlannerTimeFormatter()
</script>

<style lang="scss" scoped>
.sequence-steps {
	max-block-size: 40dvh;
	margin-block-start: .75rem;
	overflow-y: auto;
	list-style: none;
	text-align: start;
}

.sequence-time {
	display: inline-block;
	min-inline-size: 9rem;
	font-variant-numeric: tabular-nums;
	font-weight: 600;
}

.sequence-actions {
	display: flex;
	flex-wrap: wrap;
	justify-content: flex-end;
	gap: .5rem;
}
</style>
