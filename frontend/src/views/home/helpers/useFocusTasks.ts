import {computed, type Ref} from 'vue'
import {useQuery} from '@tanstack/vue-query'
import dayjs from 'dayjs'

import {allTasksQuery, tasksQuery, type TaskFilterParams, type TaskResponse} from '@/client/queries/tasks'
import {useUpdateTaskMutation} from '@/client/queries/taskMutations'
import {useAuthStore} from '@/stores/auth'
import {useProjects} from '@/composables/useProjects'
import {parseDateOrNull} from '@/helpers/parseDateOrNull'
import {useQuickDoneToggle} from '@/views/planner/helpers/useQuickDoneToggle'
import {IMPORTANCE_TIER, groupByDay, rankByImportance} from './importance'

// How many days "coming up" looks ahead, from tomorrow on.
export const UPCOMING_DAYS = 7

/**
 * The tasks the Focus dashboard shows: what has to happen today, ranked, what is due or planned in the
 * coming days, what was finished today and how many open tasks are left besides. Scoped to the
 * saved filter the user picked for the overview page, if any.
 */
export function useFocusTasks(now: Ref<Date>) {
	const authStore = useAuthStore()
	const projectList = useProjects()

	const filterId = computed(() => authStore.settings?.frontend_settings?.filter_id_used_on_overview)
	const project = computed(() => filterId.value && projectList.projects[filterId.value] !== undefined
		? filterId.value
		: null)
	const filterProject = computed(() => project.value === null ? null : projectList.projects[project.value])

	// Instants, not dates: a bare date would be read in the account's time zone, while the
	// dashboard judges "today" by this browser's day, as the planner does. With only instants
	// in the filters no time zone is sent, so the keys don't change when the account loads one.
	const bounds = computed(() => {
		const today = dayjs(now.value).startOf('day')
		return {
			today: today.toISOString(),
			tomorrow: today.add(1, 'day').toISOString(),
			upcomingEnd: today.add(UPCOMING_DAYS + 1, 'day').toISOString(),
		}
	})
	const enabled = computed(() => authStore.authenticated)

	function params(filter: string, extra: Partial<TaskFilterParams> = {}): TaskFilterParams {
		return {
			filter,
			filter_include_nulls: false,
			q: '',
			sort_by: ['due_date', 'id'],
			order_by: ['asc', 'desc'],
			...extra,
		}
	}

	const todayQuery = useQuery(computed(() => ({
		...allTasksQuery({
			project: project.value,
			params: params(
				'done = false && (' +
				`due_date < "${bounds.value.tomorrow}" || ` +
				'priority >= 5 || ' +
				// A plan that passed; those which still go on are left out below.
				`end_date <= "${bounds.value.today}" || start_date < "${bounds.value.today}" || ` +
				`(start_date >= "${bounds.value.today}" && start_date < "${bounds.value.tomorrow}")` +
				')',
			),
		}),
		enabled: enabled.value,
	})))

	const upcomingQuery = useQuery(computed(() => ({
		...allTasksQuery({
			project: project.value,
			params: params(
				'done = false && (' +
				`(due_date >= "${bounds.value.tomorrow}" && due_date < "${bounds.value.upcomingEnd}") || ` +
				`(start_date >= "${bounds.value.tomorrow}" && start_date < "${bounds.value.upcomingEnd}")` +
				')',
			),
		}),
		enabled: enabled.value,
	})))

	const doneTodayQuery = useQuery(computed(() => ({
		...allTasksQuery({
			project: project.value,
			params: params(`done = true && done_at >= "${bounds.value.today}"`),
		}),
		enabled: enabled.value,
	})))

	// Only the total is needed.
	const openQuery = useQuery(computed(() => ({
		...tasksQuery({
			project: project.value,
			params: params('done = false', {per_page: 1}),
		}),
		enabled: enabled.value,
	})))

	const {toggleDone, isLingering} = useQuickDoneToggle(useUpdateTaskMutation(true))

	// The open lists don't hold a task from the done list, so it would be missing until they are
	// fetched again.
	async function reopen(task: TaskResponse) {
		await toggleDone(task)
		await Promise.all([todayQuery, upcomingQuery, doneTodayQuery, openQuery].map(query => query.refetch()))
	}

	function isShown(task: TaskResponse): boolean {
		return !task.done || isLingering(task.id)
	}

	const needsNow = computed(() => rankByImportance((todayQuery.data.value ?? []).filter(isShown), now.value)
		.filter(ranked => ranked.importance.tier <= IMPORTANCE_TIER.TODAY))

	const needsNowIds = computed(() => new Set(needsNow.value.map(ranked => ranked.task.id)))

	const upcoming = computed(() => groupByDay(
		(upcomingQuery.data.value ?? []).filter(task => isShown(task) && !needsNowIds.value.has(task.id)),
		now.value,
		UPCOMING_DAYS,
	))

	// A task marked done here stays in the cached lists with done set until they refetch, and one
	// opened again stays in the done list without it.
	const doneToday = computed(() => {
		const done = new Map<number, TaskResponse>()
		for (const list of [todayQuery.data.value, upcomingQuery.data.value, doneTodayQuery.data.value]) {
			for (const task of list ?? []) {
				if (task.done) {
					done.set(task.id, task)
				}
			}
		}
		const doneAt = (task: TaskResponse) => parseDateOrNull(task.done_at)?.getTime() ?? Number.MAX_SAFE_INTEGER
		return [...done.values()].sort((a, b) => doneAt(b) - doneAt(a))
	})

	const laterCount = computed(() => {
		const shown = [...needsNow.value, ...upcoming.value.flatMap(({tasks}) => tasks)]
			.filter(({task}) => !task.done)
		return Math.max((openQuery.data.value?.total ?? 0) - shown.length, 0)
	})

	const isLoading = computed(() => todayQuery.isPending.value || upcomingQuery.isPending.value)
	const isFetching = computed(() => todayQuery.isFetching.value
		|| upcomingQuery.isFetching.value
		|| doneTodayQuery.isFetching.value)
	const loadError = computed(() => todayQuery.isError.value || upcomingQuery.isError.value)

	return {
		filterProject,
		needsNow,
		upcoming,
		doneToday,
		laterCount,
		isLoading,
		isFetching,
		loadError,
		toggleDone,
		reopen,
		isLingering,
	}
}
