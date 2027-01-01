import {test, expect} from '../../support/fixtures'
import type {APIRequestContext, Locator, Page, Request} from '@playwright/test'
import dayjs from 'dayjs'

import {TaskFactory} from '../../factories/task'
import {ProjectFactory} from '../../factories/project'
import {ProjectViewFactory} from '../../factories/project_view'
import {TaskRelationFactory} from '../../factories/task_relation'
import {UserFactory} from '../../factories/user'
import {UserProjectFactory} from '../../factories/users_project'
import {seedPlannerSettings} from '../../support/plannerSettings'

// A Wednesday, so its neighbours are in the same week whatever day that starts on.
const DAY = '2027-03-10'
const at = (time: string, day = DAY) => dayjs(`${day}T${time}`).toISOString()

async function storedTask(apiContext: APIRequestContext, token: string, id: number) {
	const task = await (await apiContext.get(`tasks/${id}`, {headers: {Authorization: `Bearer ${token}`}})).json()
	return {
		start: task.start_date.startsWith('0001') ? null : dayjs(task.start_date).format('YYYY-MM-DD HH:mm'),
		end: task.end_date.startsWith('0001') ? null : dayjs(task.end_date).format('YYYY-MM-DD HH:mm'),
		due: task.due_date.startsWith('0001') ? null : dayjs(task.due_date).format('YYYY-MM-DD HH:mm'),
		duration: task.duration,
		done: task.done,
	}
}

// Every change the page sends for a task.
function patchesOf(page: Page, taskId: number): string[] {
	const patches: string[] = []
	page.on('request', request => {
		if (request.method() === 'PATCH' && request.url().includes(`/tasks/${taskId}`)) {
			patches.push(request.url())
		}
	})
	return patches
}

function saved(page: Page, taskId: number) {
	return page.waitForResponse(response =>
		response.url().includes(`/tasks/${taskId}`) && response.request().method() === 'PATCH' && response.ok())
}

const blockOn = (page: Page, title: string, day = DAY) =>
	page.locator(`.day-column[data-day="${day}"] .calendar-block`, {hasText: title})
const announcement = (page: Page) => page.getByTestId('plannerAnnouncement')

async function press(page: Page, ...keys: string[]) {
	for (const key of keys) {
		await page.keyboard.press(key)
	}
}

async function tabTo(page: Page, target: Locator) {
	// As the keyboard would: a focus that came from the keys shows its ring.
	await target.focus()
	await page.keyboard.press('Shift')
}

test.describe('Planner with the keyboard', () => {
	test.beforeEach(async () => {
		await ProjectFactory.create(1, {id: 1, title: 'Household'})
	})

	test('moves and resizes a block as one change with one undo', async ({authenticatedPage: page, apiContext, userToken}) => {
		await TaskFactory.create(1, {id: 901, title: 'Repair the bike', project_id: 1, start_date: at('10:00'), end_date: at('11:00'), duration: 3600}, false)
		const patches = patchesOf(page, 901)
		await page.goto(`/planner?date=${DAY}&mode=week`)
		await blockOn(page, 'Repair the bike').focus()

		// The default slot is half an hour: down twice, an hour longer, half an hour off the top.
		const save = saved(page, 901)
		await press(page, 'ArrowDown', 'ArrowDown', 'Shift+ArrowDown', 'Shift+ArrowDown', 'Control+ArrowUp', 'ArrowRight')
		const moved = blockOn(page, 'Repair the bike', '2027-03-11')
		await expect(moved).toBeFocused()
		await expect(moved).toHaveAttribute('aria-label', /11:30 – 13:00/)
		await expect(announcement(page)).toHaveText('Repair the bike scheduled on Mar 11, 2027 from 11:30 to 13:00')
		await save

		await expect(moved).toBeFocused()
		expect(patches).toHaveLength(1)
		expect(await storedTask(apiContext, userToken, 901)).toMatchObject({
			start: '2027-03-11 11:30',
			end: '2027-03-11 13:00',
			duration: 1.5 * 3600,
		})

		const undone = saved(page, 901)
		await page.locator('.global-notification').getByRole('button', {name: 'Undo'}).click()
		await undone
		await expect(blockOn(page, 'Repair the bike')).toBeVisible()
		expect(await storedTask(apiContext, userToken, 901)).toMatchObject({
			start: '2027-03-10 10:00',
			end: '2027-03-10 11:00',
			duration: 3600,
		})
	})

	test('a change is saved when the task is opened right after it', async ({authenticatedPage: page, apiContext, userToken}) => {
		await TaskFactory.create(1, {id: 902, title: 'Call the plumber', project_id: 1, start_date: at('10:00'), end_date: at('11:00')}, false)
		await page.goto(`/planner?date=${DAY}&mode=week`)
		await blockOn(page, 'Call the plumber').focus()

		await press(page, 'ArrowDown', 'Enter')

		await expect(page).toHaveURL(/\/tasks\/902/)
		await expect.poll(async () => (await storedTask(apiContext, userToken, 902)).start).toBe('2027-03-10 10:30')
	})

	test('a move and marking the task done right after it are both kept', async ({authenticatedPage: page, apiContext, userToken}) => {
		await TaskFactory.create(1, {id: 913, title: 'Return the books', project_id: 1, start_date: at('10:00'), end_date: at('11:00')}, false)
		await page.goto(`/planner?date=${DAY}&mode=week`)
		await blockOn(page, 'Return the books').focus()
		const isPatch = (request: Request) => request.method() === 'PATCH' && request.url().includes('/tasks/913')
		const order: string[] = []
		page.on('request', request => isPatch(request) && order.push('sent'))
		page.on('requestfinished', request => isPatch(request) && order.push('answered'))

		await press(page, 'ArrowDown', 't')

		// The server writes the whole task back, so two at once would undo each other.
		await expect.poll(() => order).toEqual(['sent', 'answered', 'sent', 'answered'])
		expect((await storedTask(apiContext, userToken, 913))).toMatchObject({start: '2027-03-10 10:30', done: true})
	})

	test('delete on a subtask of a collapsed parent moves the focus to the parent', async ({authenticatedPage: page}) => {
		await TaskFactory.create(1, {id: 914, title: 'Renovate', project_id: 1}, false)
		await TaskFactory.create(1, {id: 915, title: 'Buy paint', project_id: 1, start_date: at('10:00'), end_date: at('11:00')}, false)
		await TaskRelationFactory.truncate()
		await TaskRelationFactory.seed(TaskRelationFactory.table, [
			{id: 1, task_id: 915, other_task_id: 914, relation_kind: 'parenttask', created_by_id: 1, created: new Date().toISOString()},
			{id: 2, task_id: 914, other_task_id: 915, relation_kind: 'subtask', created_by_id: 1, created: new Date().toISOString()},
		])
		await page.addInitScript(() => localStorage.setItem('collapsedSubtasks', '[914]'))
		await page.goto(`/planner?date=${DAY}&mode=week`)
		await blockOn(page, 'Buy paint').focus()

		const save = saved(page, 915)
		await press(page, 'Delete')
		await save

		await expect(page.locator('.sidebar-task')).toHaveCount(1)
		await expect(page.locator('.sidebar-task', {hasText: 'Renovate'})).toBeFocused()
	})

	test('delete unschedules a block, keeps its deadline and moves the focus to its sidebar row', async ({authenticatedPage: page, apiContext, userToken}) => {
		await TaskFactory.create(1, {id: 903, title: 'Sort the photos', project_id: 1, start_date: at('10:00'), end_date: at('11:00'), due_date: at('18:00', '2027-03-12')}, false)
		await page.goto(`/planner?date=${DAY}&mode=week`)
		await blockOn(page, 'Sort the photos').focus()

		const save = saved(page, 903)
		await press(page, 'Delete')
		await save

		await expect(page.locator('.sidebar-task', {hasText: 'Sort the photos'})).toBeFocused()
		await expect(page.locator('.calendar-block')).toHaveCount(0)
		await expect(announcement(page)).toHaveText('Sort the photos is now unscheduled')
		expect(await storedTask(apiContext, userToken, 903)).toMatchObject({start: null, end: null, due: '2027-03-12 18:00'})
	})

	test('arrows turn the page and leave the other shortcuts alone', async ({authenticatedPage: page}) => {
		await TaskFactory.create(1, {id: 904, title: 'Weekly shopping', project_id: 1, start_date: at('10:00'), end_date: at('11:00')}, false)
		await page.goto(`/planner?date=${DAY}&mode=week`)
		const block = page.locator('.calendar-block', {hasText: 'Weekly shopping'})
		await expect(block).toBeVisible()

		await press(page, 'ArrowRight')
		await expect(page).toHaveURL(/date=2027-03-17/)
		await press(page, 'ArrowLeft')
		await expect(page).toHaveURL(new RegExp(`date=${DAY}`))

		// Escape gives the keys back to the page.
		await block.focus()
		await press(page, 'Escape', 'ArrowRight')
		await expect(page).toHaveURL(/date=2027-03-17/)
		await press(page, 'ArrowLeft')

		// Not under the dialog that documents the keys.
		await press(page, '?')
		const dialog = page.locator('.keyboard-shortcuts')
		await expect(dialog).toContainText('Schedule an unscheduled task at the cursor')
		await press(page, 'ArrowRight')
		await expect(page).toHaveURL(new RegExp(`date=${DAY}`))
		await press(page, 'Escape')
		await expect(dialog).toBeHidden()

		// G then A goes to the labels, also with the focus on the grid.
		await tabTo(page, page.locator('.grid-body'))
		await press(page, 'g', 'a')
		await expect(page).toHaveURL(/\/labels/)
	})

	test.describe('grid cursor', () => {
		test('creates a task in its slot, as long as it was made', async ({authenticatedPage: page}) => {
			await page.goto(`/planner?date=${DAY}&mode=day`)
			await tabTo(page, page.locator('.grid-body'))

			// From the start of the working day, two slots down and one longer.
			await press(page, 'ArrowDown', 'ArrowDown', 'Shift+ArrowDown')
			await expect(page.locator('.slot-cursor')).toBeVisible()
			await expect(announcement(page)).toHaveText('Mar 10, 2027, 09:00, 90 minutes')

			await press(page, 'a')
			const dialog = page.locator('.modal-dialog')
			await expect(dialog).toContainText('New task')
			await expect(dialog).toContainText('09:00 – 10:30')
		})

		test('enter opens the task under it, also below its first slot', async ({authenticatedPage: page}) => {
			await TaskFactory.create(1, {id: 905, title: 'Under the cursor', project_id: 1, start_date: at('08:00'), end_date: at('10:00')}, false)
			await page.goto(`/planner?date=${DAY}&mode=day`)
			await expect(blockOn(page, 'Under the cursor')).toBeVisible()

			await tabTo(page, page.locator('.grid-body'))
			await press(page, 'ArrowDown', 'Enter')

			await expect(page).toHaveURL(/\/tasks\/905/)
		})

		test('i schedules a sidebar task in its slot, and escape leaves it', async ({authenticatedPage: page, apiContext, userToken}) => {
			await TaskFactory.create(1, {id: 906, title: 'Insert me', project_id: 1}, false)
			await TaskFactory.create(1, {id: 907, title: 'Two hours long', project_id: 1, duration: 7200}, false)
			await page.goto(`/planner?date=${DAY}&mode=day`)
			const first = page.locator('.sidebar-task').first()
			await expect(first).toBeVisible()

			await press(page, 'i')
			await expect(first).toBeFocused()
			await expect(page.locator('.placement-bar')).toContainText('Pick a task to schedule for Mar 10, 2027, 08:00')
			await press(page, 'Escape')
			await expect(page.locator('.placement-bar')).toBeHidden()
			await expect(page.locator('.grid-body')).toBeFocused()

			// A task without a duration takes the cursor's length, one with a duration keeps it.
			await press(page, 'Shift+ArrowDown', 'i')
			await page.locator('.sidebar-task', {hasText: 'Insert me'}).focus()
			let save = saved(page, 906)
			await press(page, 'Enter')
			await save
			await expect(blockOn(page, 'Insert me')).toBeFocused()
			await expect(announcement(page)).toHaveText('Insert me scheduled on Mar 10, 2027 from 08:00 to 09:30')
			expect(await storedTask(apiContext, userToken, 906)).toMatchObject({start: '2027-03-10 08:00', end: '2027-03-10 09:30', duration: 5400})

			await press(page, 'Escape', 'i')
			save = saved(page, 907)
			await press(page, 'Enter')
			await save
			expect(await storedTask(apiContext, userToken, 907)).toMatchObject({start: '2027-03-10 08:00', end: '2027-03-10 10:00', duration: 7200})
		})

		test('places a task picked in the sidebar', async ({authenticatedPage: page, apiContext, userToken}) => {
			await TaskFactory.create(1, {id: 908, title: 'Picked with the keys', project_id: 1}, false)
			await page.goto(`/planner?date=${DAY}&mode=day`)

			await tabTo(page, page.locator('.sidebar-task .task-plan'))
			await press(page, 'Enter')
			await expect(page.locator('.grid-body')).toBeFocused()

			const save = saved(page, 908)
			await press(page, 'ArrowDown', 'Enter')
			await save
			expect((await storedTask(apiContext, userToken, 908)).start).toBe('2027-03-10 08:30')
		})

		test('steps over the folded weekend, as a moved block does', async ({authenticatedPage: page, apiContext, userToken}) => {
			await TaskFactory.create(1, {id: 909, title: 'Water the plants', project_id: 1, start_date: at('10:00', '2027-03-12'), end_date: at('11:00', '2027-03-12')}, false)
			await seedPlannerSettings(apiContext, userToken, {week_shape: 'work'}, {week_start: 1, work_days: 0b0111110})
			await page.goto(`/planner?date=${DAY}&mode=week`)
			await expect(page.locator('.day-head')).toHaveCount(5)
			await page.waitForLoadState('networkidle')

			// Friday is the last day with a column: a block stays in view.
			const block = blockOn(page, 'Water the plants', '2027-03-12')
			await block.focus()
			await press(page, 'ArrowRight')
			await expect(block).toBeFocused()

			// The cursor starts on the day closest to today, the Monday, and turns the page.
			await tabTo(page, page.locator('.grid-body'))
			const cursorOn = (day: string) => page.locator(`.day-column[data-day="${day}"] .slot-cursor`)
			await expect(cursorOn('2027-03-08')).toBeVisible()
			await press(page, 'ArrowLeft')
			await expect(cursorOn('2027-03-05')).toBeVisible()
			await press(page, 'ArrowRight')
			await expect(cursorOn('2027-03-08')).toBeVisible()
			await expect(page.locator('.grid-body')).toBeFocused()
		})
	})

	test.describe('in a project view', () => {
		async function openProjectPlanner(page: Page, projectId: number) {
			await ProjectViewFactory.create(1, {id: projectId * 10 + 1, project_id: projectId, title: 'Planner', view_kind: 100, position: 500}, false)
			await page.goto(`/projects/${projectId}/${projectId * 10 + 1}?mode=day&date=${DAY}`)
			await expect(page.locator('.calendar-grid')).toBeVisible()
		}

		test('the same keys work', async ({authenticatedPage: page, apiContext, userToken}) => {
			await TaskFactory.create(1, {id: 910, title: 'Insulate the attic', project_id: 1, start_date: at('10:00'), end_date: at('11:00')}, false)
			await openProjectPlanner(page, 1)

			const save = saved(page, 910)
			await blockOn(page, 'Insulate the attic').focus()
			await press(page, 'ArrowUp')
			await save
			expect((await storedTask(apiContext, userToken, 910)).start).toBe('2027-03-10 09:30')

			await press(page, 'Escape', 'ArrowRight')
			await expect(page).toHaveURL(/date=2027-03-11/)
			await press(page, 'a')
			await expect(page.locator('.modal-dialog')).toContainText('New task')
		})

		test('a read-only project is opened but not changed', async ({authenticatedPage: page}) => {
			await UserFactory.create(1, {id: 2, username: 'shared-project-owner'}, false)
			await ProjectFactory.create(1, {id: 3, title: 'Shared roadmap', owner_id: 2}, false)
			await UserProjectFactory.create(1, {project_id: 3, user_id: 1, permission: 0})
			await TaskFactory.create(1, {id: 911, title: 'Roadmap review', project_id: 3, created_by_id: 2, start_date: at('10:00'), end_date: at('11:00')}, false)
			await TaskFactory.create(1, {id: 912, title: 'Roadmap backlog', project_id: 3, created_by_id: 2}, false)
			const patches = [patchesOf(page, 911), patchesOf(page, 912)]
			await openProjectPlanner(page, 3)

			const block = blockOn(page, 'Roadmap review')
			await expect(block).toHaveClass(/is-readonly/)
			await block.focus()
			await press(page, 'ArrowDown', 'Shift+ArrowDown', 'Delete', 'Escape')

			await press(page, 'a')
			await expect(page.locator('.modal-dialog')).toHaveCount(0)
			await press(page, 'i')
			await expect(announcement(page)).toHaveText('No unscheduled tasks to schedule')

			// Longer than a change waits to be saved.
			await page.waitForTimeout(800)
			expect(patches).toEqual([[], []])

			await block.focus()
			await press(page, 'Enter')
			await expect(page).toHaveURL(/\/tasks\/911/)
		})
	})
})
