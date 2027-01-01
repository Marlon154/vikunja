<template>
	<div
		ref="card"
		class="task loader-container draggable"
		:class="{
			'is-loading': showLoading,
			'draggable': !loadingInternal,
			'has-light-text': !colorIsDark(color),
			'has-custom-background-color': color ?? undefined,
			'is-done': task.done,
			'is-tracked': runningTimer,
		}"
		:style="{'background-color': color ?? undefined}"
		:data-task-id="task.id"
		:data-is-overdue="isOverdue || undefined"
		@click.exact="openTaskDetail()"
		@click.ctrl.prevent="toggleTaskDone()"
		@click.meta.prevent="toggleTaskDone()"
	>
		<img
			v-if="coverImageBlobUrl"
			:src="coverImageBlobUrl"
			alt=""
			class="tw:w-full"
		>
		<div class="card-body">
			<div class="card-header">
				<BaseButton
					v-if="canMarkAsDone"
					class="check"
					role="checkbox"
					:aria-checked="task.done"
					:aria-label="$t('task.detail.markAsDone', {task: task.title})"
					@click.stop="toggleTaskDone()"
				>
					<span class="check__circle">
						<Icon
							v-if="task.done"
							icon="check"
						/>
					</span>
				</BaseButton>
				<span
					v-else
					v-tooltip="$t('task.readOnlyCheckbox')"
					class="check"
				>
					<span class="check__circle">
						<Icon
							v-if="task.done"
							icon="check"
						/>
					</span>
					<span
						v-if="task.done"
						class="is-sr-only"
					>{{ $t('task.attributes.done') }}</span>
				</span>

				<h3>
					<RouterLink
						:to="{ name: 'task.detail', params: {id: task.id} }"
						class="kanban-card__title-link"
						draggable="false"
						@click.exact.prevent.stop="openTaskDetail()"
					>
						{{ task.title }}
					</RouterLink>
					<TaskExternalLink
						:task="task"
						class="external-link"
					/>
				</h3>

				<!-- A done task offers no new timer, but one which still runs can be stopped. -->
				<TaskTimerButton
					v-if="isTimeTrackingAvailable && (!task.done || runningTimer)"
					class="timer"
					:task="task"
					:running-since="runningTimer?.start_time"
				/>
			</div>

			<div class="card-details">
				<span
					v-if="projectTitle"
					class="project-title"
				>
					{{ projectTitle }}
				</span>

				<span
					v-if="parentTitles && !hideParent"
					v-tooltip="$t('task.relation.subtaskOf', {task: parentTitles})"
					class="parent-task"
				>
					<Icon icon="sitemap" />
					<span class="is-sr-only">{{ $t('task.relation.subtaskOf', {task: ''}) }}</span>
					<span class="parent-task__title">{{ parentTitles }}</span>
				</span>

				<div
					v-if="task.percent_done > 0"
					class="task-progress"
				>
					<ProgressBar
						class="task-progress__bar"
						:value="task.percent_done * 100"
						:aria-label="$t('task.attributes.percentDone')"
						is-primary
					/>
					<span aria-hidden="true">{{ toPercent(task.percent_done) }}%</span>
				</div>

				<SubtaskToggle
					v-if="hasSubtasksBelow"
					:task="task"
					with-bar
				/>
				<SubtaskCount
					v-else
					:task="task"
					with-bar
				/>

				<div class="footer">
					<span class="task-id">
						{{ getTaskIdentifier(task) }}
						<span
							v-if="showTaskPosition"
							class="tw:text-red-600 tw:ps-2"
						>
							{{ task.position }}
						</span>
					</span>
					<span
						v-if="new Date(task.due_date ?? 0).getTime() > 0"
						v-tooltip="formatDateLong(task.due_date)"
						class="due-date"
					>
						<OverdueIndicator v-if="isOverdue" />
						<Icon
							v-else
							:icon="['far', 'calendar-alt']"
						/>
						<time :datetime="formatISO(task.due_date)">
							{{ formatDisplayDate(task.due_date) }}
						</time>
					</span>
					<PriorityLabel
						:priority="task.priority"
						:done="task.done"
					/>
					<span
						v-if="duration"
						v-tooltip="$t('task.attributes.duration')"
						class="duration"
					>
						<Icon icon="stopwatch" />
						<span class="is-sr-only">{{ $t('task.attributes.duration') }}</span>
						{{ duration }}
					</span>
					<Labels :labels="task.labels" />
					<TaskPlaces :places="task.places" />
					<span
						v-if="task.attachments.length > 0"
						class="icon"
						role="img"
						:aria-label="$t('task.attributes.attachment', task.attachments.length)"
					>
						<Icon icon="paperclip" />
					</span>
					<span
						v-if="!isEditorContentEmpty(task.description)"
						class="icon"
						role="img"
						:aria-label="$t('task.attributes.description')"
					>
						<Icon icon="align-left" />
					</span>
					<span
						v-if="isRepeatingTask(task)"
						class="icon"
						role="img"
						:aria-label="$t('task.attributes.repeat')"
					>
						<Icon icon="history" />
					</span>
					<CommentCount :task="task" />
					<ChecklistSummary :task="task" />
					<AssigneeList
						v-if="task.assignees.length > 0"
						:assignees="task.assignees"
						:avatar-size="24"
					/>
					<span
						v-if="showUpdated"
						v-tooltip="{content: updatedTooltip, popperClass: 'is-multiline'}"
						class="updated"
					>
						<Icon :icon="['far', 'clock']" />
						<span class="is-sr-only">{{ updatedLabel }}</span>
						<time :datetime="formatISO(task.updated)">
							{{ formatDateSince(task.updated) }}
						</time>
					</span>
				</div>
			</div>
		</div>
	</div>
</template>

<script lang="ts" setup>
import {computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch} from 'vue'
import {useRouter} from 'vue-router'
import {useI18n} from 'vue-i18n'

import {useGlobalNow} from '@/composables/useGlobalNow'

import BaseButton from '@/components/base/BaseButton.vue'
import PriorityLabel from '@/components/tasks/partials/PriorityLabel.vue'
import OverdueIndicator from '@/components/tasks/partials/OverdueIndicator.vue'
import ProgressBar from '@/components/misc/ProgressBar.vue'
import Labels from '@/components/tasks/partials/Labels.vue'
import TaskPlaces from '@/components/tasks/partials/TaskPlaces.vue'
import ChecklistSummary from './ChecklistSummary.vue'
import CommentCount from './CommentCount.vue'
import SubtaskCount from './SubtaskCount.vue'
import SubtaskToggle from './SubtaskToggle.vue'
import TaskExternalLink from './TaskExternalLink.vue'
import TaskTimerButton from '@/components/time-tracking/TaskTimerButton.vue'

import {getHexColor, getTaskIdentifier} from '@/helpers/task'
import {toPercent} from '@/helpers/progress'
import {parentTasks} from '@/helpers/taskRelations'
import {isRepeatingTask} from '@/helpers/repeat'
import {isOverdue as isTaskOverdue} from '@/helpers/taskDates'
import {getDisplayName} from '@/helpers/user'
import type {Task as ITask} from '@/client/generated'
import type {TaskResponse} from '@/client/queries/tasks'
import {canPreviewImage} from '@/helpers/attachmentPreview'
import {fetchAttachmentUrl, releaseAttachmentUrl} from '@/helpers/attachments'
import {ApiError} from '@/client/problem'

import {formatDateLong, formatDateSince, formatDisplayDate, formatISO} from '@/helpers/time/formatDate'
import {formatDuration} from '@/helpers/time/taskDuration'
import {colorIsDark} from '@/helpers/color/colorIsDark'
import {notifyTaskCompletion} from '@/components/tasks/notifyTaskCompletion'
import {useTaskCompletion} from '@/composables/useTaskCompletion'
import AssigneeList from '@/components/tasks/partials/AssigneeList.vue'
import {isEditorContentEmpty} from '@/helpers/editorContentEmpty'
import {useProjects} from '@/composables/useProjects'
import {useDelayedLoading} from '@/composables/useDelayedLoading'
import {useTimeTracking} from '@/composables/useTimeTracking'
import {useAuthStore} from '@/stores/auth'

const props = defineProps<{
	task: TaskResponse,
	projectId: number,
	canMarkAsDone?: boolean,
	/** The card already hangs below its parent. */
	hideParent?: boolean,
	/** Subtasks hang below the card, which can be collapsed. */
	hasSubtasksBelow?: boolean,
}>()

const emit = defineEmits<{
	'taskCompletedRecurring': [task: ITask]
}>()

const router = useRouter()
const {t} = useI18n({useScope: 'global'})
const authStore = useAuthStore()
const {setDone, isPending: loadingInternal} = useTaskCompletion()
const showLoading = useDelayedLoading(loadingInternal)

const {activeTimer, isAvailable: isTimeTrackingAvailable} = useTimeTracking()
const runningTimer = computed(() => isTimeTrackingAvailable.value && activeTimer.value?.task_id === props.task.id
	? activeTimer.value
	: null)

const duration = computed(() => formatDuration(props.task.duration))

const color = computed(() => getHexColor(props.task.hex_color))

const projectList = useProjects()

const projectTitle = computed(() => {
	if (props.projectId === props.task.project_id) {
		return
	}
	
	const project = projectList.projects[props.task.project_id]
	return project?.title
})

const parentTitles = computed(() => parentTasks(props.task).map(({title}) => title).join(', '))

const showTaskPosition = computed(() => window.DEBUG_TASK_POSITION)

const {now} = useGlobalNow()
const isOverdue = computed(() => isTaskOverdue(props.task, now.value))

const showUpdated = computed(() => authStore.settings.frontend_settings.show_kanban_card_updated)

// The server sets updated to created on creation, so equal values mean the task was never changed.
const wasUpdated = computed(() => +new Date(props.task.created ?? 0) !== +new Date(props.task.updated ?? 0))

const updatedLabel = computed(() => t(wasUpdated.value ? 'task.attributes.updated' : 'task.attributes.created'))

const updatedTooltip = computed(() => {
	const created = t('task.detail.created', [formatDateLong(props.task.created), getDisplayName(props.task.created_by)])
	if (!wasUpdated.value) {
		return created
	}
	return `${t('task.detail.updated', [formatDateLong(props.task.updated)])}\n${created}`
})

async function toggleTaskDone() {
	const result = await setDone(props.task, !props.task.done)
	if (!result) return
	notifyTaskCompletion(result, updated => {
		if (isRepeatingTask(updated)) emit('taskCompletedRecurring', updated)
	})
}

function openTaskDetail() {
	router.push({
		name: 'task.detail',
		params: {id: props.task.id},
		state: {backdropView: router.currentRoute.value.fullPath},
	})
}

const coverImageBlobUrl = ref<string | null>(null)

function showCoverImage(url: string | null) {
	releaseAttachmentUrl(coverImageBlobUrl.value)
	coverImageBlobUrl.value = url
}

let coverRequest = 0
let coverRetry: ReturnType<typeof setTimeout> | undefined
// the server answers 503 while its preview queue is full
const COVER_RETRY_DELAY = 5000

async function maybeDownloadCoverImage(retryWhenBusy = true) {
	clearTimeout(coverRetry)
	const request = ++coverRequest
	if (!props.task.cover_image_attachment_id) {
		showCoverImage(null)
		return
	}

	const attachment = props.task.attachments.find(a => a.id === props.task.cover_image_attachment_id)
	if (!attachment || !canPreviewImage(attachment)) {
		return
	}

	try {
		const url = await fetchAttachmentUrl({id: attachment.id!, task_id: props.task.id}, 'lg')
		if (request !== coverRequest) {
			releaseAttachmentUrl(url)
			return
		}
		showCoverImage(url)
	} catch (error) {
		// the cover is decorative, the card works without it
		if (retryWhenBusy && request === coverRequest && error instanceof ApiError && error.status === 503) {
			coverRetry = setTimeout(() => maybeDownloadCoverImage(false), COVER_RETRY_DELAY)
		}
	}
}

const card = useTemplateRef<HTMLElement>('card')
const hasBeenVisible = ref(false)
let visibilityObserver: IntersectionObserver | undefined

// rootMargin only grows the viewport; buckets scroll on their own and need scrollMargin
const COVER_PRELOAD_MARGIN = '200px'

onMounted(() => {
	visibilityObserver = new IntersectionObserver(
		entries => {
			if (!entries.some(entry => entry.isIntersecting)) {
				return
			}
			hasBeenVisible.value = true
			visibilityObserver?.disconnect()
		},
		{
			rootMargin: COVER_PRELOAD_MARGIN,
			scrollMargin: COVER_PRELOAD_MARGIN,
		},
	)
	visibilityObserver.observe(card.value!)
})

watch(
	[hasBeenVisible, () => props.task.cover_image_attachment_id],
	([visible]) => {
		if (visible) {
			maybeDownloadCoverImage()
		}
	},
)

onBeforeUnmount(() => {
	visibilityObserver?.disconnect()
	clearTimeout(coverRetry)
	coverRequest++
	showCoverImage(null)
})
</script>

<style lang="scss" scoped>
.task {
	// Inherited from the card where it has its own color, which guarantees the contrast.
	--card-muted: var(--text-muted);

	-webkit-touch-callout: none; // iOS Safari
	user-select: none;
	cursor: pointer;
	box-shadow: var(--shadow-xs);
	display: block;

	font-size: .9rem;
	border-radius: $radius;
	background: var(--white);
	overflow: hidden;

	&.is-tracked {
		box-shadow: 0 0 0 2px var(--primary);
	}

	&.loader-container.is-loading::after {
		inline-size: 1.5rem;
		block-size: 1.5rem;
		inset-block-start: calc(50% - .75rem);
		inset-inline-start: calc(50% - .75rem);
		border-width: 2px;
	}

	&.is-moving {
		opacity: .5;
	}
}

.card-body {
	--check-size: 1.25rem;

	padding: .65rem .75rem;
}

.card-header {
	display: flex;
	align-items: flex-start;
	gap: .5rem;

	h3 {
		flex: 1;
		min-inline-size: 0;
		margin: 0;
		font-family: $family-sans-serif;
		font-size: .95rem;
		line-height: 1.4;
		overflow-wrap: anywhere;
	}
}

// Above the drag handle, which covers the whole card on touch devices.
.external-link,
.timer,
button.check {
	position: relative;
	z-index: 2;
}

.timer:not(.is-running, :hover) {
	color: var(--card-muted);
}

.kanban-card__title-link {
	margin-inline-end: .25rem;
	color: inherit;
	font-weight: 600; // headings are forced to 400
	text-decoration: none;

	.is-done & {
		color: var(--card-muted);
		text-decoration: line-through;
	}
}

.check {
	flex: none;
	display: inline-flex;
	border-radius: 50%;
	color: var(--card-muted);
}

button.check {
	&:hover {
		color: var(--primary);
	}

	// Larger than it looks; on touch devices it fills the corner of the card.
	&::before {
		content: '';
		position: absolute;
		inset: -.375rem;

		@media (pointer: coarse) {
			inset: -.75rem;
		}
	}
}

.check__circle {
	display: grid;
	place-items: center;
	inline-size: var(--check-size);
	block-size: var(--check-size);
	border: 2px solid currentcolor;
	border-radius: 50%;
	font-size: .65rem;

	.is-done & {
		border-color: var(--success-text);
		background: var(--success-text);
		color: var(--white);
	}
}

.card-details {
	display: flex;
	flex-direction: column;
	gap: .35rem;
	margin-block-start: .35rem;
	padding-inline-start: calc(var(--check-size) + .5rem);
	font-size: .8rem;
	line-height: 1.25rem;
	color: var(--card-muted);
}

.card-details :deep(.progress-bar) {
	--progress-bar-background-color: var(--grey-200);
}

.parent-task {
	display: flex;
	align-items: center;
	gap: .35rem;
}

.parent-task__title {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.task-progress {
	display: flex;
	align-items: center;
	gap: .5rem;
	font-variant-numeric: tabular-nums;

	.task-progress__bar {
		flex: 1;
		order: 0;
		inline-size: auto;
		min-inline-size: 0;
		margin: 0;
		block-size: 4px;
	}
}

.footer {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: .25rem .75rem;
	padding: 0;
	background: transparent;

	.due-date,
	.duration,
	.updated,
	.priority-label {
		display: inline-flex;
		align-items: center;
		gap: .3rem;
	}

	.icon,
	:deep(.priority-label .icon) {
		inline-size: auto;
		block-size: auto;
		padding: 0;
	}

	:deep(.checklist-summary),
	:deep(.comment-count:not(.is-unread)) {
		padding: 0;
		font-size: inherit;
		color: inherit;
	}

	// Only what needs attention is colored.
	.priority-label:not(.high-priority) {
		color: inherit;
	}

	:deep(.tag) {
		block-size: auto;
		min-block-size: 0;
		padding: 0 .4rem;
		font-size: .75rem;
		line-height: 1.25rem;
	}

	:deep(.place-chip) {
		padding: 0;
		background: transparent;
		color: inherit;
		font-size: inherit;
	}
}

.priority-label.high-priority,
[data-is-overdue] .due-date {
	color: var(--danger-text);
	font-weight: 600;
}

.task.has-custom-background-color {
	--card-muted: currentcolor;

	color: #000000; // pure black, not grey-800: guarantees 4.5:1 at the luminance flip point

	&.has-light-text {
		--white: hsla(var(--white-h), var(--white-s), var(--white-l), var(--white-a)) !important;
		color: var(--white);
	}

	.check:hover,
	.timer:not(.is-running):hover {
		color: inherit;
	}

	.check__circle {
		border-color: currentcolor;
		background: transparent;
		color: inherit;
	}

	:deep(.progress-bar) {
		--progress-bar-background-color: hsla(0, 0%, 50%, .4);
		--progress-value-background-color: currentcolor;
	}

	// Red and blue are unreadable on many card colors, so they get a background of their own.
	.priority-label.high-priority,
	&[data-is-overdue] .due-date,
	:deep(.comment-count.is-unread) {
		padding: 0 .4rem;
		border-radius: $radius;
		background: hsl(220, 13%, 91%);
		color: hsl(var(--danger-h), var(--danger-s), 36%);
	}

	:deep(.comment-count.is-unread) {
		min-block-size: 1.25rem;
		color: hsl(var(--primary-h), var(--primary-s), 36%);
	}
}

@media (pointer: coarse) {
	.card-body {
		padding-block: .75rem;
	}

	.card-header h3 {
		font-size: 1rem;
	}
}
</style>
