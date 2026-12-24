<template>
	<div
		v-if="prefixes"
		class="quick-add-hints"
	>
		<span>{{ $t('task.quickAddMagic.hints.intro') }}</span>
		<BaseButton
			v-for="hint in hints"
			:key="hint.kind"
			class="quick-add-hint"
			@mousedown.prevent
			@click="emit('insert', hint.prefix)"
		>
			<kbd>{{ hint.prefix }}</kbd>
			{{ hint.label }}
		</BaseButton>
		<span>{{ $t('task.quickAddMagic.hints.dates') }}</span>
	</div>
</template>

<script setup lang="ts">
import {computed} from 'vue'
import {useI18n} from 'vue-i18n'

import BaseButton from '@/components/base/BaseButton.vue'
import {usePlaces} from '@/composables/usePlaces'
import {useQuickAddPrefixes} from '@/composables/useQuickAddPrefixes'
import {RELATION_LABELS} from '@/composables/useQuickAddSuggestions'
import {PLACE_PREFIX, PREFIX_KINDS} from '@/modules/quickAddMagic'

const emit = defineEmits<{
	insert: [prefix: string],
}>()

const {t} = useI18n({useScope: 'global'})
const prefixes = useQuickAddPrefixes()
const {places} = usePlaces()

const LABELS = {
	label: 'task.attributes.labels',
	project: 'task.attributes.project',
	assignee: 'task.attributes.assignees',
	priority: 'task.attributes.priority',
} as const

const RELATION_HINTS = ['under', 'after'] as const

const hints = computed(() => {
	const current = prefixes.value
	return current
		? [
			...PREFIX_KINDS.map(kind => ({kind, prefix: current[kind], label: t(LABELS[kind])})),
			...RELATION_HINTS.map(keyword => ({
				kind: keyword,
				prefix: `${keyword}:`,
				label: t(RELATION_LABELS[keyword]),
			})),
			// Without a saved place there is nothing to pick.
			...(places.value.length > 0
				? [{
					kind: 'place',
					prefix: PLACE_PREFIX,
					label: t('place.title'),
				}]
				: []),
		]
		: []
})
</script>

<style lang="scss" scoped>
.quick-add-hints {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: .375rem .5rem;
	padding-block-start: .5rem;
	color: var(--grey-600);
	font-size: .8125rem;
}

.quick-add-hint {
	display: inline-flex;
	align-items: center;
	gap: .375rem;
	min-block-size: 2rem;
	padding: 0 .625rem;
	border: 1px solid var(--grey-200);
	border-radius: 999px;
	background: var(--white);
	color: var(--grey-800);

	&:hover,
	&:focus-visible {
		border-color: var(--primary);
	}

	kbd {
		padding: 0 .3rem;
		border: 1px solid var(--grey-300);
		border-block-end-width: 2px;
		border-radius: 4px;
		background: var(--grey-50);
		color: var(--grey-800);
		font-family: inherit;
		font-size: .75rem;
	}
}
</style>
