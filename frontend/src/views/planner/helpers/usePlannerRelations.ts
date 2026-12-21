import {computed, provide, ref} from 'vue'
import {useI18n} from 'vue-i18n'

import type {TaskResponse} from '@/client/queries/tasks'
import {parentTasks} from '@/helpers/taskRelations'
import {datesBehind, linkedTaskIds, orderConflict, waitsFor, type PlannerHours, type TaskLookup} from './plannerRelations'
import {PLANNER_RELATIONS} from './types'
import type {usePlannerTasks} from './usePlannerTasks'

export interface PlannerRelationsOptions {
	findTask: TaskLookup
	updateTask: ReturnType<typeof usePlannerTasks>['updateTask']
	canEdit: (task: TaskResponse) => boolean
	hours: () => PlannerHours
}

/**
 * What the planner shows of the relations between tasks. Provides it to the grids and task lists,
 * so it has to be called from the setup of the component that renders them.
 */
export function usePlannerRelations({findTask, updateTask, canEdit, hours}: PlannerRelationsOptions) {
	const {t} = useI18n({useScope: 'global'})

	const hovered = ref<TaskResponse | null>(null)
	const linked = computed(() => hovered.value ? linkedTaskIds(hovered.value) : new Set<number>())

	const waitingFor = (task: TaskResponse) => waitsFor(task, findTask).map(({title}) => title)
	const conflictOf = (task: TaskResponse) => canEdit(task) ? orderConflict(task, findTask) : null

	provide(PLANNER_RELATIONS, {
		hover: task => hovered.value = task,
		isLinked: task => linked.value.has(task.id),
		waitingFor,
		conflictOf,
		describe: task => {
			const parents = parentTasks(task).map(({title}) => title).join(', ')
			const waiting = waitingFor(task).join(', ')
			return [
				...(parents ? [t('task.relation.subtaskOf', {task: parents})] : []),
				...(waiting ? [t('task.relation.waitingFor', {task: waiting})] : []),
			].join('\n')
		},
		moveBehind: async task => {
			const other = conflictOf(task)
			if (other) {
				await updateTask({
					id: task.id,
					...datesBehind(task, other, hours()),
				})
			}
		},
	})
}
