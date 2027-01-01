<template>
	<div class="home-focus">
		<div class="focus-main">
			<Message
				v-if="focus.loadError.value"
				variant="danger"
			>
				{{ $t('planner.loadError') }}
			</Message>

			<section
				class="focus-card"
				aria-labelledby="focus-needs-now"
			>
				<header class="focus-card-header">
					<h2 id="focus-needs-now">
						{{ $t('home.focus.needsNow') }}
					</h2>
					<span class="focus-card-hint">{{ $t('home.focus.ranked') }}</span>
				</header>
				<div
					v-if="focus.isLoading.value"
					class="focus-loading is-loading"
				/>
				<p
					v-else-if="focus.needsNow.value.length === 0"
					class="focus-empty"
				>
					{{ $t('home.focus.nothingNow') }}
				</p>
				<ul
					v-else
					v-cy="'focusNeedsNow'"
					class="focus-list"
				>
					<FocusTaskRow
						v-for="ranked in shownNeedsNow"
						:key="ranked.task.id"
						:task="ranked.task"
						:reasons="ranked.importance.reasons.filter(reason => reason.kind !== 'dueSoon')"
						:leaving="ranked.task.done"
						@toggleDone="focus.toggleDone(ranked.task)"
					/>
				</ul>
				<footer
					v-if="hiddenNeedsNow > 0 || focus.doneToday.value.length > 0"
					class="focus-card-footer"
				>
					<span
						v-if="focus.doneToday.value.length > 0"
						class="focus-done"
					>
						<Icon icon="check" />
						{{ $t('home.dashboard.doneToday', focus.doneToday.value.length) }}
					</span>
					<BaseButton
						v-if="hiddenNeedsNow > 0"
						class="focus-link"
						@click="showAllNeedsNow = true"
					>
						{{ $t('home.focus.showMore', {count: hiddenNeedsNow}) }}
					</BaseButton>
					<BaseButton
						v-if="focus.doneToday.value.length > 0"
						class="focus-link"
						:aria-expanded="showDone"
						aria-controls="focus-done-list"
						@click="showDone = !showDone"
					>
						{{ showDone ? $t('home.focus.hideDone') : $t('planner.settings.showDone') }}
					</BaseButton>
				</footer>
				<ul
					v-if="focus.doneToday.value.length > 0"
					v-show="showDone"
					id="focus-done-list"
					v-cy="'focusDoneToday'"
					class="focus-list"
				>
					<FocusTaskRow
						v-for="task in focus.doneToday.value"
						:key="task.id"
						:task="task"
						:at="parseDateOrNull(task.done_at)"
						@toggleDone="focus.reopen(task)"
					/>
				</ul>
			</section>

			<section
				class="focus-card"
				aria-labelledby="focus-coming-up"
			>
				<header class="focus-card-header">
					<h2 id="focus-coming-up">
						{{ $t('home.focus.comingUp') }}
					</h2>
					<RouterLink
						:to="{name: 'planner.index'}"
						class="focus-link"
					>
						{{ $t('home.focus.openPlanner') }}
					</RouterLink>
				</header>
				<p
					v-if="!focus.isLoading.value && focus.upcoming.value.length === 0"
					class="focus-empty"
				>
					{{ $t('home.focus.nothingComingUp') }}
				</p>
				<template
					v-for="group in focus.upcoming.value"
					:key="group.day.getTime()"
				>
					<h3 class="focus-day">
						{{ dayLabel(group.day) }}
					</h3>
					<ul class="focus-list">
						<FocusTaskRow
							v-for="ranked in group.tasks"
							:key="ranked.task.id"
							:task="ranked.task"
							:reasons="upcomingReasons(ranked, group.day)"
							:at="isDueOn(ranked, group.day) ? timeOfDay(ranked.task.due_date) : null"
							:leaving="ranked.task.done"
							@toggleDone="focus.toggleDone(ranked.task)"
						/>
					</ul>
				</template>
				<footer
					v-if="focus.laterCount.value > 0"
					class="focus-card-footer"
				>
					<span>{{ $t('home.focus.later', focus.laterCount.value) }}</span>
					<BaseButton
						class="focus-link"
						@click="emit('showAll')"
					>
						{{ $t('home.focus.review') }}
					</BaseButton>
				</footer>
			</section>
		</div>

		<aside class="focus-aside">
			<section
				class="focus-card focus-day-card"
				aria-labelledby="focus-your-day"
			>
				<h2 id="focus-your-day">
					{{ $t('home.focus.yourDay') }}
				</h2>
				<p class="focus-day-left">
					<strong>{{ formatDuration(day.remainingSeconds) || '0m' }}</strong>
					{{ $t('home.focus.leftToday') }}
				</p>
				<div
					class="focus-day-bar"
					aria-hidden="true"
				>
					<span
						class="is-done"
						:style="{inlineSize: `${day.doneShare}%`}"
					/>
					<span
						class="is-left"
						:class="{'is-over': day.overSeconds > 0}"
						:style="{inlineSize: `${day.remainingShare}%`}"
					/>
				</div>
				<div class="focus-day-scale">
					<span>{{ day.doneSeconds > 0 ? $t('home.focus.doneTime', {duration: formatDuration(day.doneSeconds)}) : '' }}</span>
					<span>{{ $t('home.focus.workday', {duration: formatDuration(day.workdaySeconds)}) }}</span>
				</div>
				<p
					v-if="day.remainingSeconds === 0 && day.unestimated > 0"
					class="focus-day-verdict"
				>
					{{ $t('home.focus.noEstimates') }}
				</p>
				<template v-else-if="day.remainingSeconds > 0">
					<p
						class="focus-day-verdict"
						:class="{'is-over': day.overSeconds > 0}"
					>
						{{ day.overSeconds > 0
							? $t('home.focus.tooMuch', {duration: formatDuration(day.overSeconds)})
							: $t('home.focus.fits', {duration: formatDuration(day.spareSeconds) || '0m'}) }}
					</p>
					<p
						v-if="day.unestimated > 0"
						class="focus-day-note"
					>
						{{ $t('home.focus.unestimated', day.unestimated) }}
					</p>
				</template>
			</section>

			<section
				v-if="recentProjects.length > 0"
				class="focus-card"
				aria-labelledby="focus-continue"
			>
				<h2 id="focus-continue">
					{{ $t('home.lastViewed') }}
				</h2>
				<ul
					v-cy="'projectCardGrid'"
					class="focus-projects"
				>
					<li
						v-for="{project, progress} in recentProjects"
						:key="project.id"
					>
						<RouterLink :to="{name: 'project.index', params: {projectId: project.id}}">
							<span class="focus-project-head">
								<ColorBubble
									v-if="project.hex_color"
									:color="project.hex_color"
								/>
								<span class="focus-project-title">{{ project.title }}</span>
								<template v-if="progress">
									<span
										class="focus-project-count"
										aria-hidden="true"
									>{{ $t('misc.doneOfTotal', {done: progress.done_tasks, total: progress.total_tasks}) }}</span>
									<span class="is-sr-only">{{ $t('project.tasksDone', {done: progress.done_tasks, total: progress.total_tasks}) }}</span>
								</template>
							</span>
							<ProgressBar
								v-if="progress"
								:value="percentOf(progress.done_tasks, progress.total_tasks)"
								is-thin
								is-primary
								aria-hidden="true"
							/>
						</RouterLink>
					</li>
				</ul>
			</section>

			<section
				v-if="unread.length > 0"
				class="focus-card"
				aria-labelledby="focus-new"
			>
				<h2 id="focus-new">
					{{ $t('home.focus.newForYou') }}
				</h2>
				<ul class="focus-news">
					<li
						v-for="n in unread"
						:key="n.id"
					>
						<component
							:is="n.route ? BaseButton : 'div'"
							class="focus-news-item"
							@click="openNotification(n)"
						>
							<span>
								<strong v-if="n.doerName">{{ n.doerName }}</strong>
								{{ n.text }}
							</span>
							<span class="focus-news-date">{{ formatDisplayDate(n.created) }}</span>
						</component>
					</li>
				</ul>
			</section>
		</aside>
	</div>
</template>

<script setup lang="ts">
import {computed, ref} from 'vue'
import {useRouter} from 'vue-router'
import {useI18n} from 'vue-i18n'
import {useInfiniteQuery} from '@tanstack/vue-query'
import dayjs from 'dayjs'

import BaseButton from '@/components/base/BaseButton.vue'
import ColorBubble from '@/components/misc/ColorBubble.vue'
import Icon from '@/components/misc/Icon'
import Message from '@/components/misc/Message.vue'
import ProgressBar from '@/components/misc/ProgressBar.vue'
import FocusTaskRow from './FocusTaskRow.vue'

import {notificationsQuery, useMarkNotificationReadMutation} from '@/client/queries/notifications'
import {useWebSocket} from '@/composables/useWebSocket'
import {useProjects} from '@/composables/useProjects'
import {useProjectProgress} from '@/composables/useProjectProgress'
import {useAuthStore} from '@/stores/auth'
import {getHistory} from '@/modules/projectHistory'
import {notificationDoer, notificationRoute, notificationText} from '@/helpers/notification'
import {getDisplayName} from '@/helpers/user'
import {percentOf} from '@/helpers/progress'
import {parseDateOrNull} from '@/helpers/parseDateOrNull'
import {hasTimeOfDay} from '@/helpers/taskDates'
import {formatDate, formatDisplayDate} from '@/helpers/time/formatDate'
import {formatDuration} from '@/helpers/time/taskDuration'
import {useCalendarSettings} from '@/views/planner/helpers/useCalendarSettings'
import {workingHours} from './helpers/workingHours'
import type {ImportanceReason, RankedTask} from './helpers/importance'
import type {useFocusTasks} from './helpers/useFocusTasks'

const props = defineProps<{
	focus: ReturnType<typeof useFocusTasks>
	now: Date
}>()

const emit = defineEmits<{
	showAll: []
}>()

const NEEDS_NOW_LIMIT = 8
const UNREAD_LIMIT = 3

const {t} = useI18n({useScope: 'global'})
const router = useRouter()
const authStore = useAuthStore()
const projectList = useProjects()
const {settings: calendarSettings} = useCalendarSettings()

const showDone = ref(false)
const showAllNeedsNow = ref(false)
const shownNeedsNow = computed(() => showAllNeedsNow.value
	? props.focus.needsNow.value
	: props.focus.needsNow.value.slice(0, NEEDS_NOW_LIMIT))
const hiddenNeedsNow = computed(() => props.focus.needsNow.value.length - shownNeedsNow.value.length)

function dayLabel(day: Date): string {
	const tomorrow = dayjs(props.now).startOf('day').add(1, 'day')
	const date = formatDate(day, 'ddd D')
	return dayjs(day).isSame(tomorrow, 'day') ? `${t('home.focus.tomorrow')} · ${date}` : date
}

function timeOfDay(date: string | null | undefined): Date | null {
	const parsed = parseDateOrNull(date)
	return parsed && hasTimeOfDay(parsed) ? parsed : null
}

function isDueOn(ranked: RankedTask, day: Date): boolean {
	const due = parseDateOrNull(ranked.task.due_date)
	return due !== null && dayjs(due).isSame(day, 'day')
}

// Rows listed on the day they are planned for also say when they are due.
function upcomingReasons(ranked: RankedTask, day: Date): ImportanceReason[] {
	const shown: ImportanceReason['kind'][] = isDueOn(ranked, day) ? ['planned', 'waiting'] : ['planned', 'dueSoon', 'waiting']
	return shown.flatMap(shownKind => ranked.importance.reasons.filter(({kind}) => kind === shownKind))
}

const day = computed(() => {
	const {start, end} = workingHours(props.now, calendarSettings.value.day_start, calendarSettings.value.day_end)
	const workdaySeconds = Math.max((end - start) / 1000, 0)
	const leftSeconds = Math.max((end - Math.max(props.now.getTime(), start)) / 1000, 0)
	const open = props.focus.needsNow.value.filter(ranked => !ranked.task.done)
	const remainingSeconds = open.reduce((sum, ranked) => sum + ranked.task.duration, 0)
	const doneSeconds = props.focus.doneToday.value.reduce((sum, task) => sum + task.duration, 0)
	const share = (seconds: number) => workdaySeconds > 0 ? Math.min(seconds / workdaySeconds * 100, 100) : 0
	const doneShare = share(doneSeconds)
	return {
		workdaySeconds,
		remainingSeconds,
		doneSeconds,
		unestimated: open.filter(ranked => ranked.task.duration <= 0).length,
		spareSeconds: Math.max(leftSeconds - remainingSeconds, 0),
		overSeconds: Math.max(remainingSeconds - leftSeconds, 0),
		doneShare,
		remainingShare: Math.min(share(remainingSeconds), 100 - doneShare),
	}
})

const recentlyViewed = computed(() => {
	if (!authStore.authenticated || authStore.settings.frontend_settings.show_last_viewed === false) {
		return []
	}
	return getHistory()
		.map(entry => projectList.projects[entry.id])
		.filter(project => Boolean(project))
})
const projectProgress = useProjectProgress(() => recentlyViewed.value.map(project => project.id))
const recentProjects = computed(() => recentlyViewed.value.map(project => ({
	project,
	progress: projectProgress.value.get(project.id),
})))

const {isAwaitingFirstConnection} = useWebSocket()
const inbox = useInfiniteQuery(computed(() => ({
	...notificationsQuery(),
	// A fetch before the socket subscribes would be refetched by the subscribe sweep.
	enabled: !isAwaitingFirstConnection(),
})))
const readMutation = useMarkNotificationReadMutation()

const unread = computed(() => (inbox.data.value?.pages ?? [])
	.flatMap(page => page.items)
	.filter(n => n.id && n.name && parseDateOrNull(n.read_at) === null)
	.slice(0, UNREAD_LIMIT)
	.map(n => {
		const doer = notificationDoer(n)
		return {
			id: n.id as number,
			created: n.created,
			doerName: doer ? getDisplayName(doer) : '',
			text: notificationText(n, authStore.info),
			route: notificationRoute(n),
		}
	}))

function openNotification(n: typeof unread.value[number]) {
	if (!n.route) {
		return
	}
	readMutation.mutate(n.id)
	router.push(n.route)
}
</script>

<style lang="scss" scoped>
.home-focus {
	display: flex;
	flex-wrap: wrap;
	align-items: flex-start;
	gap: 1.5rem;
}

.focus-main {
	flex: 999 1 32rem;
	min-inline-size: 0;
	display: flex;
	flex-direction: column;
	gap: 1.5rem;
}

.focus-aside {
	flex: 1 1 18rem;
	min-inline-size: 0;
	display: flex;
	flex-direction: column;
	gap: 1.5rem;
}

.focus-card {
	background: var(--white);
	border-radius: $radius;
	border: 1px solid var(--card-border-color);
	box-shadow: var(--shadow-sm);
	overflow: hidden;

	h2 {
		margin: 0;
		font-size: 1.15rem;
		font-weight: 700;
		color: var(--text-strong);
	}
}

.focus-aside .focus-card {
	padding: 1.1rem 1.25rem;
}

.focus-card-header {
	display: flex;
	flex-wrap: wrap;
	align-items: baseline;
	justify-content: space-between;
	gap: .5rem;
	padding: 1.1rem 1rem .75rem;
}

.focus-card-hint {
	font-size: .85rem;
	color: var(--text-light);
}

.focus-card-footer {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: space-between;
	gap: .5rem;
	padding: .75rem 1rem;
	border-block-start: 1px solid var(--grey-100);
	font-size: .9rem;
}

.focus-link {
	font-weight: 600;
	font-size: .9rem;
	color: var(--primary);
}

.focus-card-footer .focus-link {
	@media screen and (max-width: $tablet) {
		display: inline-flex;
		align-items: center;
		min-block-size: 2.75rem;
	}
}

.focus-done {
	display: inline-flex;
	align-items: center;
	gap: .4rem;
	color: var(--success-text);
	font-weight: 600;
}

.focus-list {
	list-style: none;
	margin: 0;
	padding: 0;
}

.focus-empty {
	padding: 0 1rem 1.1rem;
	color: var(--text-light);
}

.focus-loading {
	min-block-size: 6rem;
}

.focus-day {
	margin: 0;
	padding: .75rem 1rem .35rem;
	font-size: .75rem;
	font-weight: 700;
	letter-spacing: .06em;
	text-transform: uppercase;
	color: var(--text-light);
	border-block-start: 1px solid var(--grey-100);
}

.focus-day-left {
	display: flex;
	align-items: baseline;
	gap: .5rem;
	margin: .75rem 0 .5rem;
	color: var(--text-light);

	strong {
		font-size: 1.75rem;
		color: var(--text-strong);
	}
}

.focus-day-bar {
	display: flex;
	block-size: .6rem;
	border-radius: .3rem;
	overflow: hidden;
	background: var(--grey-200);

	.is-done {
		background: var(--success);
	}

	.is-left {
		background: var(--primary);

		&.is-over {
			background: var(--danger);
		}
	}
}

.focus-day-scale {
	display: flex;
	justify-content: space-between;
	margin-block-start: .4rem;
	font-size: .8rem;
	color: var(--text-light);
}

.focus-day-verdict {
	margin: .75rem 0 0;
	font-size: .9rem;

	&.is-over {
		color: var(--danger-text);
		font-weight: 600;
	}
}

.focus-day-note {
	margin: .35rem 0 0;
	font-size: .85rem;
	color: var(--text-light);
}

.focus-projects,
.focus-news {
	list-style: none;
	margin: .5rem 0 0;
	padding: 0;

	li + li {
		border-block-start: 1px solid var(--grey-100);
	}
}

.focus-projects a {
	display: flex;
	flex-direction: column;
	justify-content: center;
	gap: .45rem;
	min-block-size: 2.75rem;
	padding: .6rem 0;
	font-weight: 600;
	color: var(--text-strong);

	&:hover {
		color: var(--primary);
	}
}

.focus-project-head {
	display: flex;
	align-items: center;
	gap: .5rem;
}

.focus-project-title {
	flex: 1;
	min-inline-size: 0;
	overflow-wrap: break-word;
}

.focus-project-count {
	flex: none;
	font-size: .85rem;
	font-weight: 400;
	font-variant-numeric: tabular-nums;
	color: var(--text-muted);
}

.focus-news-item {
	display: flex;
	flex-direction: column;
	gap: .15rem;
	inline-size: 100%;
	padding: .6rem 0;
	text-align: start;
	font-size: .9rem;
	color: var(--text);
}

.focus-news-date {
	font-size: .8rem;
	color: var(--text-light);
}
</style>
