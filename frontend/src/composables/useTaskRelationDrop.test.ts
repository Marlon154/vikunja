import {beforeEach, describe, expect, it, vi} from 'vitest'
import {QueryClient} from '@tanstack/vue-query'

import {normalizeTask, taskKeys, type TaskResponse} from '@/client/queries/tasks'
import {kanbanKeys, type BoardData} from '@/client/queries/kanban'
import {changeTaskRelationsMutationOptions, type RelationChange} from '@/client/queries/taskMutations'
import {RELATION_KIND} from '@/types/IRelationKind'
import {moveToParent} from './useTaskRelationDrop'

const sdk = vi.hoisted(() => ({
	tasksRelationsCreate: vi.fn(),
	tasksRelationsDelete: vi.fn(),
}))
vi.mock('@/client/generated', () => sdk)
vi.mock('@/message', () => ({
	error: vi.fn(),
	success: vi.fn(),
}))

const {PARENTTASK, SUBTASK} = RELATION_KIND

function task(id: number, {parents = [], children = []}: {parents?: number[], children?: number[]} = {}) {
	return normalizeTask({
		id,
		title: `Task ${id}`,
		related_tasks: {
			...(parents.length ? {parenttask: parents.map(parent => ({id: parent}))} : {}),
			...(children.length ? {subtask: children.map(child => ({id: child}))} : {}),
		},
	})
}

describe('moveToParent', () => {
	it('swaps the parent and leaves the subtasks below the task', () => {
		expect(moveToParent(task(2, {parents: [1], children: [3]}), 9, {withSubtasks: true})).toEqual({
			add: [{task: 2, kind: PARENTTASK, other: 9}],
			remove: [{task: 2, kind: PARENTTASK, other: 1}],
		})
	})

	it('hands the subtasks to the old parent when only the task moves', () => {
		expect(moveToParent(task(2, {parents: [1], children: [3]}), 9, {withSubtasks: false})).toEqual({
			add: [{task: 2, kind: PARENTTASK, other: 9}, {task: 3, kind: PARENTTASK, other: 1}],
			remove: [{task: 2, kind: PARENTTASK, other: 1}, {task: 2, kind: SUBTASK, other: 3}],
		})
	})

	it('only leaves the parent it was dragged out of', () => {
		const {remove} = moveToParent(task(2, {parents: [1, 5]}), 9, {withSubtasks: true, fromParent: 5})

		expect(remove).toEqual([{task: 2, kind: PARENTTASK, other: 5}])
	})

	it('changes nothing when the task already is a subtask of the target only', () => {
		expect(moveToParent(task(2, {parents: [9]}), 9, {withSubtasks: true})).toEqual({
			add: [],
			remove: [],
		})
	})
})

describe('changing relations', () => {
	const boardKey = kanbanKeys.board(1, 4)
	let client: QueryClient

	beforeEach(() => {
		vi.clearAllMocks()
		client = new QueryClient()
		client.setQueryData<BoardData>(boardKey, {
			buckets: [{
				id: 1,
				title: 'Bucket',
				count: 3,
				limit: 0,
				position: 1,
				tasks: [task(1, {children: [2]}), task(2, {parents: [1]}), task(3)],
			}],
		})
	})

	const change: RelationChange = {
		add: [{task: 2, kind: PARENTTASK, other: 3}],
		remove: [{task: 2, kind: PARENTTASK, other: 1}],
	}
	const run = () => client.getMutationCache().build(client, changeTaskRelationsMutationOptions()).execute(change)
	const related = (id: number, kind: string) => client.getQueryData<BoardData>(boardKey)!.buckets[0].tasks
		.find((item: TaskResponse) => item.id === id)!.related_tasks[kind]?.map(item => item.id)

	it('shows both sides of a relation on a board, which is never refetched', async () => {
		sdk.tasksRelationsCreate.mockResolvedValue({data: {}})
		sdk.tasksRelationsDelete.mockResolvedValue({data: undefined})

		await run()

		expect(related(2, 'parenttask')).toEqual([3])
		expect(related(3, 'subtask')).toEqual([2])
		expect(related(1, 'subtask')).toBeUndefined()
	})

	it('keeps the old parent when the server refuses the new one', async () => {
		sdk.tasksRelationsCreate.mockImplementation(async () => {
			expect(related(2, 'parenttask')).toEqual([3])
			throw new Error('cycle')
		})

		await expect(run()).rejects.toThrow('cycle')

		expect(sdk.tasksRelationsDelete).not.toHaveBeenCalled()
		expect(related(2, 'parenttask')).toEqual([1])
		expect(related(3, 'subtask')).toBeUndefined()
	})

	it('leaves lists alone that hold neither task', async () => {
		sdk.tasksRelationsCreate.mockResolvedValue({data: {}})
		sdk.tasksRelationsDelete.mockResolvedValue({data: undefined})
		const key = taskKeys.allList({project: 7})
		const list = [task(70)]
		client.setQueryData(key, list)

		await run()

		expect(client.getQueryData(key)).toBe(list)
	})
})
