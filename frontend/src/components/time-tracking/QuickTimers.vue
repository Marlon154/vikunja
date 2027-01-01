<template>
	<div
		v-if="isAvailable"
		v-cy="'quickTimers'"
		class="quick-timers d-print-none"
		role="group"
		:aria-label="$t('timeTracking.quickTimers.title')"
	>
		<QuickTimerButton />
		<QuickTimerButton
			v-for="timer in timers"
			:key="`${timer.project_id}-${timer.title}`"
			:title="timer.title"
			:project-id="timer.project_id"
			:project-title="timer.projectTitle"
		/>
		<BaseButton
			v-tooltip="$t('timeTracking.quickTimers.edit')"
			v-cy="'editQuickTimers'"
			class="quick-timers__edit"
			:aria-label="$t('timeTracking.quickTimers.edit')"
			@click="editorOpen = true"
		>
			<Icon icon="pen" />
		</BaseButton>
		<QuickTimersEditor
			v-if="editorOpen"
			@close="editorOpen = false"
		/>
	</div>
</template>

<script setup lang="ts">
import {computed, ref} from 'vue'

import BaseButton from '@/components/base/BaseButton.vue'
import QuickTimerButton from '@/components/time-tracking/QuickTimerButton.vue'
import QuickTimersEditor from '@/components/time-tracking/QuickTimersEditor.vue'

import {useProjects} from '@/composables/useProjects'
import {useQuickTimers} from '@/composables/useQuickTimers'
import {useTimeTracking} from '@/composables/useTimeTracking'
import {getProjectTitle} from '@/helpers/getProjectTitle'

const {isAvailable} = useTimeTracking()
const {quickTimers} = useQuickTimers()
const projectList = useProjects()

const editorOpen = ref(false)

// A timer whose project is gone can't be started anymore.
const timers = computed(() => quickTimers.value.flatMap(timer => {
	const project = projectList.projects[timer.project_id]
	if (timer.project_id > 0 && !project) return []
	return [{
		...timer,
		projectTitle: project ? getProjectTitle(project) : '',
	}]
}))
</script>

<style lang="scss" scoped>
.quick-timers {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: .5rem;
}

.quick-timers__edit {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	block-size: $button-height;
	inline-size: $button-height;
	border-radius: $radius;
	color: var(--grey-400);
	transition: color $transition;

	&:hover {
		color: var(--primary);
	}
}

@media (pointer: coarse) {
	.quick-timers :deep(.quick-timer) {
		min-block-size: 2.75rem;
	}

	.quick-timers__edit {
		block-size: 2.75rem;
		inline-size: 2.75rem;
	}
}
</style>
