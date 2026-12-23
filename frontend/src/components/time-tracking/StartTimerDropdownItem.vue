<template>
	<DropdownItem
		v-if="isAvailable"
		v-cy="'startProjectTimer'"
		:icon="running ? 'stop' : 'play'"
		@click="toggle({projectId})"
	>
		{{ $t(running ? 'timeTracking.stop' : 'timeTracking.form.startTimer') }}
	</DropdownItem>
</template>

<script setup lang="ts">
import {computed} from 'vue'

import DropdownItem from '@/components/misc/DropdownItem.vue'

import {useTimerActions} from '@/composables/useQuickTimers'
import {useTimeTracking} from '@/composables/useTimeTracking'

const props = defineProps<{
	projectId: number
}>()

const {isAvailable} = useTimeTracking()
const {isRunning, toggle} = useTimerActions()
const running = computed(() => isRunning({projectId: props.projectId}))
</script>
