import {describe, expect, it} from 'vitest'

import type {BucketResponse} from '@/client/queries/kanban'
import {normalizeTask, type TaskResponse} from '@/client/queries/tasks'
import {dropOnCard, groupSubtasks, placeOfDroppedCard} from './kanbanSubtasks'

function card(id: number, parent?: number): TaskResponse {
	return normalizeTask({
		id,
		title: `Task ${id}`,
		position: id * 100,
		related_tasks: parent ? {parenttask: [{id: parent, title: `Task ${parent}`}]} : {},
	})
}

function bucket(id: number, tasks: TaskResponse[]): BucketResponse {
	return {
		id,
		title: `Bucket ${id}`,
		count: tasks.length,
		limit: 0,
		position: id,
		tasks,
	}
}

const ids = (tasks: TaskResponse[]) => tasks.map(({id}) => id)

describe('groupSubtasks', () => {
	it('puts subtasks right below their parent, at any depth', () => {
		const {tasks, depths} = groupSubtasks([card(3, 2), card(1), card(4), card(2, 1), card(5, 1)])

		expect(ids(tasks)).toEqual([1, 2, 3, 5, 4])
		expect([...depths.entries()].sort()).toEqual([[1, 0], [2, 1], [3, 2], [4, 0], [5, 1]])
	})

	it('runs a line past the cards between two subtasks of the same parent', () => {
		const {lines} = groupSubtasks([card(1), card(2, 1), card(3, 2), card(5, 1), card(6, 5)])

		expect([...lines.entries()]).toEqual([[1, []], [2, [1]], [3, [1]], [5, []], [6, []]])
	})

	it('hides everything below a collapsed card but keeps it in the order', () => {
		const {tasks, hidden, parents} = groupSubtasks(
			[card(1), card(2, 1), card(3, 2), card(4), card(5, 4)],
			id => id === 1,
		)

		expect(ids(tasks)).toEqual([1, 2, 3, 4, 5])
		expect([...hidden]).toEqual([2, 3])
		expect([...parents].sort()).toEqual([1, 2, 4])
	})

	it('shows a subtask whose collapsed parent is not in the bucket', () => {
		expect(groupSubtasks([card(1), card(2, 9)], id => id === 9).hidden.size).toBe(0)
	})

	it('leaves a subtask in place when its parent is not in the bucket', () => {
		const {tasks, depths} = groupSubtasks([card(1), card(2, 9), card(3)])

		expect(ids(tasks)).toEqual([1, 2, 3])
		expect(depths.get(2)).toBe(0)
	})

	it('keeps every card when tasks are each other\'s parent', () => {
		expect(ids(groupSubtasks([card(1, 2), card(2, 1), card(3)]).tasks).sort()).toEqual([1, 2, 3])
	})
})

describe('placeOfDroppedCard', () => {
	it('uses cards of the same level as neighbours, not the subtasks in between', () => {
		const place = placeOfDroppedCard([card(1), card(2, 1), card(5), card(3)], 5)

		expect(place?.before?.id).toBe(1)
		expect(place?.after?.id).toBe(3)
		expect(place?.leftParent).toBeUndefined()
	})

	it('sorts a subtask among its siblings', () => {
		const place = placeOfDroppedCard([card(1), card(4, 1), card(2, 1), card(3)], 4)

		expect(place?.before).toBeNull()
		expect(place?.after?.id).toBe(2)
		expect(place?.leftParent).toBeUndefined()
	})

	it('notices a subtask dropped outside its parent', () => {
		const place = placeOfDroppedCard([card(1), card(3), card(2, 1), card(4)], 2)

		expect(place?.leftParent).toBe(1)
		expect(place?.before?.id).toBe(3)
		expect(place?.after?.id).toBe(4)
	})

	it('has nothing to save for an only subtask that stays with its parent', () => {
		expect(placeOfDroppedCard([card(1), card(2, 1), card(3)], 2)).toBeNull()
	})
})

describe('dropOnCard', () => {
	it('swaps with the card within a bucket, in both directions', () => {
		const buckets = [bucket(1, [card(1), card(2), card(3)])]

		expect(ids(dropOnCard(buckets, 1, 3, false)[0].tasks)).toEqual([2, 3, 1])
		expect(ids(dropOnCard(buckets, 3, 1, true)[0].tasks)).toEqual([3, 1, 2])
	})

	it('goes above or below the card of another bucket, depending on the half', () => {
		const buckets = [bucket(1, [card(1)]), bucket(2, [card(2), card(3)])]

		expect(ids(dropOnCard(buckets, 1, 2, false)[1].tasks)).toEqual([1, 2, 3])
		expect(ids(dropOnCard(buckets, 1, 2, true)[1].tasks)).toEqual([2, 1, 3])
		expect(dropOnCard(buckets, 1, 2, true)[0].tasks).toEqual([])
	})
})
