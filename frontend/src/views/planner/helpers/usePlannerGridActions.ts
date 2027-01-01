import {computed, provide, ref, type Ref} from 'vue'
import {useRouter} from 'vue-router'
import {useI18n} from 'vue-i18n'
import {useEventListener} from '@vueuse/core'
import dayjs from 'dayjs'

import type {TaskResponse} from '@/client/queries/tasks'
import type {Task} from '@/client/generated'
import {parseDateOrNull} from '@/helpers/parseDateOrNull'
import {formatDate} from '@/helpers/time/formatDate'
import {plannedBlockSeconds} from '@/helpers/time/taskDuration'
import {usePlannerTimeFormatter} from './usePlannerTimeFormatter'
import type {usePlannerTasks} from './usePlannerTasks'
import {PLANNER_PLACEMENT, PLANNER_QUICK_DONE} from './types'
import {atMinutesOfDay, daysBetween, moveTaskByDays} from './plannerDates'
import {planSequence, unplannedSubtasks, type PlannerHours, type SequenceStep} from './plannerRelations'
import {durationToKeep, slotSecondsFor} from './plannerDuration'

type PlannerTasks = ReturnType<typeof usePlannerTasks>

/** A task dropped on the time grid. */
export interface TaskDrop {
	taskId: number
	minutes: number
	day: Date
}

export interface PlannerGridActionsOptions {
	findTask: (taskId: number) => TaskResponse | undefined
	updateTask: PlannerTasks['updateTask']
	updateTasks: PlannerTasks['updateTasks']
	scheduleTask: PlannerTasks['scheduleTask']
	toggleDone: PlannerTasks['toggleDone']
	isLingering: PlannerTasks['isLingering']
	refresh: PlannerTasks['refresh']
	// Done tasks stay on the grid while this is true.
	showDone: () => boolean
	defaultDurationMinutes: Ref<number>
	hours: () => PlannerHours
	// Whether a task may be moved, resized, unscheduled, placed or completed. Default: always.
	canEdit?: (task: TaskResponse) => boolean
	// Whether a click or drag on empty time creates a task. Default: always.
	canCreate?: Readonly<Ref<boolean>>
	// Called when a task is picked for placement, so a sheet over the grid can close.
	onPick?: () => void
}

/**
 * What happens when tasks are dropped, picked, moved, resized or painted on the planner's grids.
 * Provides the quick-done and placement contexts the grids and task lists inject, so it has to be
 * called from the setup of the component that renders them.
 */
export function usePlannerGridActions({
	findTask: findListedTask,
	updateTask,
	updateTasks,
	scheduleTask,
	toggleDone,
	isLingering,
	refresh,
	showDone,
	defaultDurationMinutes,
	hours,
	canEdit = () => true,
	canCreate = ref(true),
	onPick,
}: PlannerGridActionsOptions) {
	const router = useRouter()
	const {t} = useI18n({useScope: 'global'})

	const picked = ref<TaskResponse | null>(null)

	// A task picked from elsewhere may be in none of this planner's lists.
	function findTask(taskId: number): TaskResponse | undefined {
		return findListedTask(taskId) ?? (picked.value?.id === taskId ? picked.value : undefined)
	}

	// Only a task of this planner's own lists, or the picked one, can be changed from it.
	function canEditId(taskId: number): boolean {
		const task = findTask(taskId)
		return task !== undefined && canEdit(task)
	}

	provide(PLANNER_QUICK_DONE, {
		toggle: task => {
			if (canEdit(task)) {
				toggleDone(task)
			}
		},
		// Only a task that is done right now fades: a repeating task comes back
		// from the server open again, at its next occurrence. Done tasks stay on
		// the grid when the user shows them, but never in the open-task sidebar.
		isLeaving: (task, surface) => task.done
			&& isLingering(task.id)
			&& (surface === 'sidebar' || !showDone()),
	})

	const draggedSeconds = ref<number | null>(null)
	const placementSeconds = computed(() => draggedSeconds.value
		?? (picked.value ? slotSecondsFor(picked.value, defaultDurationMinutes.value) : null))
	function startDrag(task: TaskResponse) {
		draggedSeconds.value = slotSecondsFor(task, defaultDurationMinutes.value)
	}
	provide(PLANNER_PLACEMENT, {
		seconds: placementSeconds,
		startDrag,
		picked,
		pick: task => {
			if (!canEdit(task)) {
				return
			}
			picked.value = task
			onPick?.()
		},
	})
	// On the document, as the row or chip a drag started on can be gone by the time it ends.
	useEventListener(document, ['dragend', 'drop'], () => draggedSeconds.value = null, {capture: true})
	useEventListener(document, 'keydown', event => {
		if (event.key === 'Escape' && picked.value) {
			picked.value = null
		}
	})

	function hasPastDue(task: TaskResponse | undefined): boolean {
		const dueDate = task && parseDateOrNull(task.due_date)
		return !!dueDate && dayjs(dueDate).isBefore(dayjs().startOf('day'))
	}

	function planTask({taskId, minutes, day}: TaskDrop) {
		const task = findTask(taskId)
		picked.value = null
		if (!task || !canEdit(task)) {
			return
		}
		const start = atMinutesOfDay(day, minutes)
		// A task takes up as much time as it lasts; the default is for tasks that don't say.
		const seconds = slotSecondsFor(task, defaultDurationMinutes.value)
		const end = start.add(seconds, 'second')
		const partial: Parameters<typeof updateTask>[0] = {
			id: taskId,
			start_date: start.toDate(),
			end_date: end.toDate(),
			duration: seconds,
		}
		// Rescheduling an overdue task also defers its missed deadline — otherwise
		// it would stay "overdue" despite now being planned. Future deadlines are
		// left alone: timeboxing work doesn't move its due date.
		if (hasPastDue(task)) {
			partial.due_date = end.toDate()
		}
		return updateTask(partial, task)
	}

	// A task with unplanned subtasks waiting for the answer whether to plan those instead.
	const sequenceCtx = ref<{drop: TaskDrop, parent: TaskResponse, steps: SequenceStep[]} | null>(null)

	function onDropTask(drop: TaskDrop) {
		const parent = findTask(drop.taskId)
		const subtasks = parent && canEdit(parent) && !parseDateOrNull(parent.start_date)
			? unplannedSubtasks(parent, findListedTask).filter(canEdit)
			: []
		if (!parent || subtasks.length === 0) {
			return planTask(drop)
		}
		sequenceCtx.value = {
			drop,
			parent,
			steps: planSequence(
				subtasks,
				atMinutesOfDay(drop.day, drop.minutes),
				task => slotSecondsFor(task, defaultDurationMinutes.value),
				hours(),
			),
		}
	}

	async function answerSequence(answer: 'subtasks' | 'task' | null) {
		const ctx = sequenceCtx.value
		sequenceCtx.value = null
		if (!ctx || answer === null) {
			return
		}
		if (answer === 'task') {
			await planTask(ctx.drop)
			return
		}
		picked.value = null
		await updateTasks(ctx.steps.map(({task, start, end, seconds}) => ({
			task,
			dates: {
				start_date: start,
				end_date: end,
				duration: seconds,
			},
		})))
	}

	// Unscheduling must clear the due date too: any remaining date re-files the
	// task into the grid, so the drop onto the sidebar would silently no-op.
	function unscheduleTask(taskId: number) {
		if (!canEditId(taskId)) {
			return
		}
		const task = findTask(taskId)
		// Dropping an already-unscheduled task back onto the sidebar changes nothing.
		if (task && !parseDateOrNull(task.start_date) && !parseDateOrNull(task.end_date) && !parseDateOrNull(task.due_date)) {
			return
		}
		updateTask({
			id: taskId,
			start_date: null,
			end_date: null,
			due_date: null,
			duration: durationToKeep(task),
		})
	}

	function onUpdateBlock({taskId, start, end}: {taskId: number, start: Date | null, end: Date | null}) {
		if (!canEditId(taskId)) {
			return
		}
		// Blocks only emit null dates when dropped on the sidebar → unschedule.
		if (start === null && end === null) {
			unscheduleTask(taskId)
			return
		}
		// A moved or resized slot is how long the task takes now. Without a slot (the all-day row)
		// the task keeps the length it had.
		updateTask({
			id: taskId,
			start_date: start,
			end_date: end,
			duration: plannedBlockSeconds({start_date: start, end_date: end}) ?? durationToKeep(findTask(taskId)),
		})
	}

	function onDropAllDay({taskId, day, fromDay}: {taskId: number, day: Date, fromDay?: Date}) {
		const task = findTask(taskId)
		picked.value = null
		if (!task || !canEdit(task)) {
			return
		}
		const midnight = dayjs(day).startOf('day').toDate()
		// A chip dragged from one day to another moves by that many days: a timed
		// task keeps its time, a task over several days its length.
		if (fromDay) {
			const days = daysBetween(fromDay, day)
			const moved = moveTaskByDays(task, days)
			if (days === 0 || Object.keys(moved).length === 0) {
				return
			}
			const partial: Parameters<typeof updateTask>[0] = {id: taskId, ...moved}
			if (!moved.due_date && hasPastDue(task)) {
				partial.due_date = moved.end_date ?? moved.start_date
			}
			updateTask(partial, task)
			return
		}
		// A due-only task dropped on a day keeps its due-only nature: the drag
		// moves the deadline instead of converting it to an all-day span.
		if (!parseDateOrNull(task.start_date) && !parseDateOrNull(task.end_date) && parseDateOrNull(task.due_date)) {
			updateTask({id: taskId, due_date: midnight}, task)
			return
		}
		// All-day = start and end pinned to midnight of that day.
		const partial: Parameters<typeof updateTask>[0] = {
			id: taskId,
			start_date: midnight,
			end_date: midnight,
			duration: durationToKeep(task),
		}
		if (hasPastDue(task)) {
			partial.due_date = midnight
		}
		updateTask(partial, task)
	}

	// A drop on a month cell says nothing about the time, so a task that has dates keeps its time
	// and length, also when it comes from the sidebar instead of another cell.
	function onDropMonthDay({taskId, day, fromDay}: {taskId: number, day: Date, fromDay?: Date}) {
		const task = findTask(taskId)
		const firstDate = task && (parseDateOrNull(task.start_date)
			?? parseDateOrNull(task.end_date)
			?? parseDateOrNull(task.due_date))
		onDropAllDay({taskId, day, fromDay: fromDay ?? firstDate ?? undefined})
	}

	const formatTime = usePlannerTimeFormatter()

	// The pending create gesture: target dates plus a label shown in the modal.
	// null while no create is in flight (and drives whether the modal is mounted).
	const createCtx = ref<{startDate: Date, endDate: Date, label: string} | null>(null)

	function onCreateTask({day, startMinutes, endMinutes}: {day: Date, startMinutes: number, endMinutes: number | null}) {
		if (!canCreate.value) {
			return
		}
		const start = atMinutesOfDay(day, startMinutes)
		const end = endMinutes !== null
			? atMinutesOfDay(day, endMinutes)
			: start.add(defaultDurationMinutes.value, 'minute')
		createCtx.value = {
			startDate: start.toDate(),
			endDate: end.toDate(),
			label: `${formatDate(start.toDate(), 'll')} · ${formatTime.value(start.toDate())} – ${formatTime.value(end.toDate())}`,
		}
	}

	function onCreateAllDay({day}: {day: Date}) {
		if (!canCreate.value) {
			return
		}
		const midnight = dayjs(day).startOf('day').toDate()
		createCtx.value = {
			startDate: midnight,
			endDate: midnight,
			label: t('planner.createAllDay', {date: formatDate(day, 'll')}),
		}
	}

	// AddTask emits the whole batch at once, so every line of a multi-line input
	// lands in the same painted slot.
	async function onCreated(tasks: Task[]) {
		const ctx = createCtx.value
		if (!ctx) {
			return
		}
		createCtx.value = null
		const slotSeconds = plannedBlockSeconds({start_date: ctx.startDate, end_date: ctx.endDate})
		await Promise.all(tasks.map(task => {
			if (task.id === undefined) {
				return
			}
			if (slotSeconds === null) {
				return scheduleTask(task.id, {start_date: ctx.startDate, end_date: ctx.endDate})
			}
			// A duration typed with the title ("for 2h") says more than the slot that was painted.
			const seconds = task.duration || slotSeconds
			return scheduleTask(task.id, {
				start_date: ctx.startDate,
				end_date: dayjs(ctx.startDate).add(seconds, 'second').toDate(),
				duration: seconds,
			})
		}))
		await refresh()
	}

	function openTask(taskId: number) {
		router.push({
			name: 'task.detail',
			params: {id: taskId},
			state: {backdropView: router.currentRoute.value.fullPath},
		})
	}

	return {
		picked,
		placementSeconds,
		startDrag,
		createCtx,
		sequenceCtx,
		answerSequence,
		planTask,
		onDropTask,
		unscheduleTask,
		onUpdateBlock,
		onDropAllDay,
		onDropMonthDay,
		onCreateTask,
		onCreateAllDay,
		onCreated,
		openTask,
	}
}
