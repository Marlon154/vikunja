<template>
	<XButton
		v-tooltip="running && title ? $t('timeTracking.stop') : ''"
		v-cy="'quickTimer'"
		variant="secondary"
		class="quick-timer"
		:class="{'is-running': running}"
		:icon="running ? 'stop' : 'play'"
		:shadow="false"
		:wrap="false"
		:aria-pressed="title ? running : undefined"
		@click="toggle(target)"
	>
		{{ label }}
		<span
			v-if="projectTitle"
			class="quick-timer__project"
		>{{ projectTitle }}</span>
	</XButton>
</template>

<script setup lang="ts">
import {computed} from 'vue'
import {useI18n} from 'vue-i18n'

import {useTimerActions} from '@/composables/useQuickTimers'

const props = withDefaults(defineProps<{
	// Empty for a timer without a comment.
	title?: string
	projectId?: number
	projectTitle?: string
}>(), {
	title: '',
	projectId: 0,
	projectTitle: '',
})

const {t} = useI18n({useScope: 'global'})
const {isRunning, toggle} = useTimerActions()

const target = computed(() => ({
	projectId: props.projectId,
	comment: props.title,
}))
const running = computed(() => isRunning(target.value))
const label = computed(() => props.title || t(running.value ? 'timeTracking.stop' : 'timeTracking.form.startTimer'))
</script>

<style lang="scss" scoped>
.quick-timer {
	max-inline-size: 100%;
	text-transform: none;
	border: 1px solid var(--grey-200);

	&.is-running {
		border-color: var(--primary);
		color: var(--primary);
	}
}

.quick-timer__project {
	margin-inline-start: .25rem;
	color: var(--grey-500);
	font-weight: normal;
}
</style>
