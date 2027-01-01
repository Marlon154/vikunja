<template>
	<Modal
		:overflow="true"
		variant="hint-modal"
		:aria-label="$t('timeTracking.quickTimers.edit')"
		@close="emit('close')"
	>
		<Card
			class="has-overflow"
			:title="$t('timeTracking.quickTimers.title')"
			show-close
			@close="emit('close')"
		>
			<form
				v-cy="'quickTimersEditor'"
				@submit.prevent="save"
			>
				<p class="help mbe-4">
					{{ $t('timeTracking.quickTimers.help') }}
				</p>
				<div
					v-for="(row, index) in rows"
					:key="row.key"
					v-cy="'quickTimerRow'"
					class="quick-timer-row"
				>
					<input
						:ref="el => setInput(row.key, el)"
						v-model="row.title"
						v-cy="'quickTimerTitle'"
						class="input"
						type="text"
						:maxlength="QUICK_TIMER_TITLE_MAX_LENGTH"
						:placeholder="$t('timeTracking.quickTimers.namePlaceholder')"
						:aria-label="$t('timeTracking.quickTimers.name')"
					>
					<ProjectSearch
						:model-value="projectList.projects[row.project_id] ?? null"
						:placeholder="$t(isUnavailable(row)
							? 'timeTracking.quickTimers.projectUnavailable'
							: 'timeTracking.quickTimers.anyProject')"
						@update:modelValue="project => setProject(row, project)"
					/>
					<BaseButton
						v-cy="'removeQuickTimer'"
						class="quick-timer-row__remove"
						:aria-label="$t('timeTracking.quickTimers.remove', {title: row.title})"
						@click="rows.splice(index, 1)"
					>
						<Icon icon="trash-alt" />
					</BaseButton>
				</div>
				<div class="editor-actions">
					<XButton
						v-cy="'addQuickTimer'"
						variant="secondary"
						icon="plus"
						:shadow="false"
						@click="add"
					>
						{{ $t('timeTracking.quickTimers.add') }}
					</XButton>
					<XButton
						v-cy="'saveQuickTimers'"
						:loading="isSaving"
						@click="save"
					>
						{{ $t('misc.save') }}
					</XButton>
				</div>
			</form>
		</Card>
	</Modal>
</template>

<script setup lang="ts">
import {nextTick, ref} from 'vue'

import BaseButton from '@/components/base/BaseButton.vue'
import Card from '@/components/misc/Card.vue'
import Modal from '@/components/misc/Modal.vue'
import ProjectSearch from '@/components/tasks/partials/ProjectSearch.vue'

import {useProjects} from '@/composables/useProjects'
import {useQuickTimers} from '@/composables/useQuickTimers'
import {QUICK_TIMER_TITLE_MAX_LENGTH, resolveQuickTimers} from '@/helpers/quickTimers'

import type {ProjectResponse} from '@/client/queries/projects'

const emit = defineEmits<{
	close: []
}>()

interface Row {
	key: number
	title: string
	project_id: number
}

const {quickTimers, saveQuickTimers, isSaving} = useQuickTimers()
const projectList = useProjects()

let nextKey = 0
const rows = ref<Row[]>(quickTimers.value.map(timer => ({
	key: nextKey++,
	...timer,
})))

// In the trash or no longer shared, which may change again. So the timer keeps its project until another one is picked.
function isUnavailable({project_id}: Row): boolean {
	return project_id > 0 && !projectList.isLoading && !projectList.projects[project_id]
}

function setProject(row: Row, project: ProjectResponse | null) {
	// The field is empty while its project is unknown, and reports that even when it is only tabbed through.
	if (project === null && !projectList.projects[row.project_id]) return
	row.project_id = project?.id ?? 0
}

const inputs = new Map<number, HTMLInputElement>()
function setInput(key: number, el: unknown) {
	if (el instanceof HTMLInputElement) {
		inputs.set(key, el)
	} else {
		inputs.delete(key)
	}
}

async function add() {
	const key = nextKey++
	rows.value.push({
		key,
		title: '',
		project_id: 0,
	})
	await nextTick()
	inputs.get(key)?.focus()
}

async function save() {
	if (isSaving.value) return
	const timers = resolveQuickTimers(rows.value) ?? []
	// The same timer twice would be two buttons doing the same.
	const unique = timers.filter((timer, index) => timers.findIndex(other =>
		other.title === timer.title && other.project_id === timer.project_id) === index)
	try {
		await saveQuickTimers(unique)
	} catch {
		return
	}
	emit('close')
}
</script>

<style lang="scss" scoped>
.quick-timer-row {
	display: flex;
	align-items: center;
	gap: .5rem;
	margin-block-end: .5rem;

	> * {
		flex: 1 1 0;
		min-inline-size: 0;
	}

	> .quick-timer-row__remove {
		flex: 0 0 auto;
		padding: .5rem;
		color: var(--grey-400);

		&:hover {
			color: var(--danger);
		}

		@media (pointer: coarse) {
			min-block-size: 2.75rem;
			min-inline-size: 2.75rem;
		}
	}
}

.editor-actions {
	display: flex;
	flex-wrap: wrap;
	justify-content: space-between;
	gap: .5rem;
	margin-block-start: 1rem;
}

// The modal spreads header, content and footer over the screen on phones, but there is no footer here.
:deep(.card-content) {
	flex: 1 1 auto;
}

// The hint is transparent but still reserves its width in the narrow column.
:deep(.hint-text) {
	display: none;
}
</style>
