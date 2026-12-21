import {reactive} from 'vue'
import {useQueryClient} from '@tanstack/vue-query'

import type {TaskResponse} from '@/client/queries/tasks'
import type {useUpdateTaskMutation} from '@/client/queries/taskMutations'
import {doneMessage, findNextTask, nextTaskActions} from '@/composables/nextTask'
import {success} from '@/message'
import {i18n} from '@/i18n'
import {playPopSound} from '@/helpers/playPop'
import {isRepeatingTask} from '@/helpers/repeat'

// How long a task just marked done stays listed after the click: long enough
// to see the tick draw and the item fade out before the done filter drops it.
export const QUICK_DONE_LINGER_MS = 450

/**
 * Marks a task done or open again from a list, with an undo toast. A task just marked done stays
 * "lingering" for QUICK_DONE_LINGER_MS so lists can animate it out instead of dropping it.
 */
export function useQuickDoneToggle(updateMutation: ReturnType<typeof useUpdateTaskMutation>) {
	const queryClient = useQueryClient()
	const lingering = reactive(new Set<TaskResponse['id']>())

	function isLingering(taskId: TaskResponse['id']): boolean {
		return lingering.has(taskId)
	}

	// Tasks with a done toggle on its way. A second toggle before the first one
	// answers (a held key, a double click) would act on the stale task, and
	// would move a repeating task on by two occurrences.
	const toggling = new Set<TaskResponse['id']>()

	async function toggleDone(task: TaskResponse) {
		if (toggling.has(task.id)) {
			return
		}
		toggling.add(task.id)
		const done = !task.done
		// The optimistic update replaces the cached task right away; keep the
		// state to restore on undo.
		const before = {...task}
		if (done) {
			lingering.add(task.id)
			setTimeout(() => lingering.delete(task.id), QUICK_DONE_LINGER_MS)
		}

		try {
			await updateMutation.mutateAsync({id: task.id, done})
		} catch {
			// The shared mutation already rolled back and reported the error.
			return
		} finally {
			toggling.delete(task.id)
		}

		if (done) {
			playPopSound()
		}
		const next = done ? await findNextTask(queryClient, before) : null
		success({message: done ? doneMessage(next) : i18n.global.t('task.undoneSuccess')}, [{
			title: i18n.global.t('task.undo'),
			// Completing a repeating task moves its dates and reminders on and
			// unchecks its checklist instead of setting done, so undo has to put
			// those back as well. Only those: the rest may have changed since.
			callback: () => updateMutation.mutate(isRepeatingTask(before)
				? {
					id: task.id,
					done: before.done,
					due_date: before.due_date,
					start_date: before.start_date,
					end_date: before.end_date,
					reminders: before.reminders,
					description: before.description,
				}
				: {id: task.id, done: before.done}),
		}, ...nextTaskActions(next)])
	}

	return {
		toggleDone,
		isLingering,
	}
}
