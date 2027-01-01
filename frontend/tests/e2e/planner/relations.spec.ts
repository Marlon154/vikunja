import {test, expect} from '../../support/fixtures'
import type {APIRequestContext, Page} from '@playwright/test'
import dayjs from 'dayjs'

import {apiV1Url} from '../../support/apiUrl'
import {ProjectFactory} from '../../factories/project'
import {ProjectViewFactory} from '../../factories/project_view'
import {TaskFactory} from '../../factories/task'
import {TaskRelationFactory} from '../../factories/task_relation'

const PX_PER_HOUR = 60
const HOUR = 3600
const todayAt = (hour: number) => dayjs().startOf('day').hour(hour).toISOString()

type Relation = [task: number, kind: string, inverse: string, other: number]

async function relate(...relations: Relation[]) {
	await TaskRelationFactory.truncate()
	const created = new Date().toISOString()
	await TaskRelationFactory.seed(TaskRelationFactory.table, relations.flatMap(([task, kind, inverse, other], index) => [
		{id: index * 2 + 1, task_id: task, other_task_id: other, relation_kind: kind, created_by_id: 1, created},
		{id: index * 2 + 2, task_id: other, other_task_id: task, relation_kind: inverse, created_by_id: 1, created},
	]))
}

const task = (id: number, title: string, data = {}) => TaskFactory.create(1, {id, title, project_id: 1, ...data}, false)

async function openDay(page: Page) {
	await page.addInitScript(pxPerHour => {
		localStorage.setItem('planner-px-per-hour', String(pxPerHour))
		localStorage.setItem('planner-user-zoomed', 'true')
	}, PX_PER_HOUR)
	await page.goto(`/planner?mode=day&date=${dayjs().format('YYYY-MM-DD')}`)
	await expect(page.locator('.calendar-grid')).toBeVisible()
	await expect(page.locator('.vikunja-loading')).toHaveCount(0)
}

async function datesOf(apiContext: APIRequestContext, token: string, id: number) {
	const response = await apiContext.get(`${apiV1Url()}/tasks/${id}`, {headers: {Authorization: `Bearer ${token}`}})
	const {start_date, end_date} = await response.json()
	return [start_date, end_date].map(date => date.startsWith('0001') ? null : dayjs(date).format('HH:mm'))
}

test.describe('Planner relations', () => {
	test.beforeEach(async () => {
		await ProjectFactory.create(1, {id: 1, title: 'Home'})
		await ProjectViewFactory.create(1, {id: 1, project_id: 1, view_kind: 0})
		await TaskFactory.truncate()
	})

	test('shows what a task belongs to and waits for', async ({authenticatedPage: page}) => {
		await task(1, 'Renovate')
		await task(2, 'Buy paint')
		await task(3, 'Paint walls', {start_date: todayAt(10), end_date: todayAt(12)})
		await relate([2, 'parenttask', 'subtask', 1], [3, 'parenttask', 'subtask', 1], [3, 'blocked', 'blocking', 2])
		await openDay(page)

		const rows = page.locator('.planner-sidebar .sidebar-task')
		await expect(rows).toHaveText([/Renovate.*0\/2/s, /Buy paint/])
		const block = page.locator('.calendar-block', {hasText: 'Paint walls'})
		await expect(block).toContainText('Waiting for Buy paint')
		await expect(block).toContainText('Renovate')

		await block.hover()
		await expect(page.locator('.is-linked-task')).toHaveCount(2)
	})

	test('plans the subtasks of a parent one after another, with one undo', async ({authenticatedPage: page, apiContext, userToken}) => {
		await task(1, 'Renovate')
		await task(2, 'Paint walls', {duration: 2 * HOUR})
		await task(3, 'Buy paint', {duration: HOUR})
		await relate([2, 'parenttask', 'subtask', 1], [3, 'parenttask', 'subtask', 1], [2, 'follows', 'precedes', 3])
		await openDay(page)

		await page.locator('.sidebar-task', {hasText: 'Renovate'}).first().locator('.task-plan').click()
		const column = page.locator('.day-column').first()
		await column.evaluate((element, y) => element.closest('.grid-body')!.scrollTop = y - 100, 9 * PX_PER_HOUR)
		const box = (await column.boundingBox())!
		await page.mouse.click(box.x + box.width / 2, box.y + 9 * PX_PER_HOUR + 5)

		await expect(page.locator('[data-cy="planSequence"] li')).toHaveText([/09:00.*10:00.*Buy paint/, /10:00.*12:00.*Paint walls/])
		await page.locator('[data-cy="planSubtasks"]').click()
		await expect(page.locator('.calendar-block')).toHaveCount(2)
		await expect.poll(() => datesOf(apiContext, userToken, 3)).toEqual(['09:00', '10:00'])
		await expect.poll(() => datesOf(apiContext, userToken, 2)).toEqual(['10:00', '12:00'])
		expect(await datesOf(apiContext, userToken, 1)).toEqual([null, null])

		await page.locator('.vue-notification').getByRole('button', {name: 'Undo'}).click()
		await expect(page.locator('.calendar-block')).toHaveCount(0)
		await expect.poll(() => datesOf(apiContext, userToken, 2)).toEqual([null, null])
	})

	test('warns about a task planned before the one it waits for, and moves it', async ({authenticatedPage: page, apiContext, userToken}) => {
		await task(1, 'Buy paint', {start_date: todayAt(10), end_date: todayAt(12)})
		await task(2, 'Paint walls', {start_date: todayAt(9), end_date: todayAt(11)})
		await relate([2, 'blocked', 'blocking', 1])
		await openDay(page)

		const warning = page.locator('[data-cy="plannerOrderWarning"]')
		await expect(warning).toHaveCount(1)
		await warning.click()

		await expect(warning).toHaveCount(0)
		await expect.poll(() => datesOf(apiContext, userToken, 2)).toEqual(['12:00', '14:00'])
		await expect(page).toHaveURL(/\/planner/)
	})

	test.describe('collapsing subtasks in the sidebar', () => {
		const titles = (page: Page) => page.locator('.planner-sidebar .task-title')
		const toggleOf = (page: Page, title: string) => page.locator('.sidebar-task')
			.filter({has: page.locator('.task-title', {hasText: title})})
			.locator('.subtask-toggle')

		test.beforeEach(async () => {
			await task(1, 'Renovate')
			await task(2, 'Buy paint', {duration: HOUR})
			await task(3, 'Compare colors', {duration: HOUR})
			await task(4, 'Order curtains')
			await relate([2, 'parenttask', 'subtask', 1], [3, 'parenttask', 'subtask', 2])
		})

		test('works at any level and is shared with the list', async ({authenticatedPage: page}) => {
			await openDay(page)
			await expect(titles(page)).toHaveText(['Renovate', 'Buy paint', 'Compare colors', 'Order curtains'])
			await expect(toggleOf(page, 'Order curtains')).toHaveCount(0)
			await expect(toggleOf(page, 'Compare colors')).toHaveCount(0)

			await toggleOf(page, 'Buy paint').click()
			await expect(titles(page)).toHaveText(['Renovate', 'Buy paint', 'Order curtains'])
			await expect(toggleOf(page, 'Buy paint')).toHaveAttribute('aria-expanded', 'false')

			for (const key of ['Enter', 'Space', 'Enter']) {
				await toggleOf(page, 'Renovate').press(key)
			}
			await expect(titles(page)).toHaveText(['Renovate', 'Order curtains'])
			// Neither a click nor a key on the button opened the task.
			await expect(page).toHaveURL(/\/planner/)
			// The time still to plan doesn't depend on what is folded away.
			await expect(page.locator('.sidebar-total')).toHaveText('2h')

			await page.goto('/projects/1/1')
			await expect(page.locator('.tasks .single-task .task-link')).toHaveText(['Renovate', 'Order curtains'])
			await page.locator('.single-task', {hasText: 'Renovate'}).locator('.subtask-toggle').click()
			await expect(page.locator('.tasks .single-task .task-link')).toHaveText(['Renovate', 'Buy paint', 'Order curtains'])

			await openDay(page)
			await expect(titles(page)).toHaveText(['Renovate', 'Buy paint', 'Order curtains'])
		})

		test.describe('on a phone', () => {
			test.use({viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true})

			test('has a button large enough for a finger', async ({authenticatedPage: page}) => {
				await openDay(page)
				await page.locator('.sidebar-toggle').click()
				await expect(titles(page)).toHaveCount(4)

				// 44px high around its middle, although it looks smaller.
				const toggle = toggleOf(page, 'Renovate')
				const {width, height} = (await toggle.boundingBox())!
				expect(width).toBeGreaterThanOrEqual(44)
				await toggle.tap({position: {x: width / 2, y: height / 2 - 21}})
				await expect(titles(page)).toHaveText(['Renovate', 'Order curtains'])
				await toggle.tap({position: {x: width / 2, y: height / 2 + 21}})
				await expect(titles(page)).toHaveCount(4)
				await expect(page).toHaveURL(/\/planner/)
			})
		})
	})
})
