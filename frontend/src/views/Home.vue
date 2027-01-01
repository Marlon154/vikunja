<template>
	<div class="home-dashboard">
		<header class="dashboard-header">
			<div class="dashboard-greeting">
				<p class="dashboard-date">
					{{ todayLabel }}
				</p>
				<h1 v-if="salutation">
					{{ salutation }}
				</h1>
				<p
					v-cy="'dashboardSummary'"
					class="dashboard-summary"
				>
					<template v-if="summary.length > 0">
						<template
							v-for="(part, index) in summary"
							:key="part.key"
						>
							<span
								v-if="index > 0"
								aria-hidden="true"
							> · </span>
							<strong
								v-if="part.tone"
								:class="`is-${part.tone}`"
							>{{ part.text }}</strong>
							<span v-else>{{ part.text }}</span>
						</template>
					</template>
					<template v-else>
						{{ $t('home.dashboard.nothingToday') }}
					</template>
				</p>
				<p
					v-if="focus.filterProject.value"
					class="dashboard-scope"
				>
					{{ $t('home.dashboard.filterScope', {filter: focus.filterProject.value.title}) }}
					<RouterLink :to="{name: 'user.settings.general'}">
						{{ $t('home.dashboard.changeFilterScope') }}
					</RouterLink>
				</p>
			</div>
			<div class="dashboard-actions">
				<AddTask
					class="dashboard-add"
					@tasksAdded="onTasksAdded"
				/>
				<QuickTimers />
			</div>
		</header>

		<Message
			v-if="deletionScheduledAt !== null"
			variant="danger"
		>
			{{
				$t('user.deletion.scheduled', {
					date: formatDisplayDate(deletionScheduledAt),
					dateSince: formatDateSince(deletionScheduledAt),
				})
			}}
			<RouterLink :to="{name: 'user.settings.deletion'}">
				{{ $t('user.deletion.scheduledCancel') }}
			</RouterLink>
		</Message>
		<ImportHint v-if="!focus.isLoading.value" />

		<div
			class="dashboard-tabs"
			role="tablist"
			:aria-label="$t('home.dashboard.views')"
		>
			<button
				v-for="tab in DASHBOARD_VIEWS"
				:id="`dashboard-tab-${tab}`"
				:key="tab"
				:ref="el => setTabButton(tab, el)"
				type="button"
				role="tab"
				class="dashboard-tab"
				:class="{'is-active': view === tab}"
				:aria-selected="view === tab"
				:tabindex="view === tab ? 0 : -1"
				aria-controls="dashboard-panel"
				@click="view = tab"
				@keydown.left.prevent="moveTab(-1)"
				@keydown.right.prevent="moveTab(1)"
			>
				{{ $t(TAB_LABELS[tab]) }}
			</button>
		</div>

		<div
			id="dashboard-panel"
			role="tabpanel"
			:aria-labelledby="`dashboard-tab-${view}`"
		>
			<HomeFocus
				v-if="view === 'focus'"
				:focus="focus"
				:now="now"
				@showAll="view = 'all'"
			/>
			<HomeDayPlan
				v-else-if="view === 'plan'"
				:now="now"
			/>
			<ShowTasks
				v-else-if="projectList.hasProjects"
				:key="showTasksKey"
				:label-ids="labelIds"
				class="show-tasks"
				@clearLabelFilter="handleClearLabelFilter"
			/>
		</div>
	</div>
</template>

<script lang="ts" setup>
import {ref, computed, watch, watchEffect} from 'vue'
import {useRoute, useRouter} from 'vue-router'
import {useI18n} from 'vue-i18n'
import {useIntervalFn, useNow, useStorage} from '@vueuse/core'
import {useQueryClient} from '@tanstack/vue-query'

import Message from '@/components/misc/Message.vue'
import ShowTasks from '@/views/tasks/ShowTasks.vue'
import AddTask from '@/components/tasks/AddTask.vue'
import QuickTimers from '@/components/time-tracking/QuickTimers.vue'
import ImportHint from '@/components/home/ImportHint.vue'
import HomeFocus from '@/views/home/HomeFocus.vue'
import HomeDayPlan from '@/views/home/HomeDayPlan.vue'

import {taskKeys} from '@/client/queries/tasks'
import {parseDateOrNull} from '@/helpers/parseDateOrNull'
import {parseQuickAddPrefill, QUICK_ADD_PREFILL_PARAMS} from '@/helpers/quickAddPrefill'
import {formatDate, formatDateSince, formatDisplayDate} from '@/helpers/time/formatDate'
import {formatDuration} from '@/helpers/time/taskDuration'
import {setTitle} from '@/helpers/setTitle'
import {useDaytimeSalutation} from '@/composables/useDaytimeSalutation'
import {useFocusTasks} from '@/views/home/helpers/useFocusTasks'

import {useProjects} from '@/composables/useProjects'
import {useAuthStore} from '@/stores/auth'
import {useBaseStore} from '@/stores/base'

const DASHBOARD_VIEWS = ['focus', 'plan', 'all'] as const
type DashboardView = typeof DASHBOARD_VIEWS[number]
const TAB_LABELS: Record<DashboardView, string> = {
	focus: 'home.dashboard.focus',
	plan: 'home.dashboard.dayPlan',
	all: 'home.dashboard.allTasks',
}

const {t} = useI18n({useScope: 'global'})
const now = useNow({scheduler: cb => useIntervalFn(cb, 60_000)})
const salutation = useDaytimeSalutation(now)

const authStore = useAuthStore()
const projectList = useProjects()
const route = useRoute()
const router = useRouter()
const baseStore = useBaseStore()
const queryClient = useQueryClient()

watch(() => route.query, query => {
	const prefill = parseQuickAddPrefill(query)
	if (prefill === null) {
		return
	}
	baseStore.setQuickActionsActive(true, prefill)
	// Stripped so a reload doesn't open the dialog again.
	const rest = {...query}
	QUICK_ADD_PREFILL_PARAMS.forEach(param => delete rest[param])
	router.replace({name: 'home', query: rest})
}, {immediate: true})

const deletionScheduledAt = computed(() => parseDateOrNull(authStore.info?.deletion_scheduled_at))

// Extract label IDs from query parameter
const labelIds = computed(() => {
	const labelsParam = route.query.labels
	if (!labelsParam) {
		return undefined
	}
	return Array.isArray(labelsParam) ? labelsParam.filter((id): id is string => id !== null) : [labelsParam]
})

const storedView = useStorage<DashboardView>('home-dashboard-view', 'focus')
if (!DASHBOARD_VIEWS.includes(storedView.value)) {
	storedView.value = 'focus'
}
// A label filter in the link is for the full task list.
watch(labelIds, ids => {
	if (ids) {
		storedView.value = 'all'
	}
}, {immediate: true})
const view = computed<DashboardView>({
	get: () => storedView.value,
	set: value => storedView.value = value,
})

const tabButtons: Partial<Record<DashboardView, HTMLButtonElement>> = {}

function setTabButton(tab: DashboardView, el: unknown) {
	if (el instanceof HTMLButtonElement) {
		tabButtons[tab] = el
	}
}

function moveTab(direction: 1 | -1) {
	const index = DASHBOARD_VIEWS.indexOf(view.value)
	const next = DASHBOARD_VIEWS[(index + direction + DASHBOARD_VIEWS.length) % DASHBOARD_VIEWS.length]
	view.value = next
	tabButtons[next]?.focus()
}

const focus = useFocusTasks(now)

const todayLabel = computed(() => formatDate(now.value, 'dddd, LL'))

const summary = computed(() => {
	const open = focus.needsNow.value.filter(ranked => !ranked.task.done)
	const overdue = open.filter(ranked => ranked.importance.reasons.some(reason => reason.kind === 'overdue')).length
	const dueToday = open.filter(ranked => ranked.importance.reasons.some(reason => reason.kind === 'dueToday')).length
	const work = open.reduce((sum, ranked) => sum + ranked.task.duration, 0)
	const done = focus.doneToday.value.length
	const parts: Array<{key: string, text: string, tone?: 'danger' | 'warning'}> = []
	if (overdue > 0) {
		parts.push({key: 'overdue', text: t('home.dashboard.overdue', overdue), tone: 'danger'})
	}
	if (dueToday > 0) {
		parts.push({key: 'dueToday', text: t('home.dashboard.dueToday', dueToday), tone: 'warning'})
	}
	if (work > 0) {
		parts.push({key: 'work', text: t('home.dashboard.work', {duration: formatDuration(work)})})
	}
	if (done > 0) {
		parts.push({key: 'done', text: t('home.dashboard.doneToday', done)})
	}
	return parts
})

// ShowTasks keeps its own query; remounting it picks up the new tasks.
const showTasksKey = ref(0)

function onTasksAdded() {
	showTasksKey.value++
	queryClient.invalidateQueries({queryKey: taskKeys.allLists})
	queryClient.invalidateQueries({queryKey: taskKeys.lists})
}

function handleClearLabelFilter() {
	const query = {...route.query}
	delete query.labels
	router.push({
		name: route.name as string,
		query,
	})
}

// ShowTasks sets its own title.
watchEffect(() => {
	if (view.value !== 'all') {
		setTitle(t(TAB_LABELS[view.value]))
	}
})
</script>

<style scoped lang="scss">
.home-dashboard {
	display: flex;
	flex-direction: column;
	gap: 1.25rem;
	max-inline-size: 75rem;
	margin-inline: auto;
}

.dashboard-header {
	display: flex;
	flex-wrap: wrap;
	align-items: flex-end;
	justify-content: space-between;
	gap: 1rem 2rem;
}

.dashboard-greeting {
	flex: 1 1 24rem;
	min-inline-size: 0;

	h1 {
		margin: .15rem 0 .4rem;
		font-size: 2rem;
		font-weight: 700;
		color: var(--text-strong);
	}
}

.dashboard-date {
	margin: 0;
	font-size: .9rem;
	font-weight: 600;
	color: var(--text-light);
}

.dashboard-summary {
	margin: 0;
	font-size: 1.05rem;

	.is-danger {
		color: var(--danger-text);
	}

	.is-warning {
		color: var(--warning-text);
	}
}

.dashboard-scope {
	margin: .35rem 0 0;
	font-size: .85rem;
	color: var(--text-light);
}

.dashboard-actions {
	flex: 1 1 22rem;
	min-inline-size: 0;
	display: flex;
	flex-direction: column;
	gap: .75rem;
}

.dashboard-add {
	margin-block-end: 0;
}

.dashboard-tabs {
	display: flex;
	gap: .25rem;
	border-block-end: 1px solid var(--grey-200);
	overflow-x: auto;
}

.dashboard-tab {
	min-block-size: 2.75rem;
	padding: 0 1rem;
	border: 0;
	border-block-end: 3px solid transparent;
	background: none;
	font: inherit;
	font-weight: 600;
	color: var(--text-light);
	white-space: nowrap;
	cursor: pointer;

	&:hover {
		color: var(--text-strong);
	}

	&.is-active {
		color: var(--primary);
		border-block-end-color: var(--primary);
	}
}

.show-tasks {
	max-inline-size: none;
}
</style>
