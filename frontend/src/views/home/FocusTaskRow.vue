<template>
	<li
		class="focus-task"
		:class="{
			'is-urgent': urgent,
			'is-leaving': leaving,
			'is-done': finished,
		}"
	>
		<div
			class="focus-task-row"
			:class="{'has-actions': hasActions}"
		>
			<span
				v-tooltip="canMarkAsDone ? '' : $t('task.readOnlyCheckbox')"
				class="focus-task-check"
			>
				<FancyCheckbox
					:model-value="task.done"
					:disabled="!canMarkAsDone"
					:aria-label="$t('task.detail.markAsDone', {task: task.title})"
					@update:modelValue="emit('toggleDone')"
				/>
			</span>
			<div class="focus-task-body">
				<RouterLink
					:to="detailRoute"
					class="focus-task-title"
				>
					{{ task.title }}
				</RouterLink>
				<div class="focus-task-meta">
					<span
						v-if="project"
						class="focus-task-project"
					>
						<ColorBubble
							v-if="project.hex_color"
							:color="project.hex_color"
						/>
						{{ project.title }}
					</span>
					<span v-if="duration">{{ duration }}</span>
					<span v-if="time">{{ time }}</span>
				</div>
			</div>
			<div
				v-if="hasLink || chips.length > 0"
				class="focus-task-chips"
			>
				<TaskExternalLink :task="task" />
				<span
					v-for="chip in chips"
					:key="chip.label"
					class="focus-chip"
					:class="`is-${chip.tone}`"
				>{{ chip.label }}</span>
			</div>
			<div
				v-if="hasActions"
				class="focus-task-actions"
			>
				<slot name="actions" />
			</div>
		</div>
	</li>
</template>

<script setup lang="ts">
import {computed, useSlots} from 'vue'
import {useRoute} from 'vue-router'
import {useI18n} from 'vue-i18n'

import type {TaskResponse} from '@/client/queries/tasks'
import FancyCheckbox from '@/components/input/FancyCheckbox.vue'
import ColorBubble from '@/components/misc/ColorBubble.vue'
import TaskExternalLink from '@/components/tasks/partials/TaskExternalLink.vue'
import {PRIORITIES} from '@/constants/priorities'
import {PERMISSIONS} from '@/constants/permissions'
import {useProjects} from '@/composables/useProjects'
import {getTaskExternalLink} from '@/helpers/taskExternalLink'
import {formatDate} from '@/helpers/time/formatDate'
import {formatDuration} from '@/helpers/time/taskDuration'
import {usePlannedDayFormatter} from '@/views/planner/helpers/usePlannedDayFormatter'
import {usePlannerTimeFormatter} from '@/views/planner/helpers/usePlannerTimeFormatter'
import type {ImportanceReason} from './helpers/importance'

const props = withDefaults(defineProps<{
	task: TaskResponse
	reasons?: ImportanceReason[]
	// A time of day to show next to the project, for rows already grouped by day.
	at?: Date | null
	leaving?: boolean
}>(), {
	reasons: () => [],
	at: null,
	leaving: false,
})

const emit = defineEmits<{
	toggleDone: []
}>()

const slots = useSlots()
const hasActions = computed(() => Boolean(slots.actions))

const {t} = useI18n({useScope: 'global'})
const route = useRoute()
const projectList = useProjects()
const formatTime = usePlannerTimeFormatter()
const formatPlannedDay = usePlannedDayFormatter()

const project = computed(() => projectList.projects[props.task.project_id])
const canMarkAsDone = computed(() => (project.value?.max_permission ?? 0) > PERMISSIONS.READ)
const duration = computed(() => formatDuration(props.task.duration))
const hasLink = computed(() => getTaskExternalLink(props.task) !== null)
const time = computed(() => props.at ? formatTime.value(props.at) : '')

const detailRoute = computed(() => ({
	name: 'task.detail',
	params: {id: props.task.id},
	state: {backdropView: route.fullPath},
}))

// A row in a list of done tasks, as opposed to one fading out of a list of open ones.
const finished = computed(() => props.task.done && !props.leaving)

const PRIORITY_KEYS: Record<number, string> = {
	[PRIORITIES.HIGH]: 'task.priority.high',
	[PRIORITIES.URGENT]: 'task.priority.urgent',
	[PRIORITIES.DO_NOW]: 'task.priority.doNow',
}

type ChipTone = 'danger' | 'danger-solid' | 'warning' | 'neutral'

function reasonChip(reason: ImportanceReason): {label: string, tone: ChipTone} {
	switch (reason.kind) {
		case 'overdue':
			return {
				label: reason.days === 0
					? t('home.focus.overdueSince', {time: formatTime.value(reason.since)})
					: t('home.focus.overdueDays', reason.days),
				tone: 'danger',
			}
		case 'dueToday':
			return {
				label: reason.at ? t('home.focus.dueAt', {time: formatTime.value(reason.at)}) : t('home.focus.dueToday'),
				tone: 'warning',
			}
		case 'plannedToday':
			return {label: t('home.focus.plannedAt', {time: formatTime.value(reason.at)}), tone: 'neutral'}
		case 'planMissed':
			return {
				label: t('home.focus.planMissed', {day: formatDate(reason.since, reason.days < 7 ? 'dddd' : 'll')}),
				tone: 'warning',
			}
		case 'planned':
			return {label: t('home.focus.plannedAt', {time: formatPlannedDay.value(reason.at)}), tone: 'neutral'}
		case 'dueSoon':
			return {label: t('task.detail.due', {at: formatPlannedDay.value(reason.at)}), tone: 'neutral'}
		case 'waiting':
			return {label: t('task.relation.waitingFor', {task: reason.for}), tone: 'neutral'}
	}
}

const chips = computed(() => {
	if (finished.value) {
		return []
	}
	const result: Array<{label: string, tone: ChipTone}> = []
	const priorityKey = PRIORITY_KEYS[props.task.priority]
	if (priorityKey) {
		result.push({
			label: t(priorityKey),
			tone: props.task.priority >= PRIORITIES.DO_NOW ? 'danger-solid' : 'warning',
		})
	}
	for (const reason of props.reasons) {
		result.push(reasonChip(reason))
	}
	return result
})

const urgent = computed(() => !finished.value && (props.task.priority >= PRIORITIES.DO_NOW
	|| props.reasons.some(reason => reason.kind === 'overdue')))
</script>

<style lang="scss" scoped>
.focus-task {
	// The row lays itself out by its own width, so it fits a narrow side column too.
	container-type: inline-size;
	border-block-start: 1px solid var(--grey-100);
	transition: opacity .3s ease .15s;

	&.is-urgent {
		background: hsla(var(--danger-h), var(--danger-s), var(--danger-l), .1);
	}

	&.is-leaving {
		opacity: 0;
	}

	&.is-done .focus-task-title {
		font-weight: 400;
		color: var(--text-muted);
		text-decoration: line-through;
	}
}

.focus-task-row {
	display: grid;
	grid-template-columns: auto minmax(0, 1fr) auto;
	grid-template-areas: "check body chips";
	align-items: center;
	gap: .35rem .75rem;
	padding: .65rem 1rem;

	&.has-actions {
		grid-template-columns: auto minmax(0, 1fr) auto auto;
		grid-template-areas: "check body chips actions";
	}
}

.focus-task-check {
	grid-area: check;
	display: inline-flex;
	align-items: center;
}

.focus-task-body {
	grid-area: body;
	min-inline-size: 0;
}

.focus-task-title {
	color: var(--text-strong);
	font-weight: 600;
	overflow-wrap: break-word;

	&:hover {
		color: var(--primary);
	}
}

.focus-task-meta {
	display: flex;
	flex-wrap: wrap;
	gap: .25rem .75rem;
	margin-block-start: .1rem;
	font-size: .85rem;
	color: var(--text-light);
}

.focus-task-project {
	display: inline-flex;
	align-items: center;
	gap: .35rem;
}

.focus-task-chips {
	grid-area: chips;
	display: flex;
	flex-wrap: wrap;
	justify-content: flex-end;
	gap: .35rem;
	max-inline-size: 16rem;
}

.focus-task-actions {
	grid-area: actions;
	display: flex;
	align-items: center;
}

// Too narrow for chips beside the title: they go under it.
@container (inline-size < 34rem) {
	.focus-task-row {
		grid-template-columns: auto minmax(0, 1fr);
		grid-template-areas:
			"check body"
			". chips";

		&.has-actions {
			grid-template-columns: auto minmax(0, 1fr) auto;
			grid-template-areas:
				"check body actions"
				". chips actions";
		}
	}

	.focus-task-chips {
		justify-content: flex-start;
		max-inline-size: none;
	}
}

.focus-chip {
	display: inline-flex;
	align-items: center;
	min-block-size: 1.5rem;
	padding: 0 .55rem;
	border-radius: 1rem;
	font-size: .75rem;
	font-weight: 700;
	white-space: nowrap;

	&.is-danger {
		background: var(--white);
		color: var(--danger-text);
		box-shadow: inset 0 0 0 1px var(--danger);
	}

	&.is-danger-solid {
		background: var(--danger);
		color: var(--danger-invert);
	}

	&.is-warning {
		background: hsla(var(--warning-h), var(--warning-s), var(--warning-l), .18);
		color: var(--warning-text);
	}

	&.is-neutral {
		background: var(--grey-100);
		color: var(--text);
	}
}
</style>
