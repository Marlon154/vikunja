<template>
	<div
		v-if="chips.length > 0 || taskCount > 1"
		class="quick-add-preview"
		role="status"
		aria-live="polite"
	>
		<span class="quick-add-preview__lead">
			{{ taskCount > 1
				? $t('task.quickAddMagic.preview.createsMany', {count: taskCount})
				: $t('task.quickAddMagic.preview.creates') }}
		</span>
		<strong
			v-if="title"
			class="quick-add-preview__title"
		>{{ $t('task.quickAddMagic.preview.title', {title}) }}</strong>
		<span
			v-for="chip in chips"
			:key="chip.key"
			class="quick-add-preview__chip"
			:class="`is-${chip.tone}`"
		>
			<span class="quick-add-preview__kind">{{ chip.kind }}</span>
			<span
				v-if="chip.color"
				class="quick-add-preview__dot"
				:style="{backgroundColor: chip.color}"
			/>
			<UserAvatar
				v-if="chip.user"
				:user="chip.user"
				:size="16"
			/>
			<span>{{ chip.value }}</span>
		</span>
	</div>
</template>

<script setup lang="ts">
import {computed} from 'vue'
import {useI18n} from 'vue-i18n'
import {useQueries} from '@tanstack/vue-query'
import {refDebounced} from '@vueuse/core'

import type {User} from '@/client/generated'
import {findProjectByQuickAddName} from '@/client/queries/projects'
import {namedTasksQuery} from '@/client/queries/tasks'
import {projectUserSearchQuery} from '@/client/queries/userSearch'
import UserAvatar from '@/components/misc/UserAvatar.vue'
import {useLabels} from '@/composables/useLabels'
import {usePlaces} from '@/composables/usePlaces'
import {useProjects} from '@/composables/useProjects'
import {useQuickAddPrefixes} from '@/composables/useQuickAddPrefixes'
import {
	PRIORITY_COLORS,
	PRIORITY_NAMES,
	RELATION_LABELS,
	useRepeatDescription,
} from '@/composables/useQuickAddSuggestions'
import {matchQuickAddAssignee} from '@/helpers/task'
import {findNamedPlaces} from '@/helpers/namedPlace'
import {findNamedTask} from '@/helpers/namedTask'
import {parseSubtasksViaIndention} from '@/helpers/parseSubtasksViaIndention'
import {formatDateShort} from '@/helpers/time/formatDate'
import {formatDuration} from '@/helpers/time/taskDuration'
import {getDisplayName} from '@/helpers/user'
import {
	RELATION_KEYWORDS,
	cleanupItemText,
	getActiveToken,
	parseTaskText,
	type RelationKeyword,
} from '@/modules/quickAddMagic'

const props = withDefaults(defineProps<{
	/** The whole input; the preview shows the line the caret is on. */
	text: string,
	caret?: number | null,
	/** The project the task lands in when the text names none. */
	projectId?: number,
	/** How many tasks the whole input creates. */
	taskCount?: number,
}>(), {
	caret: null,
	projectId: 0,
	taskCount: 1,
})

interface Chip {
	key: string,
	kind: string,
	value: string,
	tone: 'ok' | 'neutral' | 'new' | 'warn',
	color?: string,
	user?: User,
}

const {t} = useI18n({useScope: 'global'})
const prefixes = useQuickAddPrefixes()
const projectStore = useProjects()
const {getLabelByExactTitle} = useLabels()
const describeRepeat = useRepeatDescription()

// Indention and list bullets only structure subtasks, see parseSubtasksViaIndention.
const LINE_LEAD = /^[ \t]*((\* |\+ |- )(\[ \] )?)?/

const line = computed(() => {
	const text = props.text
	const caret = Math.min(props.caret ?? text.length, text.length)
	const start = text.lastIndexOf('\n', caret - 1) + 1
	const newline = text.indexOf('\n', caret)
	const end = newline === -1 ? text.length : newline
	const token = getActiveToken(text, caret, prefixes.value)
	// An item still being typed would only show up as not found.
	const current = token && token.prefix !== '' && token.from >= start && token.to <= end
		? text.slice(start, token.from) + text.slice(token.to, end)
		: text.slice(start, end)
	return current.replace(LINE_LEAD, '')
})

const parsed = computed(() => parseTaskText(line.value, prefixes.value))
// A title that is only magic stays the literal title: nothing parsed out of it applies.
const magicOnly = computed(() => line.value.trim() !== '' && parsed.value.text === '')

const project = computed(() => {
	const name = parsed.value.project
	if (!name) return null
	return findProjectByQuickAddName(projectStore.projectsArray, name)
})
const targetProjectId = computed(() => project.value?.id ?? props.projectId)

const debouncedAssignees = refDebounced(computed(() => parsed.value.assignees), 250)
const userQueries = useQueries({
	queries: computed(() => targetProjectId.value > 0
		? debouncedAssignees.value.map(match => projectUserSearchQuery(targetProjectId.value, match))
		: []),
})
const assignees = computed(() => debouncedAssignees.value.map((match, index) => {
	const query = userQueries.value[index]
	return {
		match,
		pending: !query || query.isPending,
		user: query?.data ? matchQuickAddAssignee(query.data, match) : undefined,
	}
}))

// Other lines count too: a task can name one that is created along with it.
const lineTitles = computed(() => parsed.value.relations.length === 0
	? []
	: parseSubtasksViaIndention(props.text, prefixes.value)
		.map(({title}) => parseTaskText(title, prefixes.value).text)
		.filter(title => title !== parsed.value.text))
const debouncedRelations = refDebounced(computed(() => parsed.value.relations), 250)
const relationQueries = useQueries({
	queries: computed(() => debouncedRelations.value.map(({name}) => namedTasksQuery(name))),
})
const relations = computed(() => debouncedRelations.value.map((relation, index) => {
	const query = relationQueries.value[index]
	const line = lineTitles.value.find(title => title.toLowerCase() === relation.name.trim().toLowerCase())
	return {
		...relation,
		pending: line === undefined && (!query || query.isPending),
		found: line ?? findNamedTask(query?.data?.items ?? [], relation.name, targetProjectId.value)?.title,
	}
}))

const {places: savedPlaces, isPending: placesPending} = usePlaces()
const places = computed(() => placesPending.value
	? []
	: parsed.value.places.map(({name, raw}) => ({
		name,
		raw,
		matches: findNamedPlaces(savedPlaces.value, name),
	})))

function relationLabel(kind: string) {
	const keyword = (Object.keys(RELATION_KEYWORDS) as RelationKeyword[])
		.find(candidate => RELATION_KEYWORDS[candidate] === kind) ?? 'related'
	return t(RELATION_LABELS[keyword])
}

const title = computed(() => {
	if (magicOnly.value) return line.value.trim()
	const matched = assignees.value.filter(({user}) => user).map(({match}) => match)
	const unknown = relations.value.filter(({pending, found}) => !pending && found === undefined).map(({raw}) => raw)
	const unknownPlaces = places.value.filter(({matches}) => matches.length !== 1).map(({raw}) => raw)
	const text = [parsed.value.text, ...unknown, ...unknownPlaces].join(' ')
	return prefixes.value
		? cleanupItemText(text, matched, prefixes.value.assignee).replace(/\s+/g, ' ').trim()
		: text
})

const relationChips = computed<Chip[]>(() => relations.value
	.filter(({pending}) => !pending)
	.map(({kind, raw, name, found}) => ({
		key: `relation-${raw}`,
		kind: relationLabel(kind),
		value: found ?? t('task.quickAddMagic.preview.taskNotFound', {task: name}),
		tone: found === undefined ? 'warn' : 'ok',
	})))

const placeChips = computed<Chip[]>(() => {
	const chips = places.value.map(({name, raw, matches}): Chip => {
		const kind = t('task.quickAddMagic.preview.place')
		return matches.length === 1
			? {
				key: `place-${matches[0].id}`,
				kind,
				value: matches[0].title,
				tone: 'ok',
			}
			: {
				key: `place-${raw}`,
				kind,
				value: t(matches.length === 0
					? 'task.quickAddMagic.preview.placeNotFound'
					: 'task.quickAddMagic.preview.placeAmbiguous', {place: name}),
				tone: 'warn',
			}
	})
	return [...new Map(chips.map(chip => [chip.key, chip])).values()]
})

const hasMagic = computed(() => {
	const {
		labels,
		project: projectName,
		priority,
		date,
		duration,
		relations: named,
		places: namedPlaces,
	} = parsed.value
	return [labels, named, namedPlaces].some(items => items.length > 0) || Boolean(projectName || priority || date || duration)
})

const chips = computed<Chip[]>(() => {
	if (magicOnly.value) {
		return hasMagic.value
			? [{key: 'magic-only', kind: '', value: t('task.quickAddMagic.preview.magicOnly'), tone: 'warn'}]
			: []
	}

	const result: Chip[] = []
	const {project: projectName, labels, date, repeats, duration, priority} = parsed.value

	if (projectName) {
		result.push(project.value
			? {
				key: 'project',
				kind: t('task.quickAddMagic.preview.project'),
				value: projectStore.getAncestors(project.value).map(item => item.title).join(' › '),
				tone: 'ok',
			}
			: {
				key: 'project',
				kind: t('task.quickAddMagic.preview.project'),
				value: t('task.quickAddMagic.preview.projectNotFound', {project: projectName}),
				tone: 'warn',
			})
	}

	for (const name of labels) {
		const label = getLabelByExactTitle(name)
		result.push(label
			? {
				key: `label-${name}`,
				kind: t('task.quickAddMagic.preview.label'),
				value: label.title ?? name,
				tone: 'ok',
				color: label.hex_color ? `#${label.hex_color.replace(/^#/, '')}` : undefined,
			}
			: {key: `label-${name}`, kind: t('task.quickAddMagic.preview.newLabel'), value: name, tone: 'new'})
	}

	if (date) {
		result.push({key: 'date', kind: t('task.quickAddMagic.preview.due'), value: formatDateShort(date), tone: 'neutral'})
	}

	if (repeats) {
		result.push({
			key: 'repeat',
			kind: t('task.quickAddMagic.preview.repeats'),
			value: describeRepeat(repeats),
			tone: 'neutral',
		})
	}

	if (duration) {
		result.push({
			key: 'duration',
			kind: t('task.attributes.duration'),
			value: formatDuration(duration),
			tone: 'neutral',
		})
	}

	if (priority) {
		result.push({
			key: 'priority',
			kind: t('task.quickAddMagic.preview.priority'),
			value: t(`task.priority.${PRIORITY_NAMES[priority]}`),
			tone: 'ok',
			color: PRIORITY_COLORS[priority],
		})
	}

	for (const {match, pending, user} of assignees.value) {
		if (pending) continue
		result.push(user
			? {
				key: `assignee-${match}`,
				kind: t('task.quickAddMagic.preview.assignee'),
				value: getDisplayName(user),
				tone: 'ok',
				user,
			}
			: {
				key: `assignee-${match}`,
				kind: t('task.quickAddMagic.preview.assignee'),
				value: t('task.quickAddMagic.preview.userNotFound', {user: match}),
				tone: 'warn',
			})
	}

	return [...result, ...relationChips.value, ...placeChips.value]
})
</script>

<style lang="scss" scoped>
.quick-add-preview {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: .375rem .5rem;
	padding-block-start: .5rem;
	font-size: .8125rem;
}

.quick-add-preview__lead {
	color: var(--grey-600);
}

.quick-add-preview__title {
	max-inline-size: 20rem;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.quick-add-preview__chip {
	display: inline-flex;
	align-items: center;
	gap: .375rem;
	min-block-size: 1.5rem;
	padding: 0 .625rem;
	border: 1px solid var(--grey-200);
	border-radius: 999px;
	background: var(--grey-100);
	color: var(--grey-800);

	&.is-ok {
		border-color: hsla(var(--primary-h), var(--primary-s), var(--primary-l), .3);
		background: hsla(var(--primary-h), var(--primary-s), var(--primary-l), .08);
	}

	&.is-new {
		border-style: dashed;
		border-color: var(--grey-400);
		background: transparent;
	}

	&.is-warn {
		border-color: hsla(var(--warning-h), var(--warning-s), var(--warning-l), .6);
		background: hsla(var(--warning-h), var(--warning-s), var(--warning-l), .1);
		color: var(--grey-900);
	}
}

.quick-add-preview__kind {
	font-size: .6875rem;
	font-weight: 700;
	letter-spacing: .04em;
	text-transform: uppercase;
	opacity: .75;

	&:empty {
		display: none;
	}
}

.quick-add-preview__dot {
	inline-size: .5rem;
	block-size: .5rem;
	border-radius: 50%;
}
</style>
