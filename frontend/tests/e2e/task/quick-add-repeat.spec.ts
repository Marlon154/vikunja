import {test, expect} from '../../support/fixtures'
import {ProjectFactory} from '../../factories/project'
import {createDefaultViews} from '../project/prepareProjects'
import {SECONDS_A_WEEK} from '../../../src/constants/date'

test.describe('Quick add repeating tasks', () => {
	test('Creates a weekly task due on monday from "every monday"', async ({
		authenticatedPage: page,
		apiContext,
		userToken,
	}) => {
		const project = (await ProjectFactory.create(1))[0]
		await createDefaultViews(project.id)
		await page.goto(`/projects/${project.id}/1`)

		await page.locator('.input[placeholder="Add a task…"]').fill('Water plants every monday')
		const createTaskPromise = page.waitForResponse(response =>
			response.url().includes('/tasks/bulk') &&
			response.request().method() === 'POST',
		)
		await page.locator('.button').filter({hasText: 'Add'}).click()
		await createTaskPromise

		await page.reload()
		const taskLink = page.locator('.tasks .task a.task-link').filter({hasText: 'Water plants'})
		await expect(taskLink).toHaveText('Water plants')

		const taskId = (await taskLink.getAttribute('href'))?.match(/\/tasks\/(\d+)/)?.[1]
		const response = await apiContext.get(`/api/v2/tasks/${taskId}`, {
			headers: {Authorization: `Bearer ${userToken}`},
		})
		const task = await response.json()
		expect(task.title).toBe('Water plants')
		expect(task.repeat_after).toBe(SECONDS_A_WEEK)
		const dueDay = await page.evaluate(date => new Date(date).getDay(), task.due_date)
		expect(dueDay).toBe(1)
	})
})
