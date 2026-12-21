<template>
	<Teleport to="body">
		<div
			v-if="target?.canRelate"
			class="relation-drop"
			:class="[`is-${target.stage}`, {'is-upwards': opensUpwards, 'is-narrow': isNarrow}]"
			:style="overlayStyle"
			data-cy="relationDrop"
		>
			<div
				:key="target.taskId"
				class="relation-drop__fill"
			/>
			<span
				v-if="target.stage !== 'waiting'"
				class="relation-drop__label"
				:class="{'is-active': target.kind === RELATION_KIND.SUBTASK}"
			>
				{{ $t('task.relation.drag.makeSubtask') }}
			</span>
			<div
				v-if="target.stage === 'choosing'"
				class="relation-drop__zones"
				data-relation-zone=""
			>
				<div
					v-for="{kind, label} in ZONES"
					:key="kind"
					class="relation-drop__zone"
					:class="{'is-active': target.kind === kind}"
					:data-relation-zone="kind"
				>
					{{ $t(label) }}
				</div>
			</div>
		</div>
	</Teleport>

	<Modal
		:enabled="question !== null"
		@close="question?.answer(null)"
	>
		<template #header>
			<span>{{ $t('task.relation.drag.subtreeTitle') }}</span>
		</template>
		<template #text>
			<p v-if="question">
				{{ $t('task.relation.drag.subtreeText', {
					task: question.task.title,
					other: question.target.title,
					count: question.count,
				}, question.count) }}
			</p>
			<p v-if="question">
				{{ $t('task.relation.drag.subtreeHelp') }}
			</p>
		</template>
		<template #actions>
			<div class="relation-subtree-actions">
				<XButton
					variant="tertiary"
					@click="question?.answer(null)"
				>
					{{ $t('misc.cancel') }}
				</XButton>
				<XButton
					variant="secondary"
					data-cy="moveOnlyTask"
					@click="question?.answer('single')"
				>
					{{ $t('task.relation.drag.onlyTask') }}
				</XButton>
				<XButton
					data-cy="moveWithSubtasks"
					@click="question?.answer('all')"
				>
					{{ $t('task.relation.drag.withSubtasks', {count: question?.count ?? 0}, question?.count ?? 0) }}
				</XButton>
			</div>
		</template>
	</Modal>
</template>

<script setup lang="ts">
import {computed} from 'vue'

import Modal from '@/components/misc/Modal.vue'
import {RELATION_KIND} from '@/types/IRelationKind'
import type {HoldTarget} from '@/composables/useTaskRelationHold'
import type {SubtreeQuestion} from '@/composables/useTaskRelationDrop'

const props = defineProps<{
	target: Readonly<HoldTarget> | null
	/** How long the fill takes. */
	subtaskMs: number
	question: SubtreeQuestion | null
}>()

const ZONES = [
	{
		kind: RELATION_KIND.FOLLOWS,
		label: 'task.relation.drag.doAfter',
	},
	{
		kind: RELATION_KIND.BLOCKED,
		label: 'task.relation.drag.blockedBy',
	},
	{
		kind: RELATION_KIND.RELATED,
		label: 'task.relation.drag.related',
	},
] as const

const NARROW_PX = 340
const ZONE_HEIGHT_PX = 52

const isNarrow = computed(() => (props.target?.rect.width ?? 0) < NARROW_PX)
const zonesHeight = computed(() => isNarrow.value ? ZONE_HEIGHT_PX * ZONES.length : ZONE_HEIGHT_PX)
const opensUpwards = computed(() => {
	const rect = props.target?.rect
	return rect !== undefined
		&& rect.top + rect.height + zonesHeight.value > window.innerHeight
		&& rect.top > zonesHeight.value
})

const overlayStyle = computed(() => {
	const rect = props.target?.rect
	return rect && {
		insetBlockStart: `${rect.top}px`,
		// Physical, like the rect it comes from.
		left: `${rect.left}px`,
		inlineSize: `${rect.width}px`,
		blockSize: `${rect.height}px`,
		'--hold-time': `${props.subtaskMs}ms`,
	}
})
</script>

<style lang="scss" scoped>
.relation-drop {
	position: fixed;
	z-index: 4500;
	pointer-events: none;
	border-radius: $radius;

	&:not(.is-waiting) {
		box-shadow: 0 0 0 2px var(--primary);
	}
}

.relation-drop__fill {
	position: absolute;
	inset: 0;
	border-radius: $radius;
	background: hsla(var(--primary-hsl), .22);
	transform-origin: left;
	// Starts late, so a drag passing over tasks does not flicker.
	animation: relation-hold calc(var(--hold-time) * .75) linear calc(var(--hold-time) * .25) both;

	[dir="rtl"] & {
		transform-origin: right;
	}
}

@keyframes relation-hold {
	from {
		transform: scaleX(0);
	}

	to {
		transform: scaleX(1);
	}
}

.relation-drop__label {
	position: absolute;
	inset-block-end: 0;
	inset-inline-end: 0;
	padding: .15rem .6rem;
	border-start-start-radius: $radius;
	border-end-end-radius: $radius;
	background: var(--grey-200);
	color: var(--text);
	font-size: .85rem;
	font-weight: 600;

	&.is-active {
		background: var(--primary);
		color: var(--white);
	}
}

.relation-drop__zones {
	position: absolute;
	inset-inline: -2px;
	inset-block-start: 100%;
	display: grid;
	grid-template-columns: repeat(3, 1fr);
	gap: 4px;
	padding: 4px;
	pointer-events: auto;
	background: var(--white);
	border: 2px solid var(--primary);
	border-radius: 0 0 $radius $radius;
	box-shadow: var(--shadow-md);

	.is-upwards & {
		inset-block: auto 100%;
		border-radius: $radius $radius 0 0;
	}

	.is-narrow & {
		grid-template-columns: 1fr;
	}
}

.relation-drop__zone {
	display: grid;
	place-items: center;
	min-block-size: 44px;
	padding: .25rem;
	border-radius: $radius;
	background: var(--grey-100);
	color: var(--text);
	font-size: .9rem;
	font-weight: 600;
	text-align: center;

	&.is-active {
		background: var(--primary);
		color: var(--white);
	}
}

.relation-subtree-actions {
	display: flex;
	flex-wrap: wrap;
	justify-content: flex-end;
	gap: .5rem;
}

@media (prefers-reduced-motion: reduce) {
	.relation-drop__fill {
		animation: none;
	}

	.is-waiting .relation-drop__fill {
		opacity: .5;
	}
}
</style>
