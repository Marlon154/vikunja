import type {Task} from '@/client/generated'
import type {TaskCompletion} from '@/composables/useTaskCompletion'
import {doneMessage, nextTaskActions} from '@/composables/nextTask'
import {playPopSound} from '@/helpers/playPop'
import {i18n} from '@/i18n'
import {success} from '@/message'

export function notifyTaskCompletion({updated, done, next, undo}: TaskCompletion, onUpdated?: (task: Task) => void) {
	if (done) playPopSound()
	onUpdated?.(updated)
	success({message: done ? doneMessage(next) : i18n.global.t('task.undoneSuccess')}, [{
		title: i18n.global.t('task.undo'),
		callback: async () => {
			const restored = await undo()
			if (restored) onUpdated?.(restored)
		},
	}, ...nextTaskActions(next)])
}
