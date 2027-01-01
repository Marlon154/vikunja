<template>
	<span>{{ elapsed }}</span>
</template>

<script setup lang="ts">
import {useElapsed} from '@/composables/useTimeTracking'

const props = defineProps<{
	since: string | null | undefined
}>()

const elapsed = useElapsed(() => props.since)
</script>
