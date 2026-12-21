import {computed, shallowRef} from 'vue'
import {useI18n} from 'vue-i18n'

import type {TaskResponse} from '@/client/queries/tasks'
import {useChangeTaskRelationsMutation, type RelationChange} from '@/client/queries/taskMutations'
import {RELATION_KIND, type IRelationKind} from '@/types/IRelationKind'
import {hasRelation, parentTasks, subtasksOf, type RelationEdge} from '@/helpers/taskRelations'
import {resolveTaskDragSettings, type SubtreeChoice} from '@/helpers/taskDragSettings'
import {useAuthStore} from '@/stores/auth'
import {success} from '@/message'

export type SubtreeAnswer = Exclude<SubtreeChoice, 'ask'> | null

export interface SubtreeQuestion {
	task: TaskResponse
	target: TaskResponse
	count: number
	answer: (answer: SubtreeAnswer) => void
}

const RELATED_MESSAGES: Partial<Record<IRelationKind, string>> = {
	[RELATION_KIND.SUBTASK]: 'task.relation.drag.isSubtask',
	[RELATION_KIND.FOLLOWS]: 'task.relation.drag.isAfter',
	[RELATION_KIND.BLOCKED]: 'task.relation.drag.isBlocked',
	[RELATION_KIND.RELATED]: 'task.relation.drag.isRelated',
}

function isDefined<T>(value: T | undefined): value is T {
	return value !== undefined
}

function toParent(task: number, parent: number): RelationEdge {
	return {
		task,
		kind: RELATION_KIND.PARENTTASK,
		other: parent,
	}
}

/** The relations to change so that `task` becomes a subtask of `target`. */
export function moveToParent(
	task: TaskResponse,
	target: number,
	{withSubtasks, fromParent}: {
		withSubtasks: boolean,
		// The parent it was dragged out of; without one, it leaves all its parents.
		fromParent?: number,
	},
): RelationChange {
	const parents = (fromParent === undefined ? parentTasks(task).map(({id}) => id) : [fromParent])
		.filter(isDefined)
		.filter(id => id !== target)
	const change: RelationChange = {
		add: hasRelation(task, RELATION_KIND.PARENTTASK, target) ? [] : [toParent(task.id, target)],
		remove: parents.map(parent => toParent(task.id, parent)),
	}
	if (withSubtasks) return change
	// The subtasks stay where they are: under the old parent, or as tasks of their own.
	for (const child of subtasksOf(task).map(({id}) => id).filter(isDefined)) {
		change.add.push(...parents.map(parent => toParent(child, parent)))
		change.remove.push({
			task: task.id,
			kind: RELATION_KIND.SUBTASK,
			other: child,
		})
	}
	return change
}

export function useTaskRelationDrop() {
	const {t} = useI18n({useScope: 'global'})
	const authStore = useAuthStore()
	const changeRelations = useChangeTaskRelationsMutation()
	const question = shallowRef<SubtreeQuestion | null>(null)
	const subtreeChoice = computed(() =>
		resolveTaskDragSettings(authStore.settings.frontend_settings.task_drag).with_subtasks)

	async function chooseSubtree(task: TaskResponse, target: TaskResponse): Promise<SubtreeAnswer> {
		const count = subtasksOf(task).length
		if (count === 0) return 'all'
		if (subtreeChoice.value !== 'ask') return subtreeChoice.value
		return new Promise(resolve => {
			question.value = {
				task,
				target,
				count,
				answer: value => {
					question.value = null
					resolve(value)
				},
			}
		})
	}

	async function apply(change: RelationChange, message: string): Promise<boolean> {
		if (change.add.length === 0 && change.remove.length === 0) return false
		try {
			await changeRelations.mutateAsync(change)
		} catch {
			// The mutation rolled back and reported the error.
			return false
		}
		success({message}, [{
			title: t('task.undo'),
			callback: () => changeRelations.mutate({
				add: change.remove,
				remove: change.add,
			}),
		}])
		return true
	}

	/** Relates a dropped task to the one it was held on: it becomes the `kind` of `target`. */
	async function relate(
		task: TaskResponse,
		target: TaskResponse,
		kind: IRelationKind,
		fromParent?: number,
	): Promise<boolean> {
		const message = t(RELATED_MESSAGES[kind] ?? 'task.relation.drag.isRelated', {
			task: task.title,
			other: target.title,
		})
		if (kind !== RELATION_KIND.SUBTASK) {
			return apply({
				add: hasRelation(task, kind, target.id)
					? []
					: [{
						task: task.id,
						kind,
						other: target.id,
					}],
				remove: [],
			}, message)
		}
		const choice = await chooseSubtree(task, target)
		if (choice === null) return false
		return apply(moveToParent(task, target.id, {
			withSubtasks: choice === 'all',
			fromParent,
		}), message)
	}

	/** A subtask dropped outside its parent becomes a task of its own, with its subtasks. */
	function detach(task: TaskResponse, parent: number): Promise<boolean> {
		return apply({
			add: [],
			remove: [toParent(task.id, parent)],
		}, t('task.relation.drag.isOwnTask', {task: task.title}))
	}

	return {
		question,
		relate,
		detach,
	}
}
