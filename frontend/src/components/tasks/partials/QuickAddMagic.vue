<template>
	<template v-if="prefixes">
		<span
			v-if="isQuickAddMode"
			v-tooltip="$t('task.quickAddMagic.quickEntryHint')"
			class="icon is-small show-helper-text"
		>
			<Icon :icon="['far', 'circle-question']" />
		</span>
		<Popup
			v-else
			placement="bottom-end"
			:anchor="triggerEl"
			sheet-on-mobile
			:sheet-title="$t('task.quickAddMagic.title')"
			@update:open="onOpenChange"
		>
			<template #trigger="{toggle}">
				<BaseButton
					ref="trigger"
					v-tooltip="$t('task.quickAddMagic.hint')"
					class="icon is-small show-helper-text quick-add-magic-trigger-btn"
					:aria-label="$t('task.quickAddMagic.hint')"
					:class="{'is-highlighted': highlightHintIcon}"
					@mousedown.prevent
					@click.prevent.stop="toggle()"
				>
					<Icon :icon="['far', 'circle-question']" />
				</BaseButton>
			</template>
			<template #content>
				<div class="quick-add-cheat-sheet">
					<p class="quick-add-cheat-sheet__title">
						{{ $t('task.quickAddMagic.title') }}
					</p>
					<dl class="quick-add-cheat-sheet__rows">
						<template
							v-for="row in rows"
							:key="row.key"
						>
							<dt>{{ row.name }}</dt>
							<dd>
								<code
									v-for="example in row.examples"
									:key="example"
								>{{ example }}</code>
								<span class="quick-add-cheat-sheet__note">{{ row.note }}</span>
							</dd>
						</template>
					</dl>
					<div class="quick-add-cheat-sheet__footer">
						<span>{{ $t('task.quickAddMagic.cheatSheet.prefixStyle', {mode: modeName}) }}</span>
						<span v-if="languageNames">
							{{ $t('task.quickAddMagic.cheatSheet.languages', {languages: languageNames}) }}
						</span>
						<RouterLink :to="{name: 'user.settings.general'}">
							{{ $t('task.quickAddMagic.cheatSheet.changeInSettings') }}
						</RouterLink>
					</div>
				</div>
			</template>
		</Popup>
	</template>
</template>

<script setup lang="ts">
import {computed, ref} from 'vue'
import {useI18n} from 'vue-i18n'

import BaseButton from '@/components/base/BaseButton.vue'
import Popup from '@/components/misc/Popup.vue'

import {useAuthStore} from '@/stores/auth'
import {useQuickAddMode} from '@/composables/useQuickAddMode'
import {useQuickAddPrefixes} from '@/composables/useQuickAddPrefixes'
import {
	KEYWORD_WORDS,
	PHRASES,
	RELATION_KEYWORDS,
	getQuickAddLanguageName,
	type RelationKeyword,
} from '@/modules/quickAddMagic'

defineProps<{
	highlightHintIcon?: boolean,
}>()

const emit = defineEmits<{
	opened: []
	closed: []
}>()

const {t, locale} = useI18n({useScope: 'global'})
const authStore = useAuthStore()
const {isQuickAddMode} = useQuickAddMode()
const prefixes = useQuickAddPrefixes()

const trigger = ref<InstanceType<typeof BaseButton> | null>(null)
const triggerEl = computed<HTMLElement | null>(() => trigger.value?.$el ?? null)

const modeName = computed(() => t(`user.settings.quickAddMagic.${authStore.settings.frontend_settings.quick_add_magic_mode}`))

const languageNames = computed(() => prefixes.value?.languages
	.map(language => getQuickAddLanguageName(language, locale.value))
	.join(', '))

const RELATIONS = Object.keys(RELATION_KEYWORDS) as RelationKeyword[]

interface CheatSheetRow {
	key: string,
	name: string,
	/** Left out when the row is only about the note. */
	examples?: string[],
	note: string,
}

const rows = computed<CheatSheetRow[]>(() => {
	const p = prefixes.value!
	const examples = p.languages.map(language => PHRASES[language].examples)
	const allRows: CheatSheetRow[] = [
		{
			key: 'label',
			name: t('task.attributes.labels'),
			examples: [`${p.label}design`, `${p.label}"quick win"`],
			note: t('task.quickAddMagic.cheatSheet.label'),
		},
		{
			key: 'project',
			name: t('task.attributes.project'),
			examples: [`${p.project}Work`, `${p.project}"Client Alpha"`],
			note: t('task.quickAddMagic.cheatSheet.project'),
		},
		{
			key: 'assignee',
			name: t('task.attributes.assignees'),
			examples: [`${p.assignee}anna`],
			note: t('task.quickAddMagic.cheatSheet.assignee'),
		},
		{
			key: 'priority',
			name: t('task.attributes.priority'),
			examples: [`${p.priority}1`, `${p.priority}5`],
			note: t('task.quickAddMagic.cheatSheet.priority', {
				low: t('task.priority.low'),
				high: t('task.priority.doNow'),
			}),
		},
		{
			key: 'due',
			name: t('task.attributes.dueDate'),
			examples: [
				...examples.flatMap(({dates}) => dates),
				'17.2.2027',
				p.dateOrder === 'dayFirst' ? '17/2' : '2/17',
			],
			note: t('task.quickAddMagic.cheatSheet.due'),
		},
		{
			key: 'repeat',
			name: t('task.attributes.repeat'),
			examples: examples.flatMap(({repeats}) => repeats),
			note: t('task.quickAddMagic.cheatSheet.repeat'),
		},
		{
			key: 'duration',
			name: t('task.attributes.duration'),
			examples: examples.flatMap(({durations}) => durations),
			note: t('task.quickAddMagic.cheatSheet.duration'),
		},
		{
			key: 'relations',
			name: t('task.attributes.relatedTasks'),
			examples: p.languages.flatMap(language => RELATIONS.map((keyword, index) =>
				`${KEYWORD_WORDS[language][keyword]}:${index === 0 ? `"${PHRASES[language].examples.task}"` : 'HOME-12'}`)),
			note: t('task.quickAddMagic.cheatSheet.relations'),
		},
		// Link shares have no access to places.
		...(authStore.authUser
			? [{
				key: 'places',
				name: t('place.title'),
				examples: p.languages.flatMap(language => PHRASES[language].examples.places.map(place =>
					`${KEYWORD_WORDS[language].place}:${place.includes(' ') ? `"${place}"` : place}`)),
				note: t('task.quickAddMagic.cheatSheet.places'),
			}]
			: []),
		{
			key: 'subtasks',
			name: t('task.quickAddMagic.cheatSheet.subtasks'),
			note: t('task.quickAddMagic.cheatSheet.subtasksNote'),
		},
		{
			key: 'literal',
			name: t('task.quickAddMagic.cheatSheet.literal'),
			examples: [`"Buy ${p.label}this book"`],
			note: t('task.quickAddMagic.cheatSheet.literalNote'),
		},
	]
	// Without a language there are no words for repeats, durations, relations and places.
	return allRows.filter(row => row.examples?.length !== 0)
})

function onOpenChange(open: boolean) {
	if (open) {
		emit('opened')
	} else {
		emit('closed')
	}
}
</script>

<style lang="scss" scoped>
.show-helper-text {
	// Bulma adds pointer-events: none to the icon so we need to override it back here.
	pointer-events: auto !important;
}

.is-highlighted {
	color: inherit !important;
}

.quick-add-cheat-sheet {
	inline-size: min(30rem, calc(100vw - 1rem));
	max-block-size: 70vh;
	overflow: auto;
	border: 1px solid var(--grey-200);
	border-radius: $radius;
	background: var(--white);
	color: var(--text);
	box-shadow: var(--shadow-md);
	font-size: .875rem;

	.bottom-sheet & {
		inline-size: 100%;
		max-block-size: none;
		border: 0;
		border-radius: 0;
		box-shadow: none;
	}
}

.quick-add-cheat-sheet__title {
	margin: 0;
	padding: .75rem 1rem;
	border-block-end: 1px solid var(--grey-100);
	font-weight: 700;
}

.quick-add-cheat-sheet__rows {
	display: grid;
	grid-template-columns: max-content minmax(0, 1fr);
	gap: 0 1rem;
	margin: 0;
	padding: .25rem 1rem;

	dt,
	dd {
		margin: 0;
		padding-block: .5rem;
		border-block-end: 1px solid var(--grey-100);
	}

	dt {
		font-weight: 600;
	}

	dd {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: .25rem .5rem;
	}

	code {
		padding: .05rem .35rem;
		border-radius: 4px;
		background: var(--grey-100);
		color: var(--grey-900);
		font-size: .8125rem;
		white-space: pre;
	}
}

.quick-add-cheat-sheet__note {
	color: var(--grey-600);
}

.quick-add-cheat-sheet__footer {
	display: flex;
	flex-wrap: wrap;
	justify-content: space-between;
	gap: .5rem;
	padding: .625rem 1rem;
	background: var(--grey-50);
	color: var(--grey-600);
	font-size: .8125rem;
}
</style>
