import type {TaskResponse} from '@/client/queries/tasks'

const MAX_SUBTASK_DEPTH = 5

export interface ListViewTaskNode {
	task: TaskResponse
	subtasks: ListViewTaskNode[]
	/** The task has subtasks here, left out of `subtasks` because the user collapsed them. */
	collapsed?: boolean
}

export function buildListViewTaskTree(
	topLevelTasks: TaskResponse[],
	allTasks: TaskResponse[],
	isCollapsed: (taskId: number) => boolean = () => false,
): ListViewTaskNode[] {
	const tasksById = new Map(allTasks.map(task => [task.id, task]))

	// Subtasks form a DAG: without dedup, a task shared by several parents renders once per path.
	function build(task: TaskResponse, expanded: Set<number>, depth: number): ListViewTaskNode {
		if (depth >= MAX_SUBTASK_DEPTH || expanded.has(task.id)) {
			return {task, subtasks: []}
		}

		expanded.add(task.id)
		const children = (task.related_tasks.subtask ?? []).flatMap(({id}) => tasksById.get(id) ?? [])
		if (children.length > 0 && isCollapsed(task.id)) {
			return {
				task,
				subtasks: [],
				collapsed: true,
			}
		}
		return {task, subtasks: children.map(child => build(child, expanded, depth + 1))}
	}

	return topLevelTasks.map(task => build(task, new Set(), 0))
}

export function listViewTasks(nodes: ListViewTaskNode[]): TaskResponse[] {
	const tasks = new Map<number, TaskResponse>()

	function collect(node: ListViewTaskNode) {
		tasks.set(node.task.id, node.task)
		node.subtasks.forEach(collect)
	}

	nodes.forEach(collect)
	return [...tasks.values()]
}
