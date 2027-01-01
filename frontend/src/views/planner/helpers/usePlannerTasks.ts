import {computed, watch, type Ref} from 'vue'
import {useQuery, useQueryClient} from '@tanstack/vue-query'
import dayjs from 'dayjs'

import {allTasksQuery, taskKeys, type TaskFilterParams, type TaskResponse, type TaskScope} from '@/client/queries/tasks'
import type {Task} from '@/client/generated'
import {useUpdateTaskMutation} from '@/client/queries/taskMutations'

import {useAuthStore} from '@/stores/auth'
import {parseDateOrNull} from '@/helpers/parseDateOrNull'
import {deadlineForPlan, isOverdue, isPlanMissed, planEndsAfterDeadline, plannedUntil} from '@/helpers/taskDates'
import {success, type Action} from '@/message'
import {i18n} from '@/i18n'
import {useGlobalNow} from '@/composables/useGlobalNow'
import {useQuickDoneToggle} from './useQuickDoneToggle'
import {busyTasksFrom} from './plannerAccess'
import {
	DEFAULT_PLANNER_SIDEBAR_SORT,
	PLANNER_SIDEBAR_SORTS,
	type PlannerSidebarSort,
} from '@/helpers/plannerSettings'

export interface PlannerRange {
	from: Date
	to: Date
}

// The sorts are planner settings; kept importable from here for the planner's own modules.
export {DEFAULT_PLANNER_SIDEBAR_SORT, PLANNER_SIDEBAR_SORTS, type PlannerSidebarSort}

export {QUICK_DONE_LINGER_MS} from './useQuickDoneToggle'

// Dates reach the planner as `Date`s from drag gestures; null clears the field.
export interface PlannerTaskDates {
	id: number
	start_date?: Date | null
	end_date?: Date | null
	due_date?: Date | null
	// Seconds. Sent along when a gesture changes how much time the task takes up.
	duration?: number
}

interface SavedChange {
	undo: Task & {id: number}
	after: Task & {id: number}
}

type SortableSidebarSort = Exclude<PlannerSidebarSort, 'none' | 'random'>

function createdAt(task: TaskResponse): number {
	return parseDateOrNull(task.created)?.getTime() ?? 0
}

// Mirrors the server's `sort_by=[field, id]` ordering. Sorting client-side
// means switching the sort doesn't refetch the whole unscheduled list.
const SIDEBAR_COMPARATORS: Record<SortableSidebarSort, (a: TaskResponse, b: TaskResponse) => number> = {
	'priority:desc': (a, b) => b.priority - a.priority,
	'priority:asc': (a, b) => a.priority - b.priority,
	'title:asc': (a, b) => a.title.localeCompare(b.title),
	'title:desc': (a, b) => b.title.localeCompare(a.title),
	'created:desc': (a, b) => createdAt(b) - createdAt(a),
	'created:asc': (a, b) => createdAt(a) - createdAt(b),
	'percent_done:desc': (a, b) => b.percent_done - a.percent_done,
	'percent_done:asc': (a, b) => a.percent_done - b.percent_done,
	'duration:desc': (a, b) => b.duration - a.duration,
	'duration:asc': (a, b) => a.duration - b.duration,
}

function hasPlan(task: TaskResponse): boolean {
	return Boolean(parseDateOrNull(task.start_date) ?? parseDateOrNull(task.end_date))
}

function hasAnyDate(task: TaskResponse): boolean {
	return hasPlan(task) || parseDateOrNull(task.due_date) !== null
}

// The api clears a date when it is sent empty (taskWriteBody maps '' to the
// api's zero date); an omitted field is left untouched by the patch.
const SAVED_TOAST_ID = 7_526_637

function dateForApi(date: Date | null): string {
	return date === null ? '' : date.toISOString()
}

/**
 * The instants the grid's tasks are fetched between. The grid lays its days out
 * in this browser's time zone, so the bounds are that zone's midnights sent as
 * full timestamps: a bare date would be read in the account's time zone, and
 * where the two differ the fetch would miss hours at one edge of the view.
 *
 * `from` reaches a day before the visible range. The api's comparison drops a
 * value sitting exactly on the bound, so the first day's midnight has to be
 * strictly inside; the day layout discards whatever falls outside the visible
 * days.
 */
export function plannerFetchBounds(range: PlannerRange): {from: string, to: string} {
	return {
		from: dayjs(range.from).startOf('day').subtract(1, 'day').toISOString(),
		to: dayjs(range.to).startOf('day').add(1, 'day').toISOString(),
	}
}

/**
 * The tasks of one project view, as the planner asks for them: the view's tasks endpoint, which
 * applies the view's own filter on top of the planner's.
 */
export interface PlannerTaskScope {
	project: number
	view: number
	// The view or the user asked for the tasks of the projects below this one too.
	includeSubprojects: boolean
}

/** Where a planner list is fetched from: all tasks, or the view's. */
export function plannerTaskScope(scope: PlannerTaskScope | null, params: TaskFilterParams): TaskScope {
	if (!scope) {
		return {params}
	}
	return {
		project: scope.project,
		view: scope.view,
		params: scope.includeSubprojects ? {...params, include_subprojects: true} : params,
	}
}

/**
 * The grid's fetch: every task with a date in the range, and every repeating task that may
 * project an occurrence into it.
 */
export function plannerGridParams(range: PlannerRange, timezone: string | undefined): TaskFilterParams {
	const {from, to} = plannerFetchBounds(range)
	return {
		sort_by: ['start_date', 'id'],
		order_by: ['asc', 'desc'],
		// Last clauses: recurring tasks whose stored dates are before the window
		// still project occurrences into it (expandOccurrences walks forward),
		// so fetch any repeater with a date on/before the range end, whichever
		// of its dates it has. Every repeating task has a repeat_unit;
		// repeat_after is 0 for monthly ones.
		filter: '(' +
			`(start_date >= "${from}" && start_date <= "${to}") || ` +
			`(end_date >= "${from}" && end_date <= "${to}") || ` +
			`(due_date >= "${from}" && due_date <= "${to}") || ` +
			`(start_date <= "${from}" && end_date >= "${to}") || ` +
			`(start_date <= "${to}" && repeat_unit != "") || ` +
			`(end_date <= "${to}" && repeat_unit != "") || ` +
			`(due_date <= "${to}" && repeat_unit != "")` +
			')',
		filter_include_nulls: false,
		filter_timezone: timezone,
		q: '',
		expand: ['subtasks'],
	}
}

export interface PlannerTaskOptions {
	// The project view the planner shows; null or left out for all tasks.
	scope?: Ref<PlannerTaskScope | null>
	// Busy time, in a project view: the projects whose tasks are the view's own and never
	// busy. Null while busy time is off.
	busyOwnProjects?: Ref<ReadonlySet<number> | null>
}

export function usePlannerTasks(
	range: Ref<PlannerRange>,
	sidebarFilter: Ref<TaskFilterParams>,
	sidebarSort: Ref<PlannerSidebarSort>,
	overdueEnabled: Ref<boolean>,
	options: PlannerTaskOptions = {},
) {
	const authStore = useAuthStore()
	const queryClient = useQueryClient()
	const timezone = computed(() => authStore.settings.timezone)
	const scope = computed(() => options.scope?.value ?? null)

	const gridQuery = useQuery(computed(() =>
		allTasksQuery(plannerTaskScope(scope.value, plannerGridParams(range.value, timezone.value))),
	))

	// The same fetch as the planner page's grid, so the two share their cache.
	const busyOwnProjects = computed(() => scope.value ? options.busyOwnProjects?.value ?? null : null)
	const busyQuery = useQuery(computed(() => ({
		...allTasksQuery(plannerTaskScope(null, plannerGridParams(range.value, timezone.value))),
		enabled: busyOwnProjects.value !== null,
	})))

	const sidebarQuery = useQuery(computed(() => {
		// Combine the user's filter (already API-form from the Filters component)
		// with done=false. The filter grammar can't express "date is null", so the
		// unscheduled partition below keeps only tasks lacking a start and end.
		const userFilter = sidebarFilter.value.filter?.trim()
		const filter = userFilter ? `(${userFilter}) && done = false` : 'done = false'

		return allTasksQuery(plannerTaskScope(scope.value, {
			filter,
			// The sidebar's own null-date filtering happens client-side, so
			// include_nulls stays the user's choice from the filter popup — the
			// backend applies it to every condition of their filter.
			filter_include_nulls: sidebarFilter.value.filter_include_nulls ?? false,
			filter_timezone: timezone.value,
			q: sidebarFilter.value.q ?? '',
			expand: ['subtasks'],
		}))
	}))

	const {now} = useGlobalNow()

	const overdueQuery = useQuery(computed(() => {
		// Superset fetch: any not-done task due until the end of today or with a
		// plan that began or ended before today. What is overdue or missed, the
		// helpers below decide client-side, as the filter grammar can't express it.
		// Instants, not dates: a bare date would be read in the account's time
		// zone, while the helpers judge by this browser's day.
		const today = dayjs(now.value).startOf('day')
		const tomorrow = today.add(1, 'day').toISOString()
		const cutoff = today.toISOString()
		return {
			...allTasksQuery(plannerTaskScope(scope.value, {
				filter: `(due_date < "${tomorrow}" || end_date <= "${cutoff}" || start_date < "${cutoff}") && done = false`,
				filter_include_nulls: false,
				filter_timezone: timezone.value,
				q: '',
				expand: ['subtasks'],
			})),
			enabled: overdueEnabled.value,
		}
	}))

	// The shared mutation applies the change to every cached list up front and
	// rolls it back (with an error toast) if the request fails.
	const updateMutation = useUpdateTaskMutation(true)

	const {toggleDone, isLingering} = useQuickDoneToggle(updateMutation)

	// One pool for all three lists. The query cache patches an edited task inside
	// whichever list already holds it (replaceTaskEverywhere) but never moves it
	// between them, so partitioning the union client-side is what re-files a task
	// when an edit elsewhere adds or clears its dates.
	const tasksById = computed(() => {
		const map = new Map<TaskResponse['id'], TaskResponse>()
		for (const list of [gridQuery.data.value, sidebarQuery.data.value, overdueQuery.data.value]) {
			for (const task of list ?? []) {
				map.set(task.id, task)
			}
		}
		return map
	})

	const gridTasks = computed(() => {
		const map = new Map<TaskResponse['id'], TaskResponse>()
		for (const task of tasksById.value.values()) {
			if (hasAnyDate(task)) {
				map.set(task.id, task)
			}
		}
		return map
	})

	// 'random' keys each task once so the order is stable across recomputes and
	// a newly added task gets a slot without reshuffling the rest; re-selecting
	// 'random' clears the keys for a fresh shuffle.
	const randomKeys = new Map<TaskResponse['id'], number>()
	watch(sidebarSort, sort => {
		if (sort === 'random') {
			randomKeys.clear()
		}
	})

	function randomKey(id: TaskResponse['id']): number {
		let key = randomKeys.get(id)
		if (key === undefined) {
			key = Math.random()
			randomKeys.set(id, key)
		}
		return key
	}

	// Unscheduled = no start and no end. A task with only a due date is listed here too, besides
	// its deadline in the all-day row, but the grid's fetch has such tasks the sidebar's filter
	// leaves out. A task in the overdue list is not listed twice.
	const unscheduledTasks = computed(() => {
		const filtered = new Set(sidebarQuery.data.value?.map(({id}) => id))
		const overdue = new Set(overdueTasks.value.map(({id}) => id))
		return [...tasksById.value.values()].filter(task => (!task.done || isLingering(task.id))
			&& !hasPlan(task)
			&& !overdue.has(task.id)
			&& (filtered.has(task.id) || !hasAnyDate(task)))
	})

	const sidebarTasks = computed<TaskResponse[]>(() => {
		// Guard against a stale/garbage stored value.
		const sort = PLANNER_SIDEBAR_SORTS.includes(sidebarSort.value) ? sidebarSort.value : DEFAULT_PLANNER_SIDEBAR_SORT
		if (sort === 'none') {
			return unscheduledTasks.value
		}
		if (sort === 'random') {
			return [...unscheduledTasks.value].sort((a, b) => randomKey(a.id) - randomKey(b.id))
		}
		const compare = SIDEBAR_COMPARATORS[sort]
		// id desc as the final tiebreaker so the chosen column drives the order.
		return [...unscheduledTasks.value].sort((a, b) => compare(a, b) || b.id - a.id)
	})

	// Additive listings of grid tasks, not an alternative to being on the grid.
	// A task is in one of them only: a deadline that passed matters more than a plan that did.
	const pastTasks = computed(() => {
		const overdue: TaskResponse[] = []
		const missed: TaskResponse[] = []
		if (overdueEnabled.value) {
			for (const task of tasksById.value.values()) {
				const open = isLingering(task.id) ? {...task, done: false} : task
				if (isOverdue(open, now.value)) {
					overdue.push(task)
				} else if (isPlanMissed(open, now.value)) {
					missed.push(task)
				}
			}
		}
		const time = (date: Date | null) => date?.getTime() ?? 0
		return {
			overdue: overdue.sort((a, b) => time(parseDateOrNull(a.due_date)) - time(parseDateOrNull(b.due_date))),
			missed: missed.sort((a, b) => time(plannedUntil(a)) - time(plannedUntil(b))),
		}
	})
	const overdueTasks = computed(() => pastTasks.value.overdue)
	const missedPlanTasks = computed(() => pastTasks.value.missed)

	// Busy time: the user's other scheduled tasks, drawn read-only next to the view's own.
	const busyTasks = computed<TaskResponse[]>(() => {
		const projectIds = busyOwnProjects.value
		if (projectIds === null) {
			return []
		}
		return busyTasksFrom(busyQuery.data.value ?? [], {taskIds: new Set(tasksById.value.keys()), projectIds})
	})

	const isLoading = computed(() =>
		gridQuery.isFetching.value || sidebarQuery.isFetching.value || overdueQuery.isFetching.value
		|| busyQuery.isFetching.value,
	)
	const loadError = computed(() =>
		gridQuery.isError.value || sidebarQuery.isError.value || overdueQuery.isError.value
		|| busyQuery.isError.value,
	)

	// `undo` puts back exactly the fields the change sets.
	function changeAndUndo({id, duration, ...dates}: PlannerTaskDates, before?: TaskResponse) {
		// Only send the fields the caller actually set: the optimistic update
		// merges this object over the cached task, and a key present as undefined
		// would blank that date until the server response restored it.
		const payload: Task & {id: number} = {id}
		const undo: Task & {id: number} = {id}
		for (const field of ['start_date', 'end_date', 'due_date'] as const) {
			const date = dates[field]
			if (date !== undefined) {
				payload[field] = dateForApi(date)
				undo[field] = before?.[field] ?? ''
			}
		}
		if (duration !== undefined) {
			payload.duration = duration
			undo.duration = before?.duration ?? 0
		}
		return {
			payload,
			undo,
		}
	}

	// One toast for the planner's saves: a run of drags would otherwise stack one per drag,
	// each staying for as long as its undo is on offer.
	function notifySaved(message: string, changes: SavedChange[]) {
		const actions: Action[] = []
		if (changes.length > 0) {
			actions.push({
				title: i18n.global.t('task.undo'),
				callback: () => changes.forEach(({undo}) => updateMutation.mutate(undo)),
			})
		}
		if (changes.some(({after}) => planEndsAfterDeadline(after))) {
			actions.push({
				title: i18n.global.t('planner.moveDeadline'),
				callback: () => moveDeadlines(changes),
			})
		}
		success({message}, actions, {id: SAVED_TOAST_ID})
	}

	// Planning never moves a deadline by itself. The undo of this takes back the plan as well,
	// as its toast takes the place of the one which offered that.
	async function moveDeadlines(changes: SavedChange[]) {
		const moved: SavedChange[] = []
		try {
			for (const {undo, after} of changes) {
				const deadline = planEndsAfterDeadline(after) ? deadlineForPlan(after) : null
				if (deadline === null) {
					moved.push({undo, after})
					continue
				}
				const due_date = dateForApi(deadline)
				await updateMutation.mutateAsync({id: after.id, due_date})
				moved.push({
					undo: {...undo, due_date: after.due_date ?? ''},
					after: {...after, due_date},
				})
			}
		} catch {
			// The shared mutation already rolled back and reported the error.
			return
		}
		notifySaved(i18n.global.t('planner.saved'), moved)
	}

	// `before` is the task as it was, when the planner knows it: the save can then be undone.
	async function patchDates(dates: PlannerTaskDates, before?: TaskResponse) {
		const {payload, undo} = changeAndUndo(dates, before)
		try {
			await updateMutation.mutateAsync(payload)
		} catch {
			// The shared mutation already rolled back and reported the error.
			return
		}
		const changes = before ? [{undo, after: {...before, ...payload}}] : []
		const isLate = changes.some(({after}) => planEndsAfterDeadline(after))
		notifySaved(i18n.global.t(isLate ? 'planner.savedAfterDeadline' : 'planner.saved'), changes)
	}

	async function updateTask(dates: PlannerTaskDates, known?: TaskResponse) {
		const before = tasksById.value.get(dates.id) ?? known
		if (!before) {
			return
		}
		await patchDates(dates, {...before})
	}

	/** Saves several tasks as one step, with one undo for all of them. */
	async function updateTasks(changes: {task: TaskResponse, dates: Omit<PlannerTaskDates, 'id'>}[]) {
		const saved: SavedChange[] = []
		try {
			for (const {task, dates} of changes) {
				const {payload, undo} = changeAndUndo({...dates, id: task.id}, {...task})
				await updateMutation.mutateAsync(payload)
				saved.push({undo, after: {...task, ...payload}})
			}
		} catch {
			// The shared mutation reported it; what was saved before can still be undone.
		}
		if (saved.length > 0) {
			notifySaved(i18n.global.t('planner.sequence.saved', {count: saved.length}, saved.length), saved)
		}
	}

	// Schedule a freshly created task (not in any planner list yet) into the
	// painted slot. Used by the create-by-gesture flow, where AddTask creates a
	// dateless task that we then place.
	async function scheduleTask(
		taskId: number,
		dates: {start_date: Date | null, end_date: Date | null, duration?: number},
	) {
		await patchDates({id: taskId, ...dates})
	}

	// Pull the lists back from the server — needed after creating tasks, which
	// no cached planner list contains yet.
	async function refresh() {
		await queryClient.invalidateQueries({queryKey: taskKeys.allLists, refetchType: 'active'})
	}

	return {
		tasksById,
		gridTasks,
		busyTasks,
		sidebarTasks,
		overdueTasks,
		missedPlanTasks,
		isLoading,
		loadError,
		updateTask,
		updateTasks,
		scheduleTask,
		toggleDone,
		isLingering,
		refresh,
	}
}
