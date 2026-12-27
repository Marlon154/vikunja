import {computed, nextTick, ref, toValue, useId, watch, type MaybeRefOrGetter, type Ref} from 'vue'
import {useI18n} from 'vue-i18n'
import {keepPreviousData, useQuery} from '@tanstack/vue-query'
import {refDebounced, useActiveElement, useEventListener} from '@vueuse/core'

import type {User} from '@/client/generated'
import type {PlaceResponse} from '@/client/queries/places'
import {findProjectByQuickAddName, projectQuickAddPath} from '@/client/queries/projects'
import {useLabels} from '@/composables/useLabels'
import {usePlaces} from '@/composables/usePlaces'
import {useProjects} from '@/composables/useProjects'
import {useTasks} from '@/composables/useTasks'
import {useProjectUserSearch, useUserSearch} from '@/composables/useUserSearch'
import {useQuickAddPrefixes} from '@/composables/useQuickAddPrefixes'
import {namedTasksQuery, type TaskResponse} from '@/client/queries/tasks'
import {PRIORITIES} from '@/constants/priorities'
import {findNamedPlace} from '@/helpers/namedPlace'
import {findNamedTask} from '@/helpers/namedTask'
import {formatDateShort} from '@/helpers/time/formatDate'
import {formatDuration} from '@/helpers/time/taskDuration'
import type {TextField} from '@/helpers/textFieldMirror'
import {repeatSummary} from '@/helpers/repeatSummary'
import {getDisplayName} from '@/helpers/user'
import {
	findPlaces,
	findRelations,
	formatTokenValue,
	getActiveToken,
	getLooseRelationToken,
	getProjectFromPrefix,
	keywordOf,
	PHRASES,
	type ActiveToken,
	type QuickAddTokenKind,
	type RelationKeyword,
} from '@/modules/quickAddMagic'
import {parseDate} from '@/modules/quickAddMagic/dateParser'
import {getDuration} from '@/modules/quickAddMagic/durationParser'
import {getRepeats} from '@/modules/quickAddMagic/repeatParser'
import type {ParsedRepeat} from '@/modules/quickAddMagic/types'
import {useAuthStore} from '@/stores/auth'

export interface QuickAddSuggestion {
	key: string,
	/** What goes into the text, before the prefix and quotes are added. */
	value: string,
	title: string,
	path?: string,
	detail?: string,
	color?: string,
	user?: User,
	isCreate?: boolean,
	disabled?: boolean,
}

const MAX_SUGGESTIONS = 8

export const PRIORITY_NAMES: Record<number, string> = {
	[PRIORITIES.LOW]: 'low',
	[PRIORITIES.MEDIUM]: 'medium',
	[PRIORITIES.HIGH]: 'high',
	[PRIORITIES.URGENT]: 'urgent',
	[PRIORITIES.DO_NOW]: 'doNow',
}

export const PRIORITY_COLORS: Record<number, string> = {
	[PRIORITIES.LOW]: 'var(--grey-400)',
	[PRIORITIES.MEDIUM]: 'var(--primary)',
	[PRIORITIES.HIGH]: 'var(--warning)',
	[PRIORITIES.URGENT]: 'var(--danger)',
	[PRIORITIES.DO_NOW]: 'var(--danger)',
}

export const RELATION_LABELS: Record<RelationKeyword, string> = {
	under: 'task.quickAddMagic.relations.under',
	after: 'task.relation.drag.doAfter',
	blocked: 'task.relation.drag.blockedBy',
	related: 'task.quickAddMagic.relations.related',
}

/** Exact match first, then prefix matches, then the rest; stable otherwise. */
function rank(value: string, query: string) {
	const lower = value.toLowerCase()
	if (lower === query) return 0
	if (lower.startsWith(query)) return 1
	if (lower.split(/[\s\-_/]+/).some(word => word.startsWith(query))) return 2
	return 3
}

function editDistance(a: string, b: string) {
	let previous = Array.from({length: b.length + 1}, (_, index) => index)
	for (let i = 1; i <= a.length; i++) {
		const current = [i]
		for (let j = 1; j <= b.length; j++) {
			current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
		}
		previous = current
	}
	return previous[b.length]
}

/** How far a typo may be from a title: about one mistake per three characters. */
function isCloseTo(title: string, query: string) {
	const lower = title.toLowerCase()
	const limit = Math.max(1, Math.floor(query.length / 3))
	return editDistance(lower.slice(0, query.length), query) <= limit
		|| lower.split(/[\s\-_/]+/).some(word => editDistance(word, query) <= limit)
}

/** Describes a parsed repeat the way the task detail does, e.g. "Every 2 weeks on Mon, Thu". */
export function useRepeatDescription() {
	const {t} = useI18n({useScope: 'global'})
	const authStore = useAuthStore()
	return (repeats: ParsedRepeat | null) => repeats === null ? '' : repeatSummary({
		repeat_unit: repeats.unit,
		repeat_interval: repeats.interval,
		repeat_weekdays: repeats.weekdays,
	}, t, authStore.settings.week_start ?? 0)
}

export interface QuickAddSuggestionsOptions {
	field: Ref<TextField | null | undefined>,
	/** Where the key handlers go. They run in the capture phase, before the field's own. */
	keyTarget?: Ref<HTMLElement | null | undefined>,
	text: MaybeRefOrGetter<string>,
	setText: (value: string) => void,
	/** The project a task lands in when the text names none. */
	projectId: MaybeRefOrGetter<number | undefined>,
	enabled?: MaybeRefOrGetter<boolean>,
}

export function useQuickAddSuggestions(options: QuickAddSuggestionsOptions) {
	const {t} = useI18n({useScope: 'global'})
	const authStore = useAuthStore()
	const prefixes = useQuickAddPrefixes()
	const languages = computed(() => prefixes.value?.languages ?? [])
	const projectStore = useProjects()
	const {labels} = useLabels()
	const {
		places,
		isPending: placesPending,
		filterPlacesByQuery,
		getPlacesByExactTitle,
	} = usePlaces()
	const describeRepeat = useRepeatDescription()
	const listId = `quick-add-suggestions-${useId()}`

	const caret = ref<number | null>(null)
	// Tracks focus from before the field existed too, which autofocus needs.
	const activeElement = useActiveElement()
	const focused = computed(() => Boolean(options.field.value) && activeElement.value === options.field.value)
	const dismissed = ref<string | null>(null)
	const selectedIndex = ref(0)
	// Whether the highlighted row is one the user moved to, not just the first one.
	const navigated = ref(false)

	const text = computed(() => toValue(options.text) ?? '')

	function readCaret() {
		const field = options.field.value
		if (!field) return
		caret.value = field.selectionStart === field.selectionEnd ? field.selectionEnd : null
	}

	for (const event of ['input', 'click', 'keyup', 'select', 'focus']) {
		useEventListener(options.field, event, readCaret)
	}

	function tokenAtCaret(find: typeof getActiveToken) {
		if (toValue(options.enabled) === false || caret.value === null) {
			return null
		}
		return find(text.value, Math.min(caret.value, text.value.length), prefixes.value)
	}
	const typedToken = computed(() => tokenAtCaret(getActiveToken))
	// "after:Buy pa": what may be a relation as long as nothing else starts at the caret for sure.
	const looseToken = computed(() => typedToken.value === null || typedToken.value.prefix === ''
		? tokenAtCaret(getLooseRelationToken)
		: null)
	const isLoose = computed(() => looseToken.value !== null && looseTasks.value.length > 0)
	const token = computed<ActiveToken | null>(() => isLoose.value ? looseToken.value : typedToken.value)
	const keyOf = (item: ActiveToken | null) => item && `${item.kind}:${item.from}`
	const tokenKey = computed(() => keyOf(token.value))

	// The text can move the task to another project, and assignees are looked up there.
	const targetProjectId = computed(() => {
		const name = getProjectFromPrefix(text.value, prefixes.value)
		const named = name ? findProjectByQuickAddName(projectStore.projectsArray, name) : null
		return named?.id ?? toValue(options.projectId) ?? 0
	})

	const projectSuggestions = computed<QuickAddSuggestion[]>(() => {
		const query = token.value!.query.toLowerCase()
		const projects = projectStore.projectsArray.filter(project => project.id > 0 && !project.is_archived)
		const currentId = toValue(options.projectId)
		const toSuggestion = (project: typeof projects[number]): QuickAddSuggestion => {
			const ancestors = projectStore.getAncestors(project).slice(0, -1)
			// The title names a project unless another one shares it. Then its identifier
			// does, or where it sits. Whatever goes into the text has to lead back here.
			const ambiguous = projects.filter(other => other.title.toLowerCase() === project.title.toLowerCase()).length > 1
			const names = ambiguous
				? [project.identifier, projectQuickAddPath(projectStore.projectsArray, project), project.title]
				: [project.title]
			const value = names.find(name => name
				&& findProjectByQuickAddName(projectStore.projectsArray, name)?.id === project.id)
			return {
				key: `project-${project.id}`,
				value: value ?? '',
				title: project.title,
				path: ancestors.map(ancestor => ancestor.title).join(' › '),
				detail: value === undefined
					? t('task.quickAddMagic.suggestions.sameName')
					: project.id === currentId
						? t('task.quickAddMagic.suggestions.currentProject')
						: value === project.identifier ? project.identifier : undefined,
				// Nothing that could be typed tells it from its namesake.
				disabled: value === undefined,
			}
		}
		// A path only counts once it is typed as one, or every child would match its parent's name.
		const pathOf = (project: typeof projects[number]) => query.includes('/')
			? projectQuickAddPath(projectStore.projectsArray, project).toLowerCase()
			: ''
		const matches = projects
			.filter(project => query === ''
				|| project.title.toLowerCase().includes(query)
				|| project.identifier?.toLowerCase().startsWith(query)
				|| pathOf(project).startsWith(query))
			.map((project, index) => ({project, index, score: query === ''
				? (project.id === currentId ? 0 : 1)
				: Math.min(
					rank(project.title, query),
					project.identifier?.toLowerCase() === query || pathOf(project) === query ? 0 : 3,
				)}))
			.sort((a, b) => a.score - b.score || a.index - b.index)
			.slice(0, MAX_SUGGESTIONS)
			.map(({project}) => toSuggestion(project))
		if (matches.length > 0) {
			return matches
		}

		// A typo would otherwise silently put the task into the current project.
		const close = projects
			.filter(project => isCloseTo(project.title, query))
			.slice(0, 3)
			.map(project => ({...toSuggestion(project), detail: t('task.quickAddMagic.suggestions.didYouMean')}))
		return [
			{
				key: 'project-none',
				value: '',
				title: t('task.quickAddMagic.suggestions.noProject', {query: token.value!.query}),
				disabled: true,
			},
			...close,
		]
	})

	const labelSuggestions = computed<QuickAddSuggestion[]>(() => {
		const query = token.value!.query.toLowerCase()
		const found: QuickAddSuggestion[] = labels.value
			.filter(label => (label.title ?? '').toLowerCase().includes(query))
			.map((label, index) => ({label, index, score: rank(label.title ?? '', query)}))
			.sort((a, b) => a.score - b.score || a.index - b.index)
			.slice(0, MAX_SUGGESTIONS)
			.map(({label}) => ({
				key: `label-${label.id}`,
				value: label.title ?? '',
				title: label.title ?? '',
				color: label.hex_color ? `#${label.hex_color.replace(/^#/, '')}` : 'var(--grey-300)',
			}))
		if (query !== '' && !labels.value.some(label => (label.title ?? '').toLowerCase() === query)) {
			found.push({
				key: 'label-create',
				value: token.value!.query,
				title: t('task.quickAddMagic.suggestions.createLabel', {label: token.value!.query}),
				detail: t('task.quickAddMagic.suggestions.newLabel'),
				isCreate: true,
			})
		}
		return found
	})

	const isAssigneeToken = computed(() => token.value?.kind === 'assignee')
	const userQuery = refDebounced(computed(() => isAssigneeToken.value ? token.value!.query : ''), 150)
	const projectUserSearch = useProjectUserSearch(targetProjectId, userQuery, isAssigneeToken)
	const globalUserSearch = useUserSearch(() => targetProjectId.value > 0 || !isAssigneeToken.value ? '' : userQuery.value)
	const users = computed(() => targetProjectId.value > 0 ? projectUserSearch.users.value : globalUserSearch.users.value)
	const usersLoading = computed(() => projectUserSearch.isFetching.value || globalUserSearch.isFetching.value)

	const assigneeSuggestions = computed<QuickAddSuggestion[]>(() => {
		const query = token.value!.query.toLowerCase()
		const me = authStore.info?.id
		// Whoever is named exactly comes first, or Enter would swap in a longer name that sorts earlier.
		const isExact = (user: User) => query !== '' && user.username?.toLowerCase() === query
		const found = users.value
			.filter(user => query === ''
				|| user.username?.toLowerCase().includes(query)
				|| user.name?.toLowerCase().includes(query))
			.sort((a, b) => Number(!isExact(a)) - Number(!isExact(b))
				|| (a.id === me ? -1 : b.id === me ? 1 : getDisplayName(a).localeCompare(getDisplayName(b))))
			.slice(0, MAX_SUGGESTIONS)
			.map(user => ({
				key: `user-${user.id}`,
				value: user.username ?? '',
				title: getDisplayName(user),
				detail: user.name ? `@${user.username}` : undefined,
				user,
			}))
		if (found.length > 0) {
			return found
		}
		return [{
			key: 'user-none',
			value: '',
			title: usersLoading.value || userQuery.value !== token.value!.query
				? t('task.quickAddMagic.suggestions.searching')
				: t('task.quickAddMagic.suggestions.noUser', {query: token.value!.query}),
			disabled: true,
		}]
	})

	const relationToken = computed(() => typedToken.value?.kind === 'relation' ? typedToken.value : looseToken.value)
	const isRelationToken = computed(() => relationToken.value !== null)
	const taskSearch = refDebounced(computed(() => relationToken.value?.query.trim() ?? ''), 150)
	const foundTasks = useQuery(computed(() => ({
		...namedTasksQuery(taskSearch.value),
		enabled: isRelationToken.value && taskSearch.value !== '',
		// Without it the list of a loose token would close on every key until the answer is there.
		placeholderData: looseToken.value ? keepPreviousData : undefined,
	})))
	// Before anything is typed, what was worked on last in the project is the likely one.
	const recentTasks = useTasks(() => ({
		project: targetProjectId.value > 0 ? targetProjectId.value : null,
		params: {
			filter: 'done = false',
			sort_by: ['updated'],
			order_by: ['desc'],
			per_page: MAX_SUGGESTIONS,
		},
	}), {enabled: () => isRelationToken.value && taskSearch.value === ''})

	const matchingTasks = computed<readonly TaskResponse[]>(() => taskSearch.value === ''
		? recentTasks.tasks.value
		: foundTasks.data.value?.items ?? [])

	/** Only tasks whose name holds all that was typed show that the words after the space belong to it. */
	const looseTasks = computed(() => {
		if (looseToken.value === null) return []
		const {from, prefix, query} = looseToken.value
		// "after:Renovate " already names a task, so only a name that goes on after the space is one to offer.
		const isComplete = /^\S+\s+$/.test(query) && text.value[from + prefix.length] !== ' '
		const wanted = (isComplete ? query : query.trim()).toLowerCase()
		return matchingTasks.value.filter(task => !task.done
			&& (task.title.toLowerCase().includes(wanted) || task.identifier.toLowerCase() === wanted))
	})

	/** What leads back to `task` when the text is parsed; the title unless another task shares it. */
	function taskValue(task: TaskResponse, tasks: readonly TaskResponse[]): string {
		return [task.title, task.identifier].find(name => {
			const [parsed] = findRelations(formatTokenValue(token.value!, name), languages.value)
			return parsed && findNamedTask(tasks, parsed.name, targetProjectId.value)?.id === task.id
		}) ?? String(task.id)
	}

	const taskSuggestions = computed<QuickAddSuggestion[]>(() => {
		const query = token.value!.query.trim()
		const tasks = matchingTasks.value
		const found = (isLoose.value ? looseTasks.value : tasks)
			.filter(task => !task.done)
			.map((task, index) => ({task, index, score: rank(task.title, query.toLowerCase())}))
			.sort((a, b) => a.score - b.score || a.index - b.index)
			.slice(0, MAX_SUGGESTIONS)
			.map(({task}) => ({
				key: `task-${task.id}`,
				value: taskValue(task, tasks),
				title: task.title,
				detail: task.project_id === targetProjectId.value
					? undefined
					: projectStore.projects[task.project_id]?.title,
			}))
		if (found.length > 0) {
			return found
		}
		if (query === '') {
			return []
		}
		return [{
			key: 'task-none',
			value: '',
			title: foundTasks.isFetching.value || taskSearch.value !== query
				? t('task.quickAddMagic.suggestions.searching')
				: t('task.quickAddMagic.suggestions.noTask', {query}),
			disabled: true,
		}]
	})

	/** What leads back to `place` when the text is parsed; the title unless another place shares it. */
	function placeValue({id, title}: PlaceResponse): string {
		const [parsed] = findPlaces(formatTokenValue(token.value!, title), languages.value)
		return parsed && findNamedPlace(places.value, parsed.name)?.id === id ? title : String(id)
	}

	const placeSuggestions = computed<QuickAddSuggestion[]>(() => {
		const query = token.value!.query.trim()
		const found = filterPlacesByQuery([], query)
			.map((place, index) => ({
				place,
				index,
				score: rank(place.title, query.toLowerCase()),
			}))
			.sort((a, b) => a.score - b.score || a.index - b.index)
			.slice(0, MAX_SUGGESTIONS)
			.map(({place}) => ({
				key: `place-${place.id}`,
				value: placeValue(place),
				title: place.title,
				// Tells places with the same title apart.
				detail: getPlacesByExactTitle(place.title).length > 1
					? place.spots.find(({address}) => address !== '')?.address ?? `#${place.id}`
					: undefined,
			}))
		if (found.length > 0 || query === '') {
			return found
		}
		return [{
			key: 'place-none',
			value: '',
			title: placesPending.value
				? t('task.quickAddMagic.suggestions.searching')
				: t('task.quickAddMagic.suggestions.noPlace', {query}),
			disabled: true,
		}]
	})

	const prioritySuggestions = computed<QuickAddSuggestion[]>(() => {
		const query = token.value!.query.toLowerCase()
		return Object.entries(PRIORITY_NAMES)
			.map(([value, name]) => ({value, title: t(`task.priority.${name}`)}))
			.filter(({value, title}) => query === ''
				|| value === query
				|| [title, ...languages.value.map(language => PHRASES[language].priorities[Number(value) - 1])]
					.some(word => word.toLowerCase().startsWith(query)))
			.map(({value, title}) => ({
				key: `priority-${value}`,
				value,
				title,
				path: value,
				color: PRIORITY_COLORS[Number(value)],
			}))
	})

	function phraseDetail(kind: QuickAddTokenKind, phrase: string, date: Date | null): string {
		switch (kind) {
			case 'date': return formatDateShort(date)
			case 'duration': return formatDuration(getDuration(phrase, languages.value).duration)
			case 'keyword': return t(RELATION_LABELS[keywordOf(phrase) as RelationKeyword])
			default: return describeRepeat(getRepeats(phrase, languages.value).repeats)
		}
	}

	const phraseSuggestions = computed<QuickAddSuggestion[]>(() => token.value!.phrases.map(({kind, phrase}) => {
		const date = kind === 'date' ? parseDate(phrase, new Date(), languages.value).date : null
		return {
			key: `${kind}-${phrase}`,
			value: phrase,
			title: phrase,
			detail: phraseDetail(kind, phrase, date),
		}
	}))

	const items = computed<QuickAddSuggestion[]>(() => {
		if (token.value === null) return []
		switch (token.value.kind) {
			case 'project': return projectSuggestions.value
			case 'label': return labelSuggestions.value
			case 'assignee': return assigneeSuggestions.value
			case 'priority': return prioritySuggestions.value
			case 'relation': return taskSuggestions.value
			case 'place': return placeSuggestions.value
			default: return phraseSuggestions.value
		}
	})

	const kind = computed<QuickAddTokenKind | null>(() => token.value?.kind ?? null)
	// Dates, repeats, durations and keywords are ordinary words too, so they only suggest: Enter keeps creating the task.
	const isPassive = computed(() => token.value !== null && token.value.prefix === '')
	const isOpen = computed(() => focused.value
		&& token.value !== null
		&& dismissed.value !== tokenKey.value
		&& items.value.length > 0)

	// The loose token counts even while no task matches it, or a closed list would be back with the next match.
	watch([tokenKey, () => keyOf(looseToken.value)], keys => {
		if (!keys.includes(dismissed.value)) {
			dismissed.value = null
		}
	})
	watch(items, () => {
		const first = items.value.findIndex(item => !item.disabled)
		selectedIndex.value = Math.max(first, 0)
		navigated.value = false
	})

	function setCaret(position: number) {
		const field = options.field.value
		if (!field) return
		field.focus()
		field.setSelectionRange(position, position)
		caret.value = position
	}

	function replaceRange(from: number, to: number, insertion: string) {
		const value = text.value
		const after = value.slice(to)
		// The name comes right after the colon of a keyword. Elsewhere a line break gets the
		// space too, or the caret would land on the next line.
		const isKeyword = kind.value === 'keyword'
		const spacer = isKeyword || after.startsWith(' ') ? '' : ' '
		options.setText(value.slice(0, from) + insertion + spacer + after)
		const position = from + insertion.length + (isKeyword ? 0 : 1)
		nextTick(() => setCaret(position))
	}

	function select(index = selectedIndex.value) {
		const item = items.value[index]
		if (!token.value || !item || item.disabled) {
			return false
		}
		replaceRange(token.value.from, token.value.to, formatTokenValue(token.value, item.value))
		return true
	}

	/** Whether the token already reads as the item would put it; quick add matches names in any case. */
	function isAlreadyTyped(index = selectedIndex.value) {
		const item = items.value[index]
		if (!token.value || !item) return false
		const typed = text.value.slice(token.value.from, token.value.to)
		return formatTokenValue(token.value, item.value).toLowerCase() === typed.toLowerCase()
	}

	function move(step: number) {
		const count = items.value.length
		for (let i = 1; i <= count; i++) {
			const next = (selectedIndex.value + step * i + count * i) % count
			if (!items.value[next].disabled) {
				selectedIndex.value = next
				navigated.value = true
				return
			}
		}
	}

	function hasChosen() {
		if (navigated.value) return true
		const query = token.value?.query ?? ''
		// After a space the name may just as well be over, and the title go on.
		return query !== '' && !(isLoose.value && query.endsWith(' '))
	}
	/** Whether Enter would put the highlighted row into the text. */
	const enterPicks = computed(() => !isPassive.value && hasChosen())

	function close() {
		dismissed.value = tokenKey.value
	}

	/** Inserts `value` at the caret with a space before it, leaving the caret right after it. */
	function insert(value: string) {
		const position = caret.value ?? text.value.length
		const before = text.value.slice(0, position)
		const spacer = before === '' || /\s$/.test(before) ? '' : ' '
		options.setText(before + spacer + value + text.value.slice(position))
		nextTick(() => setCaret(position + spacer.length + value.length))
	}

	let swallowKeyup: string | null = null

	function onKeydown(event: KeyboardEvent) {
		if (event.target !== options.field.value || !isOpen.value || event.isComposing) {
			return
		}
		const plain = !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey
		let handled = false
		switch (event.key) {
			case 'ArrowDown':
			case 'ArrowUp':
				if (plain) {
					move(event.key === 'ArrowDown' ? 1 : -1)
					handled = true
				}
				break
			case 'Enter':
				// A finished token leaves Enter to the field, which creates the task. So
				// does a prefix with nothing after it, which may be meant as a plain
				// character: the list opened by itself and nothing in it was chosen.
				handled = plain && !isPassive.value && !isAlreadyTyped() && hasChosen() && select()
				break
			case 'Tab':
				handled = plain && select()
				break
			case 'Escape':
				close()
				handled = true
				break
		}
		if (handled) {
			event.preventDefault()
			event.stopPropagation()
			swallowKeyup = event.key
		}
	}

	function onKeyup(event: KeyboardEvent) {
		if (swallowKeyup !== null && event.key === swallowKeyup) {
			swallowKeyup = null
			event.preventDefault()
			event.stopPropagation()
		}
	}

	const keyTarget = computed(() => options.keyTarget?.value ?? options.field.value?.parentElement ?? null)
	useEventListener(keyTarget, 'keydown', onKeydown, {capture: true})
	useEventListener(keyTarget, 'keyup', onKeyup, {capture: true})

	return {
		listId,
		optionId: (index: number) => `${listId}-${index}`,
		caret,
		token,
		kind,
		items,
		isOpen,
		isPassive,
		enterPicks,
		selectedIndex,
		select,
		close,
		insert,
		readCaret,
	}
}
