import type {APIRequestContext} from '@playwright/test'
import {test, expect} from '../../support/fixtures'
import {TaskFactory} from '../../factories/task'
import {createProjects} from '../project/prepareProjects'

async function serverTasks(apiContext: APIRequestContext, token: string) {
	const response = await apiContext.get('/api/v2/tasks', {headers: {Authorization: `Bearer ${token}`}})
	expect(response.ok()).toBe(true)
	return (await response.json()).items as {id: number, title: string, done: boolean}[]
}

test.describe('Offline', () => {
	test('Queues task edits and new tasks offline and sends them on reconnect', async ({
		authenticatedPage: page,
		apiContext,
		userToken,
	}) => {
		await createProjects(1)
		await TaskFactory.create(1, {
			id: 1,
			project_id: 1,
			title: 'Water plants',
			done: false,
		})

		await page.goto('/projects/1/1')
		// Opens the detail in-app while online: this build has no service worker to precache its code.
		await page.locator('.tasks .task .tasktext').filter({hasText: 'Water plants'}).click()
		await expect(page.locator('.task-view h1.title.input')).toContainText('Water plants')
		await page.goBack()
		await expect(page.locator('.tasks .task .tasktext').first()).toContainText('Water plants')

		await page.context().setOffline(true)
		await expect(page.getByTestId('offline-banner')).toContainText('You\'re offline')

		await page.locator('.tasks .task .fancy-checkbox').first().click()
		await page.locator('.task-add textarea').fill('Buy soil')
		await page.locator('.task-add textarea').press('Enter')
		await expect(page.locator('.tasks .task .tasktext').first()).toContainText('Buy soil')
		await expect(page.getByTestId('offline-banner')).toContainText('2 changes waiting to sync')

		// A task created offline opens and edits from the cache.
		await page.locator('.tasks .task .tasktext').filter({hasText: 'Buy soil'}).click()
		const title = page.locator('.task-view h1.title.input')
		await expect(title).toContainText('Buy soil')
		await title.fill('Buy potting soil')
		await title.press('Enter')
		await expect(page.getByTestId('offline-banner')).toContainText('2 changes waiting to sync')

		// Nothing has reached the server yet.
		expect(await serverTasks(apiContext, userToken)).toEqual([
			expect.objectContaining({title: 'Water plants', done: false}),
		])

		await page.context().setOffline(false)
		await expect(page.getByTestId('offline-banner')).toHaveCount(0)
		// The detail of the task created offline now shows its real id.
		await expect(page).toHaveURL(/\/tasks\/\d+$/)
		await expect(title).toContainText('Buy potting soil')

		const tasks = await serverTasks(apiContext, userToken)
		expect(tasks).toEqual(expect.arrayContaining([
			expect.objectContaining({title: 'Water plants', done: true}),
			expect.objectContaining({title: 'Buy potting soil', done: false}),
		]))
		expect(tasks).toHaveLength(2)

		await page.reload()
		await expect(title).toContainText('Buy potting soil')
	})

	test('Refuses changes that need the server while offline', async ({authenticatedPage: page}) => {
		await createProjects(1)
		await TaskFactory.create(1, {
			id: 1,
			project_id: 1,
			title: 'Water plants',
		})

		await page.goto('/projects/1/1')
		await expect(page.locator('.tasks .task .tasktext').first()).toContainText('Water plants')
		await page.context().setOffline(true)

		await page.locator('.task-add textarea').fill('Repot *garden')
		// Enter would pick the label suggestion instead of submitting.
		await page.locator('.task-add .button').filter({hasText: 'Add'}).click()

		await expect(page.locator('.global-notification')).toContainText('Labels, assignees, places and related tasks can\'t be added offline')
		await expect(page.locator('.task-add textarea')).toHaveValue('Repot *garden')
		await expect(page.getByTestId('offline-banner')).not.toContainText('waiting to sync')
	})
})
