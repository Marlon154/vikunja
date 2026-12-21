import type {Task} from '@/client/generated'

/**
 * The task quick add means by `name`: a title, else an identifier like "HOME-12", else an id.
 * Among several, open tasks and those in the project of the new task come first.
 */
export function findNamedTask<T extends Task>(tasks: readonly T[], name: string, projectId: number): T | undefined {
	const wanted = name.trim().toLowerCase()
	const names: ((task: T) => string | undefined)[] = [
		task => task.title,
		task => task.identifier,
		task => String(task.id),
	]
	for (const nameOf of names) {
		const [first] = tasks
			.filter(task => nameOf(task)?.trim().toLowerCase() === wanted)
			.sort((a, b) => Number(a.done ?? false) - Number(b.done ?? false)
				|| Number(a.project_id !== projectId) - Number(b.project_id !== projectId))
		if (first) return first
	}
	return undefined
}
