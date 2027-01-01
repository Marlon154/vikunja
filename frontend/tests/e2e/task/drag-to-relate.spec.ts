import type {APIRequestContext, Locator, Page} from '@playwright/test'
import {test, expect} from '../../support/fixtures'
import {apiV1Url} from '../../support/apiUrl'
import {updateUserSettings} from '../../support/updateUserSettings'
import {BucketFactory} from '../../factories/bucket'
import {ProjectFactory} from '../../factories/project'
import {ProjectViewFactory} from '../../factories/project_view'
import {TaskFactory} from '../../factories/task'
import {TaskBucketFactory} from '../../factories/task_buckets'
import {TaskPositionFactory} from '../../factories/task_positions'
import {TaskRelationFactory} from '../../factories/task_relation'

const LIST = 1
const BOARD = 2
const TITLES = ['Renovate', 'Buy paint', 'Order curtains', 'Paint walls']
// The defaults offer a subtask after 400 ms and the other relations after 800 ms.
const HOLD_FOR_SUBTASK = 550
const HOLD_FOR_CHOICE = 1100

async function seed({buckets = [1, 1, 1, 1], parents = {}}: {buckets?: number[], parents?: Record<number, number>} = {}) {
	await ProjectFactory.create(1, {id: 1, title: 'Home'})
	await ProjectViewFactory.create(1, {id: LIST, project_id: 1, title: 'List', view_kind: 0, position: 100})
	await ProjectViewFactory.create(1, {
		id: BOARD,
		project_id: 1,
		title: 'Board',
		view_kind: 3,
		position: 200,
		bucket_configuration_mode: 1,
	}, false)
	await BucketFactory.create(2, {title: (i: number) => `Bucket ${i}`, project_view_id: BOARD})
	await TaskFactory.create(TITLES.length, {title: (i: number) => TITLES[i - 1], project_id: 1})
	await TaskPositionFactory.truncate()
	await TaskBucketFactory.truncate()
	await TaskRelationFactory.truncate()
	// Asymmetric, so a midpoint never equals the position a task already has.
	const positions = [100, 250, 300, 700]
	await TaskPositionFactory.seed(TaskPositionFactory.table, [LIST, BOARD].flatMap(view =>
		positions.map((position, index) => ({task_id: index + 1, project_view_id: view, position}))))
	await TaskBucketFactory.seed(TaskBucketFactory.table, buckets.map((bucket, index) => ({
		task_id: index + 1,
		bucket_id: bucket,
		project_view_id: BOARD,
	})))
	const relations = Object.entries(parents).flatMap(([child, parent]) => [
		{task_id: Number(child), other_task_id: parent, relation_kind: 'parenttask'},
		{task_id: parent, other_task_id: Number(child), relation_kind: 'subtask'},
	])
	if (relations.length > 0) {
		await TaskRelationFactory.seed(TaskRelationFactory.table, relations.map((relation, index) => ({
			id: index + 1,
			...relation,
			created_by_id: 1,
			created: new Date().toISOString(),
		})))
	}
}

const row = (page: Page, title: string) => page.locator('.tasks .single-task').filter({hasText: title})
const card = (page: Page, title: string) => page.locator('.kanban .task-item').filter({
	has: page.locator('h3', {hasText: title}),
})

async function dragOnto(page: Page, source: Locator, target: Locator, hold: number, atHeight = 0.5) {
	// The rows are there before the loading screen over them is gone.
	await expect(page.locator('.vikunja-loading')).toHaveCount(0)
	await source.scrollIntoViewIfNeeded()
	const from = (await source.boundingBox())!
	await page.mouse.move(from.x + 90, from.y + from.height / 2)
	await page.mouse.down()
	await page.mouse.move(from.x + 95, from.y + from.height / 2 + 5, {steps: 3})
	const to = (await target.boundingBox())!
	await page.mouse.move(to.x + 90, to.y + to.height * atHeight, {steps: 15})
	await page.waitForTimeout(hold)
}

async function relationsOf(apiContext: APIRequestContext, token: string, task: number) {
	const response = await apiContext.get(`${apiV1Url()}/tasks/${task}`, {
		headers: {Authorization: `Bearer ${token}`},
	})
	const {related_tasks} = await response.json()
	return Object.fromEntries(Object.entries(related_tasks as Record<string, {id: number}[]>)
		.map(([kind, tasks]) => [kind, tasks.map(({id}) => id).sort()]))
}

test.describe('Holding a dragged task on another one', () => {
	test('list: makes it a subtask, with undo', async ({authenticatedPage: page, apiContext, userToken}) => {
		await seed()
		await page.goto(`/projects/1/${LIST}`)

		await dragOnto(page, row(page, 'Buy paint'), row(page, 'Order curtains'), HOLD_FOR_SUBTASK)
		await expect(page.locator('[data-cy="relationDrop"]'))
			.toContainText('Make subtask')
		await page.mouse.up()

		const nested = page.locator('.subtask-nested').filter({hasText: 'Buy paint'})
		await expect(nested).toBeVisible()
		await expect.poll(() => relationsOf(apiContext, userToken, 2)).toEqual({parenttask: [3]})

		await page.locator('.vue-notification').getByRole('button', {name: 'Undo'}).click()
		await expect(nested).toHaveCount(0)
		await expect.poll(() => relationsOf(apiContext, userToken, 2)).toEqual({})
	})

	test('list: offers the other relations after a longer hold', async ({authenticatedPage: page, apiContext, userToken}) => {
		await seed()
		await page.goto(`/projects/1/${LIST}`)

		await dragOnto(page, row(page, 'Paint walls'), row(page, 'Buy paint'), HOLD_FOR_CHOICE)
		await expect(page.locator('.task-glance-tooltip')).toHaveCount(0)
		const zone = (await page.locator('[data-relation-zone="follows"]').boundingBox())!
		await page.mouse.move(zone.x + zone.width / 2, zone.y + zone.height / 2, {steps: 5})
		await page.mouse.up()

		await expect(page.locator('.vue-notification')).toContainText('"Paint walls" now comes after "Buy paint".')
		await expect.poll(() => relationsOf(apiContext, userToken, 4)).toEqual({follows: [2]})
	})

	test('list: a quick drop still sorts', async ({authenticatedPage: page, apiContext, userToken}) => {
		await seed()
		await page.goto(`/projects/1/${LIST}`)

		await dragOnto(page, row(page, 'Renovate'), row(page, 'Order curtains'), 0)
		await page.mouse.up()

		await expect(page.locator('.tasks .single-task')).toHaveText([/Buy paint/, /Order curtains/, /Renovate/, /Paint walls/])
		await page.reload()
		await expect(page.locator('.tasks .single-task')).toHaveText([/Buy paint/, /Order curtains/, /Renovate/, /Paint walls/])
		expect(await relationsOf(apiContext, userToken, 1)).toEqual({})
	})

	test('list: moves a child to another task, or out of its parent', async ({authenticatedPage: page, apiContext, userToken}) => {
		await seed({parents: {2: 1}})
		await page.goto(`/projects/1/${LIST}`)
		await expect(page.locator('.subtask-nested')).toHaveCount(1)

		await dragOnto(page, row(page, 'Buy paint'), row(page, 'Paint walls'), HOLD_FOR_SUBTASK)
		await page.mouse.up()
		await expect.poll(() => relationsOf(apiContext, userToken, 2)).toEqual({parenttask: [4]})
		await expect(page.locator('.tasks .single-task'))
			.toHaveText([/Renovate/, /Order curtains/, /Paint walls/, /Buy paint/])

		await dragOnto(page, row(page, 'Buy paint'), row(page, 'Order curtains'), 0, 0.1)
		await page.mouse.up()
		await expect.poll(() => relationsOf(apiContext, userToken, 2)).toEqual({})
		await page.reload()
		await expect(page.locator('.subtask-nested')).toHaveCount(0)
		await expect(page.locator('.tasks .single-task'))
			.toHaveText([/Renovate/, /Buy paint/, /Order curtains/, /Paint walls/])
	})

	test('asks whether the subtasks move too', async ({authenticatedPage: page, apiContext, userToken}) => {
		await seed({parents: {2: 1}})
		await page.goto(`/projects/1/${LIST}`)

		await dragOnto(page, row(page, 'Renovate'), row(page, 'Paint walls'), HOLD_FOR_SUBTASK)
		await page.mouse.up()
		await expect(page.locator('.modal-content')).toContainText('"Renovate" has 1 subtask.')
		await page.locator('[data-cy="moveOnlyTask"]').click()

		await expect.poll(() => relationsOf(apiContext, userToken, 1)).toEqual({parenttask: [4]})
		expect(await relationsOf(apiContext, userToken, 2)).toEqual({})

		await page.locator('.vue-notification').getByRole('button', {name: 'Undo'}).click()
		await expect.poll(() => relationsOf(apiContext, userToken, 1)).toEqual({subtask: [2]})

		await dragOnto(page, row(page, 'Renovate'), row(page, 'Paint walls'), HOLD_FOR_SUBTASK)
		await page.mouse.up()
		await page.locator('[data-cy="moveWithSubtasks"]').click()
		await expect.poll(() => relationsOf(apiContext, userToken, 1)).toEqual({parenttask: [4], subtask: [2]})
	})

	test('board: shows a subtask below its parent in the same column', async ({authenticatedPage: page, apiContext, userToken}) => {
		await seed({buckets: [1, 1, 1, 2]})
		await page.goto(`/projects/1/${BOARD}`)
		const column = page.locator('.kanban .bucket').first()

		await dragOnto(page, card(page, 'Order curtains'), card(page, 'Renovate'), HOLD_FOR_SUBTASK)
		await page.mouse.up()
		await expect.poll(() => relationsOf(apiContext, userToken, 3)).toEqual({parenttask: [1]})
		await expect(column.locator('.task-item h3')).toHaveText(['Renovate', 'Order curtains', 'Buy paint'])
		await expect(column.locator('.task-item.is-subtask h3')).toHaveText(['Order curtains'])
		await expect(card(page, 'Renovate').locator('.subtask-count')).toContainText('0 of 1')

		// In another column it names its parent instead.
		await dragOnto(page, card(page, 'Order curtains'), card(page, 'Paint walls'), 0, 0.7)
		// Coming in from the side it is first placed above, which moves the other card down.
		const below = (await card(page, 'Paint walls').boundingBox())!
		await page.mouse.move(below.x + 90, below.y + below.height * 0.95, {steps: 5})
		await page.mouse.up()
		const other = page.locator('.kanban .bucket').nth(1)
		await expect(other.locator('.task-item h3')).toHaveText(['Paint walls', 'Order curtains'])
		await expect(card(page, 'Order curtains').locator('.parent-task')).toContainText('Renovate')
		await page.reload()
		await expect(other.locator('.task-item h3')).toHaveText(['Paint walls', 'Order curtains'])
		expect(await relationsOf(apiContext, userToken, 3)).toEqual({parenttask: [1]})
	})

	test('board: a subtask dropped outside its parent is a task of its own', async ({authenticatedPage: page, apiContext, userToken}) => {
		await seed({parents: {3: 1}})
		await page.goto(`/projects/1/${BOARD}`)
		const titles = page.locator('.kanban .bucket').first().locator('.task-item h3')
		await expect(titles).toHaveText(['Renovate', 'Order curtains', 'Buy paint', 'Paint walls'])

		await dragOnto(page, card(page, 'Order curtains'), card(page, 'Buy paint'), 0)
		await page.mouse.up()

		await expect.poll(() => relationsOf(apiContext, userToken, 3)).toEqual({})
		await expect(titles).toHaveText(['Renovate', 'Buy paint', 'Order curtains', 'Paint walls'])
		await page.reload()
		await expect(titles).toHaveText(['Renovate', 'Buy paint', 'Order curtains', 'Paint walls'])
	})

	test('uses the hold time from the settings', async ({authenticatedPage: page, apiContext, userToken}) => {
		await seed()
		await page.goto('/user/settings/general')
		await page.locator('[data-cy="taskDrag_subtask_ms"]').fill('900')
		await expect(page.locator('[data-cy="taskDragSettings"]')).toContainText('longer than the time for a subtask')
		await page.locator('[data-cy="taskDrag_relations_ms"]').fill('1800')
		await page.locator('[data-cy="saveGeneralSettings"]').click()
		await expect(page.locator('.vue-notification')).toBeVisible()

		await page.goto(`/projects/1/${LIST}`)
		await dragOnto(page, row(page, 'Buy paint'), row(page, 'Order curtains'), HOLD_FOR_SUBTASK)
		await page.mouse.up()
		await expect(page.locator('.tasks .single-task')).toHaveText([/Renovate/, /Order curtains/, /Buy paint/, /Paint walls/])
		expect(await relationsOf(apiContext, userToken, 2)).toEqual({})
	})

	test('can be switched off', async ({authenticatedPage: page, apiContext, userToken}) => {
		await seed()
		await updateUserSettings(apiContext, userToken, {frontend_settings: {task_drag: {relate: false}}})
		await page.goto(`/projects/1/${LIST}`)

		await dragOnto(page, row(page, 'Buy paint'), row(page, 'Order curtains'), HOLD_FOR_CHOICE)
		await expect(page.locator('[data-cy="relationDrop"]')).toHaveCount(0)
		await page.mouse.up()
		expect(await relationsOf(apiContext, userToken, 2)).toEqual({})
	})
})
