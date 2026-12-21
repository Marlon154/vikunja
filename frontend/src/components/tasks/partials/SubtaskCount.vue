<template>
	<span
		v-if="total > 0"
		v-tooltip="label"
		class="subtask-count"
		:class="{'is-all-done': done === total}"
	>
		<Icon icon="sitemap" />
		<span class="is-sr-only">{{ label }}</span>
		<span aria-hidden="true">{{ done }}/{{ total }}</span>
	</span>
</template>

<script setup lang="ts">
import {computed} from 'vue'
import {useI18n} from 'vue-i18n'

import type {Task} from '@/client/generated'
import {subtasksOf} from '@/helpers/taskRelations'

const props = defineProps<{
	task: Task
}>()

const {t} = useI18n({useScope: 'global'})

const total = computed(() => subtasksOf(props.task).length)
const done = computed(() => subtasksOf(props.task).filter(task => task.done).length)
const label = computed(() => t('task.relation.subtasksDone', {
	done: done.value,
	total: total.value,
}))
</script>

<style lang="scss" scoped>
.subtask-count {
	display: inline-flex;
	align-items: center;
	gap: .25rem;
	white-space: nowrap;
	font-variant-numeric: tabular-nums;
}
</style>
