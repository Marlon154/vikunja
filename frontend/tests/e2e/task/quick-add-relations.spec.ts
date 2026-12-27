import type {Page} from '@playwright/test'
import {test, expect} from '../../support/fixtures'
import {ProjectFactory} from '../../factories/project'
import {TaskFactory} from '../../factories/task'
import {TaskRelationFactory} from '../../factories/task_relation'
import {createDefaultViews} from '../project/prepareProjects'

const options = (page: Page) => page.locator('.quick-add-suggestions.is-open').getByRole('option')
const relationsHeading = (page: Page) => page.locator('.task-relations, .related-tasks')

test.describe('Relations in quick add', () => {
	test.beforeEach(async () => {
		await ProjectFactory.create(1, {id: 1, title: 'Home'})
		await createDefaultViews(1)
		await TaskRelationFactory.truncate()
		await TaskFactory.create(3, {
			title: (i: number) => ['Buy paint', 'Renovate', 'Buy brushes'][i - 1],
			done: (i: number) => i === 3,
			project_id: 1,
		})
	})

	test('suggests open tasks and creates the new one after the picked one', async ({authenticatedPage: page}) => {
		await page.goto('/projects/1/1')
		const input = page.locator('.task-add textarea')

		await input.pressSequentially('Paint walls after:buy')
		await expect(options(page)).toHaveText(['Buy paint'])
		await input.press('Enter')
		await expect(input).toHaveValue('Paint walls after:"Buy paint" ')
		await expect(page.locator('.quick-add-preview')).toContainText(/Do after\s*Buy paint/)

		await input.press('Enter')
		await expect(input).toHaveValue('')
		await page.locator('.tasks .task').getByText('Paint walls', {exact: true}).click()
		await expect(page).toHaveURL(/\/tasks\/\d+/)
		await expect(relationsHeading(page).first()).toContainText(/Follows\s*.*Buy paint/s)
	})

	for (const typed of ['related:Buy pa', 'related: buy']) {
		test(`suggests tasks for a name typed like "${typed}"`, async ({authenticatedPage: page}) => {
			await page.goto('/projects/1/1')
			const input = page.locator('.task-add textarea')

			await input.pressSequentially(`Paint walls ${typed}`)
			await expect(options(page)).toHaveText(['Buy paint'])
			await input.press('Enter')
			await expect(input).toHaveValue('Paint walls related:"Buy paint" ')
			await expect(page.locator('.quick-add-preview')).toContainText(/Related to\s*Buy paint/)
		})
	}

	test('suggests the words for relations', async ({authenticatedPage: page}) => {
		await page.goto('/projects/1/1')
		const input = page.locator('.task-add textarea')

		await input.pressSequentially('Paint walls rel')
		await expect(options(page)).toHaveText([/^related:\s*Related to/])
		await input.press('Tab')
		await expect(input).toHaveValue('Paint walls related:')
		await expect(options(page)).toHaveText(['Buy paint', 'Renovate'])
		await input.press('ArrowDown')
		await input.press('Enter')
		await expect(input).toHaveValue('Paint walls related:Renovate ')

		// They are ordinary words too, so Enter creates the task.
		await input.fill('')
		await input.pressSequentially('Look after')
		await expect(options(page)).toHaveText([/^after:/])
		await input.press('Enter')
		await expect(page.locator('.tasks .task').getByText('Look after', {exact: true})).toBeVisible()
	})

	test('puts a new task below its parent in the list', async ({authenticatedPage: page}) => {
		await page.goto('/projects/1/1')
		const input = page.locator('.task-add textarea')
		await input.fill('Paint walls under:Renovate ')
		await expect(page.locator('.quick-add-preview')).toContainText(/Subtask of\s*Renovate/)
		await input.press('Enter')

		const parent = page.locator('.tasks > * ', {hasText: 'Renovate'}).first()
		await expect(parent).toContainText('Paint walls')
		await page.reload()
		await expect(parent).toContainText('Paint walls')
	})

	test('says when no task has that name and keeps it in the title', async ({authenticatedPage: page}) => {
		await page.goto('/projects/1/1')
		const input = page.locator('.task-add textarea')
		await input.fill('Call Anna after:lunch ')
		await expect(page.locator('.quick-add-preview')).toContainText('no task “lunch”, stays in the title')
		await input.press('Enter')
		await expect(page.locator('.tasks .task', {hasText: 'Call Anna after:lunch'})).toBeVisible()
	})
})
