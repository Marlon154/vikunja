import type {QueryClient} from '@tanstack/vue-query'
import type {RouteLocationRaw} from 'vue-router'

import type {Task} from '@/client/generated'
import {taskQuery, type TaskResponse} from '@/client/queries/tasks'
import {isRepeatingTask} from '@/helpers/repeat'
import {openPrerequisites, relatedTasks} from '@/helpers/taskRelations'
import {parseDateOrNull} from '@/helpers/parseDateOrNull'
import {i18n} from '@/i18n'
import type {Action} from '@/message'
import {RELATION_KIND} from '@/types/IRelationKind'
import {PLANNER_PICK_PARAM} from '@/views/planner/helpers/plannerUrlState'

// Each one is fetched, and only the first that can start is shown.
const MAX_CANDIDATES = 5

/**
 * The task that can start now that `completed` is done: one that waited for it and waits for
 * nothing else. Null without one, or when it can't be told.
 */
export async function findNextTask(client: QueryClient, completed: Task): Promise<TaskResponse | null> {
	// A repeating task is open again, so what waits for it still waits.
	if (isRepeatingTask(completed)) return null
	try {
		// A task shown inside another one's relations comes without its own.
		const task = completed.related_tasks ? completed : await client.fetchQuery(taskQuery(completed.id ?? 0))
		const waiting = [RELATION_KIND.BLOCKING, RELATION_KIND.PROCEDES]
			.flatMap(kind => relatedTasks(task, kind))
			.filter(other => !other.done)
			.map(({id}) => id ?? 0)
		const candidates = await Promise.all([...new Set(waiting)].slice(0, MAX_CANDIDATES).map(id =>
			client.fetchQuery({
				...taskQuery(id),
				staleTime: 0,
			}).catch(() => null)))
		return candidates.find(candidate => candidate !== null
			&& !candidate.done
			&& openPrerequisites(candidate).every(({id}) => id === completed.id)) ?? null
	} catch {
		return null
	}
}

// Loaded when needed: the router imports every view, and most of them can complete a task.
async function openRoute(route: RouteLocationRaw) {
	const {default: router} = await import('@/router')
	await router.push(route)
}

export function doneMessage(next: TaskResponse | null): string {
	const message = i18n.global.t('task.doneSuccess')
	return next ? `${message} ${i18n.global.t('task.next.upNext', {task: next.title})}` : message
}

export function nextTaskActions(next: TaskResponse | null): Action[] {
	if (!next) return []
	return [
		{
			title: i18n.global.t('task.next.open'),
			callback: () => void openRoute({
				name: 'task.detail',
				params: {id: next.id},
			}),
		},
		...(parseDateOrNull(next.start_date) ? [] : [{
			title: i18n.global.t('task.next.plan'),
			callback: () => void openRoute({
				name: 'planner.index',
				query: {[PLANNER_PICK_PARAM]: next.id},
			}),
		}]),
	]
}
