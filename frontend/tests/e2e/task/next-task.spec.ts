import dayjs from 'dayjs'
import {test, expect} from '../../support/fixtures'
import {ProjectFactory} from '../../factories/project'
import {ProjectViewFactory} from '../../factories/project_view'
import {TaskFactory} from '../../factories/task'
import {TaskRelationFactory} from '../../factories/task_relation'

test.describe('Tasks that wait for others', () => {
	test.beforeEach(async () => {
		await ProjectFactory.create(1, {id: 1, title: 'Home'})
		await ProjectViewFactory.create(1, {id: 1, project_id: 1, view_kind: 0})
		const due_date = dayjs().subtract(1, 'day').toISOString()
		await TaskFactory.create(2, {
			title: (i: number) => ['Paint walls', 'Buy paint'][i - 1],
			priority: (i: number) => [5, 1][i - 1],
			due_date,
			project_id: 1,
		})
		const created = new Date().toISOString()
		await TaskRelationFactory.seed(TaskRelationFactory.table, [
			{id: 1, task_id: 1, other_task_id: 2, relation_kind: 'blocked', created_by_id: 1, created},
			{id: 2, task_id: 2, other_task_id: 1, relation_kind: 'blocking', created_by_id: 1, created},
		])
	})

	test('come last in Focus until the other one is done, which then names them', async ({authenticatedPage: page}) => {
		await page.goto('/')
		const rows = page.locator('[data-cy="focusNeedsNow"] .focus-task')
		await expect(rows).toHaveText([/Buy paint/, /Paint walls.*Waiting for Buy paint/s])

		await rows.first().locator('.focus-task-check label').click()

		await expect(page.locator('.vue-notification')).toContainText('Up next: Paint walls')
		await expect(rows).toHaveText([/Paint walls/])
		await expect(rows).not.toContainText('Waiting for')

		await page.locator('.vue-notification').getByRole('button', {name: 'Plan next'}).click()
		await expect(page).toHaveURL(/\/planner/)
		await expect(page.locator('.placement-bar')).toContainText('Choose a time for “Paint walls”')
		await expect(page).not.toHaveURL(/plan=/)
	})

	test('are named when the other one is completed in the list', async ({authenticatedPage: page}) => {
		await page.goto('/projects/1/1')
		await page.locator('.single-task', {hasText: 'Buy paint'}).locator('.base-checkbox__label').click()

		const toast = page.locator('.vue-notification')
		await expect(toast).toContainText('Up next: Paint walls')
		await toast.getByRole('button', {name: 'Open next'}).click()
		await expect(page).toHaveURL(/\/tasks\/1/)
	})
})
