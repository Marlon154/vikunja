import {test, expect} from '../../support/fixtures'

import {ProjectFactory} from '../../factories/project'
import {TaskFactory} from '../../factories/task'
import {TaskRelationFactory} from '../../factories/task_relation'
import {createDefaultViews} from '../project/prepareProjects'

test.describe('Task progress', () => {
	test.beforeEach(async () => {
		await ProjectFactory.create(1, {id: 1})
		await createDefaultViews(1)
	})

	test('counts the done subtasks above their list', async ({authenticatedPage: page}) => {
		await TaskFactory.create(4, {
			title: (i: number) => i === 1 ? 'Renovate' : `Step ${i}`,
			done: (i: number) => i === 2,
			project_id: 1,
		})
		await TaskRelationFactory.truncate()
		await TaskRelationFactory.seed(TaskRelationFactory.table, [2, 3, 4].flatMap(id => [
			{
				id: id * 2,
				task_id: 1,
				other_task_id: id,
				relation_kind: 'subtask',
				created_by_id: 1,
				created: new Date().toISOString(),
			},
			{
				id: id * 2 + 1,
				task_id: id,
				other_task_id: 1,
				relation_kind: 'parenttask',
				created_by_id: 1,
				created: new Date().toISOString(),
			},
		]))

		await page.goto('/tasks/1')
		const relations = page.locator('.task-relations')
		await expect(relations.getByRole('progressbar', {name: '1 of 3 subtasks done'})).toBeVisible()

		await relations.locator('.task', {hasText: 'Step 3'}).locator('.fancy-checkbox').click()
		await expect(relations.getByRole('progressbar', {name: '2 of 3 subtasks done'})).toHaveAttribute('value', '67')

		await page.reload()
		await expect(relations.getByRole('progressbar', {name: '2 of 3 subtasks done'})).toBeVisible()

		// Seen from a subtask there is nothing to count.
		await page.goto('/tasks/2')
		await expect(relations).toContainText('Renovate')
		await expect(relations.getByRole('progressbar')).toHaveCount(0)
	})

	test('names the progress bar and the checklist ring in search results', async ({authenticatedPage: page}) => {
		await TaskFactory.create(1, {
			title: 'Paint the fence',
			percent_done: 0.29,
			description: '<ul data-type="taskList">' +
				'<li data-checked="true" data-type="taskItem"><p>Buy paint</p></li>' +
				'<li data-checked="false" data-type="taskItem"><p>Paint</p></li>' +
				'</ul>',
			project_id: 1,
		})

		await page.goto('/projects/1/1')
		await page.locator('.trigger-button').first().click()
		await page.locator('.quick-actions input').pressSequentially('fence')
		const result = page.locator('.quick-actions .results').filter({hasText: 'Paint the fence'})
		await expect(result.getByRole('progressbar', {name: 'Progress'})).toHaveAttribute('value', '29')
		await expect(result.getByRole('img', {name: 'Checklist: 1 of 2 done'})).toBeVisible()
	})
})
