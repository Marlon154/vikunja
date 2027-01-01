import {devices, type APIRequestContext, type Page} from '@playwright/test'
import {test, expect} from '../../support/fixtures'
import {apiV1Url} from '../../support/apiUrl'
import {BucketFactory} from '../../factories/bucket'
import {ProjectFactory} from '../../factories/project'
import {ProjectViewFactory} from '../../factories/project_view'
import {TaskFactory} from '../../factories/task'
import {TaskBucketFactory} from '../../factories/task_buckets'
import {TaskPositionFactory} from '../../factories/task_positions'
import {TaskRelationFactory} from '../../factories/task_relation'

const LIST = 1
const BOARD = 2
// How many cards the board loads per bucket and page.
const BUCKET_PAGE_SIZE = 25

interface SeedTask {
	title: string
	parent?: number
	done?: boolean
}

// The ids of the tasks are their place in this list, starting at 1.
const TASKS: SeedTask[] = [
	{title: 'Renovate'},
	{
		title: 'Buy paint',
		parent: 1,
	},
	{
		title: 'Compare colors',
		parent: 2,
	},
	{title: 'Order curtains'},
	{title: 'Water plants'},
]

async function seed(tasks: SeedTask[] = TASKS) {
	await ProjectFactory.create(1, {
		id: 1,
		title: 'Home',
	})
	await ProjectViewFactory.create(1, {
		id: LIST,
		project_id: 1,
		title: 'List',
		view_kind: 0,
		position: 100,
		// As in the list view every new project gets.
		filter: JSON.stringify({filter: 'done = false'}),
	})
	await ProjectViewFactory.create(1, {
		id: BOARD,
		project_id: 1,
		title: 'Board',
		view_kind: 3,
		position: 200,
		bucket_configuration_mode: 1,
	}, false)
	await BucketFactory.create(2, {
		title: (i: number) => `Bucket ${i}`,
		project_view_id: BOARD,
	})
	await TaskFactory.create(tasks.length, {
		title: (i: number) => tasks[i - 1].title,
		done: (i: number) => tasks[i - 1].done ?? false,
		project_id: 1,
	})
	await TaskPositionFactory.truncate()
	await TaskBucketFactory.truncate()
	await TaskRelationFactory.truncate()
	await TaskPositionFactory.seed(TaskPositionFactory.table, [LIST, BOARD].flatMap(view =>
		tasks.map((_, index) => ({
			task_id: index + 1,
			project_view_id: view,
			// Asymmetric, so a midpoint never equals the position a task already has.
			position: 100 * (index + 1) + 7 * index * index,
		}))))
	await TaskBucketFactory.seed(TaskBucketFactory.table, tasks.map((_, index) => ({
		task_id: index + 1,
		bucket_id: 1,
		project_view_id: BOARD,
	})))
	await TaskRelationFactory.seed(TaskRelationFactory.table, tasks
		.flatMap(({parent}, index) => parent === undefined ? [] : [
			{
				task_id: index + 1,
				other_task_id: parent,
				relation_kind: 'parenttask',
			},
			{
				task_id: parent,
				other_task_id: index + 1,
				relation_kind: 'subtask',
			},
		])
		.map((relation, index) => ({
			id: index + 1,
			...relation,
			created_by_id: 1,
			created: new Date().toISOString(),
		})))
}

const rows = (page: Page) => page.locator('.tasks .single-task .task-link')
const row = (page: Page, title: string) => page.locator('.tasks .single-task').filter({hasText: title})
const column = (page: Page) => page.locator('.kanban .bucket').first()
const cards = (page: Page) => column(page).locator('.task-item:visible h3')
const card = (page: Page, title: string) => column(page).locator('.task-item').filter({
	has: page.locator('h3', {hasText: title}),
})

async function parentsOf(apiContext: APIRequestContext, token: string, task: number) {
	const response = await apiContext.get(`${apiV1Url()}/tasks/${task}`, {
		headers: {Authorization: `Bearer ${token}`},
	})
	const {related_tasks} = await response.json()
	return (related_tasks.parenttask ?? []).map(({id}: {id: number}) => id)
}

test.describe('Collapsing subtasks', () => {
	test('list: collapses at any level and remembers it', async ({authenticatedPage: page}) => {
		await seed()
		await page.goto(`/projects/1/${LIST}`)
		await expect(rows(page)).toHaveText(['Renovate', 'Buy paint', 'Compare colors', 'Order curtains', 'Water plants'])
		await expect(row(page, 'Order curtains').locator('.subtask-toggle')).toHaveCount(0)

		const inner = row(page, 'Buy paint').locator('.subtask-toggle')
		await expect(inner).toHaveAttribute('aria-expanded', 'true')
		await inner.click()
		await expect(inner).toHaveAttribute('aria-expanded', 'false')
		await expect(rows(page)).toHaveText(['Renovate', 'Buy paint', 'Order curtains', 'Water plants'])

		const outer = row(page, 'Renovate').locator('.subtask-toggle')
		await outer.focus()
		await page.keyboard.press('Enter')
		await expect(rows(page)).toHaveText(['Renovate', 'Order curtains', 'Water plants'])
		await expect(page).toHaveURL(new RegExp(`/projects/1/${LIST}`))

		await page.reload()
		await expect(rows(page)).toHaveText(['Renovate', 'Order curtains', 'Water plants'])
		await outer.click()
		await expect(rows(page)).toHaveText(['Renovate', 'Buy paint', 'Order curtains', 'Water plants'])
	})

	test('list: a range across collapsed subtasks does not select them', async ({authenticatedPage: page}) => {
		await seed()
		await page.goto(`/projects/1/${LIST}`)
		await row(page, 'Renovate').locator('.subtask-toggle').click()
		await expect(rows(page)).toHaveCount(3)

		const position = {
			x: 500,
			y: 10,
		}
		await row(page, 'Renovate').click({
			modifiers: ['ControlOrMeta'],
			position,
		})
		await row(page, 'Order curtains').click({
			modifiers: ['Shift'],
			position,
		})

		await expect(page.locator('.single-task[data-selected="true"]')).toHaveCount(2)
		await row(page, 'Renovate').locator('.subtask-toggle').click()
		await expect(rows(page)).toHaveCount(5)
		await expect(page.locator('.single-task[data-selected="true"]')).toHaveCount(2)
	})

	test('list: leaves out done subtasks like other done tasks', async ({authenticatedPage: page}) => {
		await seed([
			{title: 'Renovate'},
			{
				title: 'Buy paint',
				parent: 1,
				done: true,
			},
			{
				title: 'Clean brushes',
				parent: 2,
			},
			{
				title: 'Paint walls',
				parent: 1,
			},
			{
				title: 'Order curtains',
				done: true,
			},
		])
		await page.goto(`/projects/1/${LIST}`)

		// The open task below the done one stays, as a task of its own.
		await expect(rows(page)).toHaveText(['Renovate', 'Paint walls', 'Clean brushes'])
		await expect(page.locator('.subtask-nested .task-link')).toHaveText(['Paint walls'])
		await expect(row(page, 'Renovate').locator('.subtask-toggle')).toContainText('1/2')
	})

	test('board: collapses below the parent and remembers it', async ({authenticatedPage: page}) => {
		await seed()
		await page.goto(`/projects/1/${BOARD}`)
		await expect(cards(page)).toHaveText(['Renovate', 'Buy paint', 'Compare colors', 'Order curtains', 'Water plants'])

		const toggle = card(page, 'Renovate').locator('.subtask-toggle')
		await expect(toggle).toContainText('0 of 1')
		await toggle.click()
		await expect(cards(page)).toHaveText(['Renovate', 'Order curtains', 'Water plants'])
		await expect(page).toHaveURL(new RegExp(`/projects/1/${BOARD}`))

		await page.reload()
		await expect(cards(page)).toHaveText(['Renovate', 'Order curtains', 'Water plants'])
		await toggle.click()
		await expect(cards(page)).toHaveText(['Renovate', 'Buy paint', 'Compare colors', 'Order curtains', 'Water plants'])
	})

	test('board: a card dropped below a collapsed parent keeps the subtasks together', async ({authenticatedPage: page, apiContext, userToken}) => {
		await seed()
		await page.goto(`/projects/1/${BOARD}`)
		await card(page, 'Renovate').locator('.subtask-toggle').click()
		await expect(cards(page)).toHaveText(['Renovate', 'Order curtains', 'Water plants'])
		await expect(page.locator('.vikunja-loading')).toHaveCount(0)

		const from = (await card(page, 'Water plants').boundingBox())!
		const to = (await card(page, 'Order curtains').boundingBox())!
		await page.mouse.move(from.x + 90, from.y + from.height / 2)
		await page.mouse.down()
		await page.mouse.move(from.x + 95, from.y + from.height / 2 - 5, {steps: 3})
		await page.mouse.move(to.x + 90, to.y + to.height * 0.1, {steps: 15})
		const saved = page.waitForResponse(response =>
			response.url().includes('/position') && response.request().method() !== 'OPTIONS')
		await page.mouse.up()
		expect((await saved).ok()).toBe(true)

		await expect(cards(page)).toHaveText(['Renovate', 'Water plants', 'Order curtains'])
		await page.reload()
		await expect(cards(page)).toHaveText(['Renovate', 'Water plants', 'Order curtains'])
		await card(page, 'Renovate').locator('.subtask-toggle').click()
		await expect(cards(page)).toHaveText(['Renovate', 'Buy paint', 'Compare colors', 'Water plants', 'Order curtains'])
		expect(await parentsOf(apiContext, userToken, 5)).toEqual([])
		expect(await parentsOf(apiContext, userToken, 2)).toEqual([1])
	})

	test('board: loads more cards when collapsing leaves the column without a scrollbar', async ({authenticatedPage: page}) => {
		await seed([
			{title: 'Renovate'},
			...Array.from({length: BUCKET_PAGE_SIZE - 1}, (_, index) => ({
				title: `Step ${index + 1}`,
				parent: 1,
			})),
			{title: 'On the next page'},
		])
		await page.goto(`/projects/1/${BOARD}`)
		await expect(cards(page)).toHaveCount(BUCKET_PAGE_SIZE)

		await card(page, 'Renovate').locator('.subtask-toggle').click()

		await expect(cards(page)).toHaveText(['Renovate', 'On the next page'])
	})
})

test.describe('Collapsing subtasks on a touch device', () => {
	const {defaultBrowserType, ...phone} = devices['Pixel 7']
	test.use(phone)

	test('board: tapping the toggle does not open the task', async ({authenticatedPage: page}) => {
		await seed()
		await page.goto(`/projects/1/${BOARD}`)
		await expect(cards(page)).toHaveCount(5)

		await card(page, 'Renovate').locator('.subtask-toggle').tap()

		await expect(cards(page)).toHaveText(['Renovate', 'Order curtains', 'Water plants'])
		await expect(page).toHaveURL(new RegExp(`/projects/1/${BOARD}`))
	})
})
