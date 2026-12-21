import type {Task} from '@/client/generated'
import {RELATION_KIND, type IRelationKind} from '@/types/IRelationKind'

/** `other` is the `kind` of `task`: with kind 'subtask', `other` is a subtask of `task`. */
export interface RelationEdge {
	task: number
	kind: IRelationKind
	other: number
}

// Mirrors getInverseRelation() in pkg/models/task_relation.go.
const INVERSE_KINDS: Record<string, string> = {
	subtask: 'parenttask',
	parenttask: 'subtask',
	related: 'related',
	duplicateof: 'duplicates',
	duplicates: 'duplicateof',
	blocking: 'blocked',
	blocked: 'blocking',
	precedes: 'follows',
	follows: 'precedes',
	copiedfrom: 'copiedto',
	copiedto: 'copiedfrom',
}

export function inverseRelationKind(kind: IRelationKind): IRelationKind {
	return INVERSE_KINDS[kind] as IRelationKind
}

export function relatedTasks(task: Task, kind: IRelationKind): Task[] {
	return task.related_tasks?.[kind] ?? []
}

export function parentTasks(task: Task): Task[] {
	return relatedTasks(task, RELATION_KIND.PARENTTASK)
}

export function subtasksOf(task: Task): Task[] {
	return relatedTasks(task, RELATION_KIND.SUBTASK)
}

export function hasRelation(task: Task, kind: IRelationKind, other: number): boolean {
	return relatedTasks(task, kind).some(related => related.id === other)
}

/** The open tasks this one waits for: what blocks it and what it follows. */
export function openPrerequisites(task: Task): Task[] {
	const seen = new Set<number>()
	return [...relatedTasks(task, RELATION_KIND.BLOCKED), ...relatedTasks(task, RELATION_KIND.FOLLOWS)]
		.filter(other => {
			if (other.done || other.id === undefined || seen.has(other.id)) return false
			seen.add(other.id)
			return true
		})
}

/** A task still open that waits for another open one. */
export function isWaiting(task: Task): boolean {
	return !task.done && openPrerequisites(task).length > 0
}

/** The ids of everything below `id`, going by the relations of the given tasks. */
export function descendantIds(id: number, tasksById: ReadonlyMap<number, Task>): Set<number> {
	const found = new Set<number>()
	const queue = [id]
	while (queue.length > 0) {
		const task = tasksById.get(queue.pop()!)
		for (const {id: child} of task ? subtasksOf(task) : []) {
			if (child === undefined || child === id || found.has(child)) continue
			found.add(child)
			queue.push(child)
		}
	}
	return found
}
