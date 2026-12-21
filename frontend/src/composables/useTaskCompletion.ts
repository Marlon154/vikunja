import {useQueryClient} from '@tanstack/vue-query'
import {klona} from 'klona/lite'
import type {Task} from '@/client/generated'
import {useUpdateTaskMutation} from '@/client/queries/taskMutations'
import {taskQuery, type TaskResponse} from '@/client/queries/tasks'
import {captureClientRequestContext, isClientRequestContextCurrent} from '@/client/requestContext'
import {findNextTask} from '@/composables/nextTask'
import {isRepeatingTask} from '@/helpers/repeat'

export type TaskCompletion = {
	updated: Task
	done: boolean
	/** What can start now that the task is done. */
	next: TaskResponse | null
	undo: () => Promise<Task | undefined>
}

export function useTaskCompletion(update = useUpdateTaskMutation()) {
	const client = useQueryClient()
	const pending = new Set<number>()

	async function setDone(task: Task, done: boolean, {related = false} = {}): Promise<TaskCompletion | undefined> {
		const {id} = task
		if (!id || pending.has(id)) return
		const context = captureClientRequestContext()
		pending.add(id)
		try {
			const recurring = done && isRepeatingTask(task)
			// Nested relations omit reminders.
			const previous = recurring && related ? await client.fetchQuery(taskQuery(id)) : task
			if (!isClientRequestContextCurrent(context)) return

			const {start_date, end_date, due_date, reminders, description} = previous
			const restore: Task = recurring ? klona({start_date, end_date, due_date, reminders}) : {}
			const updated = await update.mutateAsync({id, done})
			if (recurring && updated.description !== description) restore.description = description

			const undo = async () => {
				if (!isClientRequestContextCurrent(context) || pending.has(id)) return
				pending.add(id)
				return update.mutateAsync({id, done: !done, ...restore})
					.catch(() => undefined)
					.finally(() => pending.delete(id))
			}
			return {
				updated,
				done,
				next: done ? await findNextTask(client, task) : null,
				undo,
			}
		} catch {
			// Queries and mutations report their own errors.
		} finally {
			pending.delete(id)
		}
	}

	return {setDone, isPending: update.isPending}
}
