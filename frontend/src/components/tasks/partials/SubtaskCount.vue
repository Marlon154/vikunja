<template>
	<span
		v-if="total > 0"
		v-tooltip="label"
		class="subtask-count"
		:class="{'is-all-done': done === total, 'has-bar': withBar}"
	>
		<ProgressBar
			v-if="withBar"
			class="subtask-count__bar"
			:value="done / total * 100"
			is-primary
			aria-hidden="true"
		/>
		<Icon
			v-else
			icon="sitemap"
		/>
		<span class="is-sr-only">{{ label }}</span>
		<span aria-hidden="true">{{
			withBar ? $t('task.relation.subtasksDoneShort', {done, total}) : `${done}/${total}`
		}}</span>
	</span>
</template>

<script setup lang="ts">
import {computed} from 'vue'
import {useI18n} from 'vue-i18n'

import ProgressBar from '@/components/misc/ProgressBar.vue'
import type {Task} from '@/client/generated'
import {subtasksOf} from '@/helpers/taskRelations'

const props = defineProps<{
	task: Task
	withBar?: boolean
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

	&.has-bar {
		display: flex;
		gap: .5rem;
	}

	.subtask-count__bar {
		flex: 1;
		order: 0;
		inline-size: auto;
		min-inline-size: 0;
		margin: 0;
		block-size: 4px;
	}
}
</style>
