import type {TaskResponse} from '@/client/queries/tasks'
import {plannedBlockSeconds} from '@/helpers/time/taskDuration'

type DurationTask = Pick<TaskResponse, 'duration' | 'start_date' | 'end_date'>

/**
 * How much time a task takes up when it is dropped on the time grid: its own duration, else the
 * length of the slot it already has (a task planned before durations existed), else the default.
 */
export function slotSecondsFor(task: DurationTask | undefined, defaultMinutes: number): number {
	if (task && task.duration > 0) {
		return task.duration
	}
	return (task && plannedBlockSeconds(task)) ?? defaultMinutes * 60
}

/**
 * The duration to save with a task that loses its time slot, by going back to the sidebar or
 * becoming an all-day task, so it takes up the same time when it is planned again. undefined when
 * the task already has a duration or never had a slot.
 */
export function durationToKeep(task: DurationTask | undefined): number | undefined {
	if (!task || task.duration > 0) {
		return undefined
	}
	return plannedBlockSeconds(task) ?? undefined
}
