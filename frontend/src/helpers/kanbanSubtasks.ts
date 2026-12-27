import type {BucketResponse} from '@/client/queries/kanban'
import type {TaskResponse} from '@/client/queries/tasks'
import {parentTasks} from '@/helpers/taskRelations'

const MAX_DEPTH = 5

function byId(tasks: readonly TaskResponse[]): Map<number, TaskResponse> {
	return new Map(tasks.map(task => [task.id, task]))
}

/** The parent a card is shown under: the first one that has a card in the same bucket. */
export function parentInBucket(task: TaskResponse, tasks: ReadonlyMap<number, TaskResponse>): number | undefined {
	return parentTasks(task).find(({id}) => id !== undefined && id !== task.id && tasks.has(id))?.id
}

export interface BucketGroups {
	/** Every parent directly followed by its subtasks, otherwise in the order given. */
	tasks: TaskResponse[]
	/** How deep each card sits below a parent in this bucket; 0 for the rest. */
	depths: Map<number, number>
	/** The levels whose connecting line runs on past a card, to a subtask further down. */
	lines: Map<number, number[]>
	/** The cards with subtasks in this bucket. */
	parents: Set<number>
	/** The cards below a collapsed parent. They stay in `tasks`, so a drop keeps their order. */
	hidden: Set<number>
}

export function groupSubtasks(
	tasks: readonly TaskResponse[],
	isCollapsed: (taskId: number) => boolean = () => false,
): BucketGroups {
	const present = byId(tasks)
	const children = new Map<number, TaskResponse[]>()
	const roots: TaskResponse[] = []
	for (const task of tasks) {
		const parent = parentInBucket(task, present)
		if (parent === undefined) roots.push(task)
		else children.set(parent, [...(children.get(parent) ?? []), task])
	}

	const depths = new Map<number, number>()
	const lines = new Map<number, number[]>()
	const hidden = new Set<number>()
	const grouped: TaskResponse[] = []
	function add(task: TaskResponse, depth: number, passing: number[], isHidden = false) {
		if (depths.has(task.id)) return
		if (isHidden) hidden.add(task.id)
		const hidesChildren = isHidden || isCollapsed(task.id)
		depths.set(task.id, depth)
		lines.set(task.id, passing)
		grouped.push(task)
		const level = Math.min(depth + 1, MAX_DEPTH)
		const above = passing.filter(line => line < level)
		children.get(task.id)?.forEach((child, index, siblings) =>
			add(child, level, index < siblings.length - 1 ? [...above, level] : above, hidesChildren))
	}
	roots.forEach(task => add(task, 0, []))
	// Tasks that are each other's parent have no root to start from.
	tasks.forEach(task => add(task, 0, []))
	return {
		tasks: grouped,
		depths,
		lines,
		parents: new Set(children.keys()),
		hidden,
	}
}

export function groupBuckets(buckets: readonly BucketResponse[]): BucketResponse[] {
	return buckets.map(bucket => ({
		...bucket,
		tasks: groupSubtasks(bucket.tasks).tasks,
	}))
}

export interface CardPlace {
	before: TaskResponse | null
	after: TaskResponse | null
	/** The parent in this bucket whose group the card was dropped out of. */
	leftParent?: number
}

/**
 * Where a dropped card belongs, given the bucket's cards as shown with the card at its new place.
 * The neighbours are cards of the same level: subtasks follow their parent, so their own
 * positions say nothing about the cards around the group. Null when there is nothing to save.
 */
export function placeOfDroppedCard(tasks: readonly TaskResponse[], id: number): CardPlace | null {
	const present = byId(tasks)
	const index = tasks.findIndex(task => task.id === id)
	if (index < 0) return null
	const parentOf = (task: TaskResponse) => parentInBucket(task, present)

	function isBelow(task: TaskResponse | undefined, ancestor: number) {
		const seen = new Set<number>()
		for (let current = task; current && !seen.has(current.id);) {
			if (current.id === ancestor) return true
			seen.add(current.id)
			const parent = parentOf(current)
			current = parent === undefined ? undefined : present.get(parent)
		}
		return false
	}

	const parent = parentOf(tasks[index])
	const staysInGroup = parent !== undefined && isBelow(tasks[index - 1], parent)
	const level = staysInGroup ? parent : undefined
	const isNeighbour = (task: TaskResponse) => task.id !== id && parentOf(task) === level
	const before = tasks.slice(0, index).reverse().find(isNeighbour) ?? null
	const after = tasks.slice(index + 1).find(isNeighbour) ?? null
	if (staysInGroup && !before && !after) return null
	return {
		before,
		after,
		...(parent !== undefined && !staysInGroup ? {leftParent: parent} : {}),
	}
}

/** Puts a card before or after another one, for a drop on the middle of a card. */
export function dropOnCard(
	buckets: readonly BucketResponse[],
	id: number,
	target: number,
	lowerHalf: boolean,
): BucketResponse[] {
	const source = buckets.find(bucket => bucket.tasks.some(task => task.id === id))
	const destination = buckets.find(bucket => bucket.tasks.some(task => task.id === target))
	const card = source?.tasks.find(task => task.id === id)
	if (!source || !destination || !card || id === target) return [...buckets]
	const indexIn = (bucket: BucketResponse, taskId: number) => bucket.tasks.findIndex(task => task.id === taskId)
	// Within a bucket a card swaps with the one it is dropped on, whichever half that was.
	const goesAfter = source.id === destination.id ? indexIn(source, id) < indexIn(source, target) : lowerHalf
	return buckets.map(bucket => {
		if (bucket.id !== source.id && bucket.id !== destination.id) return bucket
		const tasks = bucket.tasks.filter(task => task.id !== id)
		if (bucket.id === destination.id) {
			tasks.splice(tasks.findIndex(task => task.id === target) + (goesAfter ? 1 : 0), 0, card)
		}
		return {
			...bucket,
			tasks,
		}
	})
}
