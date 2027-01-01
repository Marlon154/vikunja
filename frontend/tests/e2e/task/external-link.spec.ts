import {devices, type Locator, type Page} from '@playwright/test'
import dayjs from 'dayjs'

import {test, expect} from '../../support/fixtures'
import {BucketFactory} from '../../factories/bucket'
import {ProjectFactory} from '../../factories/project'
import {TaskFactory} from '../../factories/task'
import {TaskBucketFactory} from '../../factories/task_buckets'
import {createDefaultViews} from '../project/prepareProjects'

const TITLE_URL = 'https://title.example/some/page'
const DESCRIPTION_URL = 'https://description.example/other'

async function mockExternalPages(page: Page) {
	await page.context().route(/^https:\/\/[a-z]+\.example\//, route => route.fulfill({
		contentType: 'text/html',
		body: 'External page',
	}))
}

async function createProject(): Promise<number> {
	const projects = await ProjectFactory.create(1)
	const views = await createDefaultViews(projects[0].id as number)
	return views[3].id as number
}

async function createTaskOnBoard(title: string, kanbanViewId: number) {
	const buckets = await BucketFactory.create(1, {
		project_view_id: kanbanViewId,
	})
	const tasks = await TaskFactory.create(1, {title})
	await TaskBucketFactory.create(1, {
		task_id: tasks[0].id,
		bucket_id: buckets[0].id,
		project_view_id: kanbanViewId,
	})
}

async function expectToOpenInNewTab(page: Page, link: Locator, url: string, action: 'click' | 'tap' = 'click') {
	const urlBefore = page.url()
	const popupPromise = page.waitForEvent('popup')
	await link[action]()
	const popup = await popupPromise
	await popup.waitForURL(url)
	await popup.close()
	expect(page.url()).toBe(urlBefore)
}

test.describe('Task external link', () => {
	let kanbanViewId: number

	test.beforeEach(async ({authenticatedPage: page}) => {
		await mockExternalPages(page)
		kanbanViewId = await createProject()
	})

	test('Opens the link from the title in the list without opening the task', async ({authenticatedPage: page}) => {
		await TaskFactory.create(1, {
			title: `Read ${TITLE_URL}`,
			description: `<p><a href="${DESCRIPTION_URL}">Other</a></p>`,
		})

		await page.goto('/projects/1/1')

		const link = page.locator('.tasks .task').getByRole('link', {name: 'Open title.example'})
		await expectToOpenInNewTab(page, link, TITLE_URL)
	})

	test('Falls back to the link from the description', async ({authenticatedPage: page}) => {
		await TaskFactory.create(1, {
			title: 'Book tickets',
			description: `<p><a href="${DESCRIPTION_URL}">Book here</a></p>`,
		})

		await page.goto('/projects/1/1')

		const link = page.locator('.tasks .task').getByRole('link', {name: 'Open description.example'})
		await expectToOpenInNewTab(page, link, DESCRIPTION_URL)
	})

	test('Shows no link for a task without one', async ({authenticatedPage: page}) => {
		await TaskFactory.create(1, {
			title: 'Water the plants',
			description: '<p>All of them</p>',
		})

		await page.goto('/projects/1/1')

		await expect(page.locator('.tasks .task')).toContainText('Water the plants')
		await expect(page.locator('.tasks .task .task-external-link')).toHaveCount(0)
	})

	test('Keeps the link reachable when a long title is cut off', async ({authenticatedPage: page}) => {
		await page.setViewportSize({
			width: 390,
			height: 844,
		})
		await TaskFactory.create(1, {
			title: `${TITLE_URL}?${'parameter=value&'.repeat(14)}`,
		})

		await page.goto('/projects/1/1')

		// Unlike toBeVisible, this accounts for being clipped by the title's line clamp.
		await expect(page.locator('.tasks .task .task-external-link')).toBeInViewport({ratio: 1})
	})

	test('Opens the link from a kanban card without opening the task', async ({authenticatedPage: page}) => {
		await createTaskOnBoard(TITLE_URL, kanbanViewId)

		await page.goto(`/projects/1/${kanbanViewId}`)

		const link = page.locator('.kanban .task').getByRole('link', {name: 'Open title.example'})
		await expectToOpenInNewTab(page, link, TITLE_URL)
	})

	test('Shows the end of a long host, which tells whose site it is', async ({authenticatedPage: page}) => {
		const host = 'login.microsoftonline.com.session-check.attacker.example'
		await createTaskOnBoard(`https://${host}/`, kanbanViewId)

		await page.goto(`/projects/1/${kanbanViewId}`)

		const label = page.locator('.kanban .task .task-external-link .host')
		await expect(label).toHaveText(host)
		const hidden = await label.evaluate(element => {
			const box = element.getBoundingClientRect()
			const text = document.createRange()
			text.selectNodeContents(element)
			const {left, right} = text.getBoundingClientRect()
			return {
				atStart: box.left - left,
				atEnd: right - box.right,
			}
		})
		expect(hidden.atStart).toBeGreaterThan(20)
		expect(hidden.atEnd).toBeLessThanOrEqual(1)
	})

	test('Opens the link from the Focus list on the overview', async ({authenticatedPage: page}) => {
		await TaskFactory.create(1, {
			title: TITLE_URL,
			due_date: dayjs().subtract(2, 'day').toISOString(),
		})

		await page.goto('/')

		const link = page.getByTestId('focusNeedsNow').getByRole('link', {name: 'Open title.example'})
		await expectToOpenInNewTab(page, link, TITLE_URL)
	})

	test('Shows the link in the task detail once it is added to the title', async ({authenticatedPage: page}) => {
		const tasks = await TaskFactory.create(1, {
			title: 'Read this',
		})

		await page.goto(`/tasks/${tasks[0].id}`)

		const title = page.locator('.task-view h1.title.input')
		const link = page.locator('.task-view .heading').getByRole('link', {name: 'Open title.example'})
		await expect(title).toContainText('Read this')
		await expect(link).toHaveCount(0)

		await title.fill(`Read this ${TITLE_URL}`)
		await title.press('Enter')
		await expect(link).toBeVisible()

		await page.reload()
		await expectToOpenInNewTab(page, link, TITLE_URL)
	})
})

test.describe('Task external link on a touch device', () => {
	const {defaultBrowserType, ...phone} = devices['Pixel 7']
	test.use(phone)

	// The drag handle covers the whole card there.
	test('Opens the link from a kanban card', async ({authenticatedPage: page}) => {
		await mockExternalPages(page)
		const kanbanViewId = await createProject()
		await createTaskOnBoard(TITLE_URL, kanbanViewId)

		await page.goto(`/projects/1/${kanbanViewId}`)

		const link = page.locator('.kanban .task').getByRole('link', {name: 'Open title.example'})
		await expectToOpenInNewTab(page, link, TITLE_URL, 'tap')
	})
})
