import type {DeepReadonly} from 'vue'

import type {ProjectView} from '@/client/generated'
import type {ProjectResponse} from '@/client/queries/projects'
import type {TaskResponse} from '@/client/queries/tasks'
import {PERMISSIONS} from '@/constants/permissions'
import {parseDateOrNull} from '@/helpers/parseDateOrNull'

/**
 * What the planner shows: everything the user can see (the /planner page), or the tasks of one
 * project view. A saved filter's views have the filter's negative pseudo project id.
 */
export interface PlannerScope {
	projectId: number
	viewId: number
	view: ProjectView | DeepReadonly<ProjectView>
}

type ProjectLookup = Readonly<Record<number, Pick<ProjectResponse, 'id' | 'max_permission' | 'is_archived' | 'parent_project_id'> | undefined>>

export interface PlannerAccessContext {
	projects: ProjectLookup
	// Set inside a link share: what the share may do. Every task a share sees is in the shared
	// project or below it, so this is the answer for every task. Unknown while the project loads.
	linkSharePermission?: number | null
}

function isWritable(project: {max_permission?: number | null, is_archived?: boolean}): boolean {
	return typeof project.max_permission === 'number'
		&& project.max_permission > PERMISSIONS.READ
		&& !project.is_archived
}

/**
 * Whether the planner may move, resize, unschedule or complete a task. Task lists carry no
 * permissions, so they are the task's project's. A project the planner does not know (not in
 * the user's project list) is left to the server to decide.
 */
export function canEditPlannerTask(task: Pick<TaskResponse, 'project_id'>, context: PlannerAccessContext): boolean {
	if (context.linkSharePermission !== undefined) {
		return context.linkSharePermission !== null && context.linkSharePermission > PERMISSIONS.READ
	}
	const project = context.projects[task.project_id]
	if (!project || typeof project.max_permission !== 'number') {
		return true
	}
	return isWritable(project)
}

/**
 * Whether a click or drag on empty time may create a task here. A project view creates in its
 * project. A saved filter's view, like the planner page, creates in the default project.
 */
export function canCreateInPlanner(
	scope: Pick<PlannerScope, 'projectId'> | null,
	context: PlannerAccessContext & {defaultProjectId: number},
): boolean {
	if (context.linkSharePermission !== undefined) {
		return context.linkSharePermission !== null && context.linkSharePermission > PERMISSIONS.READ
	}
	const projectId = scope && scope.projectId > 0 ? scope.projectId : context.defaultProjectId
	if (!scope || scope.projectId < 0) {
		// Without a default project AddTask tells the user so.
		const project = context.projects[projectId]
		return !project || typeof project.max_permission !== 'number' || isWritable(project)
	}
	const project = context.projects[projectId]
	return !!project && isWritable(project)
}

/** A project and every project below it. */
export function projectWithDescendants(projectId: number, projects: Iterable<Pick<ProjectResponse, 'id' | 'parent_project_id'>>): Set<number> {
	const children = new Map<number, number[]>()
	for (const project of projects) {
		const siblings = children.get(project.parent_project_id) ?? []
		siblings.push(project.id)
		children.set(project.parent_project_id, siblings)
	}
	const ids = new Set<number>([projectId])
	const queue = [projectId]
	while (queue.length > 0) {
		for (const child of children.get(queue.shift()!) ?? []) {
			if (!ids.has(child)) {
				ids.add(child)
				queue.push(child)
			}
		}
	}
	return ids
}

/**
 * Busy time in a project's planner: the scheduled tasks of the cross-project grid that are not
 * this view's own. A task counts as the view's own when the view lists it or when it is in the
 * view's project (or a project below it, while those are included). Only open tasks with a
 * start and an end take up time.
 */
export function busyTasksFrom(
	all: readonly TaskResponse[],
	own: {taskIds: ReadonlySet<number>, projectIds: ReadonlySet<number>},
): TaskResponse[] {
	return all.filter(task =>
		!own.taskIds.has(task.id)
		&& !own.projectIds.has(task.project_id)
		&& !task.done
		&& parseDateOrNull(task.start_date) !== null
		&& parseDateOrNull(task.end_date) !== null,
	)
}
