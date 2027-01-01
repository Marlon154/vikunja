<template>
	<BaseButton
		v-tooltip="$t(running ? 'timeTracking.stop' : 'timeTracking.form.startTimer')"
		v-cy="'taskTimer'"
		class="task-timer"
		:class="{'is-running': running}"
		:aria-label="$t(running ? 'timeTracking.stopForTask' : 'timeTracking.startForTask', {task: task.title})"
		@click.stop="running ? stop() : start({taskId: task.id})"
	>
		<Icon :icon="running ? 'stop' : 'play'" />
		<!-- Mounted only while the timer runs, otherwise every task would tick. -->
		<ElapsedTime
			v-if="running"
			:since="runningSince"
		/>
	</BaseButton>
</template>

<script setup lang="ts">
import {computed} from 'vue'

import BaseButton from '@/components/base/BaseButton.vue'
import ElapsedTime from '@/components/time-tracking/ElapsedTime.vue'

import {useTimerActions} from '@/composables/useQuickTimers'
import type {Task} from '@/client/generated'

const props = defineProps<{
	task: Task & {id: number}
	/** Start of the timer which runs on this task, whatever its comment. */
	runningSince?: string | null
}>()

const {start, stop} = useTimerActions()
const running = computed(() => Boolean(props.runningSince))
</script>

<style lang="scss" scoped>
.task-timer {
	position: relative;
	flex: none;
	display: inline-flex;
	align-items: center;
	gap: .375rem;
	block-size: 1.75rem;
	margin-block: -.25rem;
	margin-inline-end: -.35rem;
	padding: 0 .5rem;
	border-radius: $radius;
	color: inherit;
	font-size: .8rem;
	font-weight: 700;
	font-variant-numeric: tabular-nums;

	&:hover {
		color: var(--primary);
	}

	&.is-running {
		margin-inline-end: 0;
		background: var(--switch-view-active-background);
		color: var(--primary-invert);
	}

	@media (pointer: coarse) {
		&::before {
			content: '';
			position: absolute;
			inset-block: -.5rem;
			inset-inline: calc(50% - max(50%, 1.375rem));
		}
	}
}
</style>
