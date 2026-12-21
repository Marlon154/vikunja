import {inject} from 'vue'
import {useI18n} from 'vue-i18n'

import type {TaskResponse} from '@/client/queries/tasks'
import {useProjects} from '@/composables/useProjects'
import type {AllDayItem} from './dayLayout'
import {PLANNER_RELATIONS} from './types'
import {usePlannerAccess} from './usePlannerAccess'

/** What an all-day or month chip offers, and how a read-only or busy one is announced. */
export function useChipAccess() {
	const access = usePlannerAccess()
	const projectList = useProjects()
	const relations = inject(PLANNER_RELATIONS, null)
	const {t} = useI18n({useScope: 'global'})

	// Ghosts are projected repeats: they open their task, nothing else.
	function chipEditable(item: AllDayItem): boolean {
		return !item.isGhost && access.canEdit(item.task)
	}

	function chipReadOnly(item: AllDayItem): boolean {
		return !item.isGhost && !access.isBusy(item.task) && !access.canEdit(item.task)
	}

	function chipConflict(item: AllDayItem): boolean {
		return chipEditable(item) && !!relations?.conflictOf(item.task)
	}

	function chipLabel(task: TaskResponse): string | undefined {
		if (access.isBusy(task)) {
			return t('planner.busyTask', {
				task: task.title,
				project: projectList.projects[task.project_id]?.title ?? '',
				time: t('planner.allDay'),
			})
		}
		if (!access.canEdit(task)) {
			return t('planner.readOnlyTask', {task: task.title, time: t('planner.allDay')})
		}
		return undefined
	}

	return {chipEditable, chipReadOnly, chipLabel, chipConflict}
}
