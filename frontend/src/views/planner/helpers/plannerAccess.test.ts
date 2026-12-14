import {describe, it, expect} from 'vitest'

import type {TaskResponse} from '@/client/queries/tasks'
import {PERMISSIONS} from '@/constants/permissions'
import {busyTasksFrom, canCreateInPlanner, canEditPlannerTask, projectWithDescendants} from './plannerAccess'

const projects = {
	1: {id: 1, max_permission: PERMISSIONS.ADMIN, is_archived: false, parent_project_id: 0},
	2: {id: 2, max_permission: PERMISSIONS.READ, is_archived: false, parent_project_id: 0},
	3: {id: 3, max_permission: PERMISSIONS.READ_WRITE, is_archived: false, parent_project_id: 1},
	4: {id: 4, max_permission: PERMISSIONS.ADMIN, is_archived: true, parent_project_id: 0},
	5: {id: 5, max_permission: undefined, is_archived: false, parent_project_id: 0},
}

function task(id: number, fields: Partial<TaskResponse> = {}): TaskResponse {
	return {id, title: `Task ${id}`, project_id: 1, done: false, ...fields} as TaskResponse
}

describe('canEditPlannerTask', () => {
	it('follows the permission the user has on the task\'s project', () => {
		expect(canEditPlannerTask({project_id: 1}, {projects})).toBe(true)
		expect(canEditPlannerTask({project_id: 3}, {projects})).toBe(true)
		expect(canEditPlannerTask({project_id: 2}, {projects})).toBe(false)
	})

	it('keeps tasks of an archived project as they are', () => {
		expect(canEditPlannerTask({project_id: 4}, {projects})).toBe(false)
	})

	it('leaves a project it does not know, or whose permission it does not know, to the server', () => {
		expect(canEditPlannerTask({project_id: 99}, {projects})).toBe(true)
		expect(canEditPlannerTask({project_id: 5}, {projects})).toBe(true)
	})

	it('follows the share in a link share, for every task', () => {
		expect(canEditPlannerTask({project_id: 1}, {projects, linkSharePermission: PERMISSIONS.READ})).toBe(false)
		expect(canEditPlannerTask({project_id: 2}, {projects, linkSharePermission: PERMISSIONS.READ_WRITE})).toBe(true)
		// While the shared project loads nothing can be changed yet.
		expect(canEditPlannerTask({project_id: 1}, {projects, linkSharePermission: null})).toBe(false)
	})
})

describe('canCreateInPlanner', () => {
	it('creates in a project view\'s project only when the user may write to it', () => {
		expect(canCreateInPlanner({projectId: 1}, {projects, defaultProjectId: 0})).toBe(true)
		expect(canCreateInPlanner({projectId: 2}, {projects, defaultProjectId: 1})).toBe(false)
		expect(canCreateInPlanner({projectId: 4}, {projects, defaultProjectId: 1})).toBe(false)
		// The project is not loaded yet.
		expect(canCreateInPlanner({projectId: 42}, {projects, defaultProjectId: 1})).toBe(false)
	})

	it('creates in the default project on the planner page and in a saved filter', () => {
		expect(canCreateInPlanner(null, {projects, defaultProjectId: 1})).toBe(true)
		expect(canCreateInPlanner({projectId: -2}, {projects, defaultProjectId: 1})).toBe(true)
		expect(canCreateInPlanner({projectId: -2}, {projects, defaultProjectId: 2})).toBe(false)
		// Without a default project AddTask explains what is missing.
		expect(canCreateInPlanner({projectId: -2}, {projects, defaultProjectId: 0})).toBe(true)
	})

	it('follows the share in a link share', () => {
		expect(canCreateInPlanner({projectId: 1}, {projects, defaultProjectId: 0, linkSharePermission: PERMISSIONS.READ})).toBe(false)
		expect(canCreateInPlanner({projectId: 2}, {projects, defaultProjectId: 0, linkSharePermission: PERMISSIONS.READ_WRITE})).toBe(true)
	})
})

describe('projectWithDescendants', () => {
	it('collects a project and every project below it', () => {
		const tree = [
			{id: 1, parent_project_id: 0},
			{id: 2, parent_project_id: 1},
			{id: 3, parent_project_id: 2},
			{id: 4, parent_project_id: 0},
			{id: 5, parent_project_id: 4},
		]
		expect([...projectWithDescendants(1, tree)].sort()).toEqual([1, 2, 3])
		expect([...projectWithDescendants(3, tree)]).toEqual([3])
	})
})

describe('busyTasksFrom', () => {
	const scheduled = {start_date: '2026-12-14T09:00:00Z', end_date: '2026-12-14T10:00:00Z'}

	it('keeps the scheduled open tasks that are not the view\'s own', () => {
		const all = [
			task(1, {project_id: 7, ...scheduled}),
			task(2, {project_id: 8, ...scheduled}),
			// Listed by the view.
			task(3, {project_id: 9, ...scheduled}),
			// In the view's project, though filtered out of it.
			task(4, {project_id: 10, ...scheduled}),
			task(5, {project_id: 8, ...scheduled, done: true}),
			// A deadline takes up no time.
			task(6, {project_id: 8, due_date: '2026-12-14T10:00:00Z'}),
			task(7, {project_id: 8, start_date: '2026-12-14T09:00:00Z'}),
		]

		const busy = busyTasksFrom(all, {taskIds: new Set([3]), projectIds: new Set([10])})

		expect(busy.map(t => t.id)).toEqual([1, 2])
	})
})
