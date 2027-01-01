<template>
	<!-- Not a BaseButton: it declares the click event but does not emit it for links, so clicks could not be stopped. -->
	<a
		v-if="link !== null"
		v-tooltip="link.href"
		class="task-external-link d-print-none"
		:href="link.href"
		target="_blank"
		rel="noreferrer noopener nofollow"
		draggable="false"
		:aria-label="$t('task.detail.openLink', {host: link.host})"
		@click.stop
	>
		<span class="chip">
			<Icon icon="arrow-up-right-from-square" />
			<span class="host"><bdi>{{ link.host }}</bdi></span>
		</span>
	</a>
</template>

<script setup lang="ts">
import {computed} from 'vue'

import type {Task as ITask} from '@/client/generated'
import {getTaskExternalLink} from '@/helpers/taskExternalLink'

const props = defineProps<{
	task: ITask
}>()

const link = computed(() => getTaskExternalLink(props.task))
</script>

<style scoped lang="scss">
.task-external-link {
	position: relative;
	display: inline-block;
	max-inline-size: 100%;
	vertical-align: middle;
	border-radius: $radius;

	// The chip itself is only 24px high.
	@media (pointer: coarse) {
		&::before {
			content: '';
			position: absolute;
			inset-block-start: 50%;
			inset-inline-start: 50%;
			min-block-size: 44px;
			min-inline-size: 44px;
			block-size: 100%;
			inline-size: 100%;
			transform: translate(-50%, -50%);
		}
	}
}

// Styled on the inner element because the task row sets the color of all links in it.
.chip {
	display: flex;
	align-items: center;
	gap: .375rem;
	min-block-size: 1.5rem;
	padding: 0 .4rem;
	border: 1px solid var(--grey-200);
	border-radius: $radius;
	background: var(--grey-100);
	color: var(--text-muted);
	font-family: $family-sans-serif;
	font-size: .75rem;
	font-weight: 400;
	letter-spacing: normal;
	line-height: 1.375rem;
	transition: color $transition, border-color $transition;

	.task-external-link:hover &,
	.task-external-link:focus-visible & {
		color: var(--primary);
		border-color: var(--primary);
	}

	:deep(svg) {
		flex: none;
		block-size: .65rem;
	}
}

.host {
	// Cuts a long host at its start: the end tells whose site it is.
	direction: rtl;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}
</style>
