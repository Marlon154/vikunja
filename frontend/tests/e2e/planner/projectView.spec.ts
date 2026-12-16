import {test, expect} from '../../support/fixtures'
import type {Page} from '@playwright/test'
import dayjs from 'dayjs'

import {TaskFactory} from '../../factories/task'
import {ProjectFactory} from '../../factories/project'
import {ProjectViewFactory} from '../../factories/project_view'
import {UserFactory} from '../../factories/user'
import {UserProjectFactory} from '../../factories/users_project'

// The view kind the api stores for planner views.
const PLANNER_VIEW_KIND = 100
const PX_PER_HOUR = 60

function todayAt(hour: number): string {
	return dayjs().hour(hour).minute(0).second(0).millisecond(0).toISOString()
}

async function createProject(id: number, title: string, ownerId = 1, plannerShowBusy: boolean | null = null) {
	await ProjectFactory.create(1, {id, title, owner_id: ownerId}, false)
	await ProjectViewFactory.create(1, {id: id * 10, project_id: id, title: 'List', view_kind: 0, position: 100}, false)
	await ProjectViewFactory.create(1, {
		id: id * 10 + 1,
		project_id: id,
		title: 'Planner',
		view_kind: PLANNER_VIEW_KIND,
		position: 500,
		planner_show_busy: plannerShowBusy,
	}, false)
	return {id, title, plannerViewId: id * 10 + 1}
}

// Today on its own, at a fixed zoom, so a block's place says its time.
async function openPlannerView(page: Page, project: {id: number, plannerViewId: number}) {
	await page.addInitScript(pxPerHour => {
		localStorage.setItem('planner-px-per-hour', String(pxPerHour))
		localStorage.setItem('planner-user-zoomed', 'true')
	}, PX_PER_HOUR)
	await page.goto(`/projects/${project.id}/${project.plannerViewId}?mode=day&date=${dayjs().format('YYYY-MM-DD')}`)
	await expect(page.locator('.calendar-grid')).toBeVisible()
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

test.describe('Planner project view', () => {
	test('shows only the project\'s tasks', async ({authenticatedPage: page}) => {
		const alpha = await createProject(1, 'Alpha project')
		await createProject(2, 'Bravo project')
		await TaskFactory.create(1, {id: 1, title: 'Alpha block', project_id: 1, start_date: todayAt(10), end_date: todayAt(11)}, false)
		await TaskFactory.create(1, {id: 2, title: 'Alpha backlog', project_id: 1}, false)
		await TaskFactory.create(1, {id: 3, title: 'Bravo block', project_id: 2, start_date: todayAt(13), end_date: todayAt(14)}, false)
		await TaskFactory.create(1, {id: 4, title: 'Bravo backlog', project_id: 2}, false)

		await openPlannerView(page, alpha)

		await expect(page.locator('.switch-view-button.is-active')).toHaveText('Planner')
		await expect(page.locator('.calendar-block', {hasText: 'Alpha block'})).toBeVisible()
		await expect(page.locator('.planner-sidebar')).toContainText('Alpha backlog')
		await expect(page.locator('.calendar-grid')).not.toContainText('Bravo block')
		await expect(page.locator('.planner-sidebar')).not.toContainText('Bravo backlog')
	})

	test('schedules a task by dragging it from the sidebar onto the grid', async ({authenticatedPage: page}) => {
		const alpha = await createProject(1, 'Alpha project')
		await TaskFactory.create(1, {id: 5, title: 'Plan the launch', project_id: 1}, false)
		await openPlannerView(page, alpha)

		const saved = page.waitForResponse(response =>
			response.url().includes('/tasks/5') && response.request().method() === 'PATCH')
		await page.locator('.planner-sidebar .sidebar-task', {hasText: 'Plan the launch'})
			.dragTo(page.locator('.day-column'), {targetPosition: {x: 40, y: 9 * PX_PER_HOUR}})
		await saved

		await expect(page.locator('.calendar-block', {hasText: 'Plan the launch'})).toBeVisible()
		await expect(page.locator('.planner-sidebar')).not.toContainText('Plan the launch')
	})

	test('a project shared read-only can be looked at but not changed', async ({authenticatedPage: page}) => {
		await UserFactory.create(1, {id: 2, username: 'shared-project-owner'}, false)
		const shared = await createProject(3, 'Shared roadmap', 2)
		await UserProjectFactory.create(1, {project_id: 3, user_id: 1, permission: 0})
		await TaskFactory.create(1, {id: 6, title: 'Roadmap review', project_id: 3, created_by_id: 2, start_date: todayAt(10), end_date: todayAt(11)}, false)
		await TaskFactory.create(1, {id: 7, title: 'Roadmap backlog', project_id: 3, created_by_id: 2}, false)
		const blockPatches = patchesOf(page, 6)
		const rowPatches = patchesOf(page, 7)

		await openPlannerView(page, shared)

		const block = page.locator('.calendar-block', {hasText: 'Roadmap review'})
		await expect(block).toHaveClass(/is-readonly/)
		await expect(block.locator('.resize-handle')).toHaveCount(0)
		await expect(block.locator('.planner-done-check')).toHaveCount(0)
		await expect(block.locator('.block-lock')).toBeVisible()

		// A drag leaves the block where it is.
		await block.scrollIntoViewIfNeeded()
		const before = (await block.boundingBox())!
		await page.mouse.move(before.x + before.width / 2, before.y + 10)
		await page.mouse.down()
		await page.mouse.move(before.x + before.width / 2, before.y + 10 + 2 * PX_PER_HOUR, {steps: 8})
		await page.mouse.up()
		await expect(page.locator('.drag-preview')).toHaveCount(0)
		expect((await block.boundingBox())!.y).toBeCloseTo(before.y, 0)

		// The sidebar's task can neither be dragged nor picked.
		const row = page.locator('.planner-sidebar .sidebar-task', {hasText: 'Roadmap backlog'})
		await expect(row).toHaveAttribute('draggable', 'false')
		await expect(row.locator('.task-plan')).toHaveCount(0)
		await row.dragTo(page.locator('.day-column'), {targetPosition: {x: 40, y: 14 * PX_PER_HOUR}})

		// Empty time creates nothing.
		await page.locator('.day-column').dblclick({position: {x: 40, y: 16 * PX_PER_HOUR}})
		await expect(page.locator('.modal-dialog')).toHaveCount(0)

		expect(blockPatches).toEqual([])
		expect(rowPatches).toEqual([])
		await expect(page.locator('.planner-sidebar')).toContainText('Roadmap backlog')

		// Opening still works.
		await block.click()
		await expect(page).toHaveURL(/\/tasks\/6/)
	})

	test.describe('busy time', () => {
		test('the view can show the user\'s other tasks as busy time', async ({authenticatedPage: page}) => {
			const alpha = await createProject(1, 'Alpha project', 1, true)
			await createProject(2, 'Bravo project')
			await TaskFactory.create(1, {id: 8, title: 'Bravo meeting', project_id: 2, start_date: todayAt(13), end_date: todayAt(14)}, false)

			await openPlannerView(page, alpha)

			const busy = page.locator('.calendar-block.is-busy', {hasText: 'Bravo meeting'})
			await expect(busy).toBeVisible()
			await expect(busy).toHaveAttribute('aria-label', /^Busy time from Bravo project: Bravo meeting/)
			await expect(busy.locator('.resize-handle')).toHaveCount(0)
			await expect(busy.locator('.planner-done-check')).toHaveCount(0)
			// It counts in the day's planned time.
			await expect(page.locator('.day-load')).toHaveText('1h')

			// The view sets it, so the account's default cannot be changed here.
			await page.getByRole('button', {name: 'View settings'}).click()
			const checkbox = page.getByRole('checkbox', {name: 'Show my other tasks as busy time'})
			await expect(checkbox).toBeChecked()
			await expect(checkbox).toBeDisabled()
			await expect(page.getByText('This view sets whether busy time shows.')).toBeVisible()
			await page.keyboard.press('Escape')

			await busy.click()
			await expect(page).toHaveURL(/\/tasks\/8/)
		})

		test('the view can keep busy time off', async ({authenticatedPage: page}) => {
			const alpha = await createProject(1, 'Alpha project', 1, false)
			await createProject(2, 'Bravo project')
			await TaskFactory.create(1, {id: 9, title: 'Bravo meeting', project_id: 2, start_date: todayAt(13), end_date: todayAt(14)}, false)

			await openPlannerView(page, alpha)

			await expect(page.locator('.calendar-block')).toHaveCount(0)
			await page.getByRole('button', {name: 'View settings'}).click()
			await expect(page.getByRole('checkbox', {name: 'Show my other tasks as busy time'})).toBeDisabled()
		})

		test('without a view setting the account\'s default applies', async ({authenticatedPage: page}) => {
			const alpha = await createProject(1, 'Alpha project')
			await createProject(2, 'Bravo project')
			await TaskFactory.create(1, {id: 10, title: 'Bravo meeting', project_id: 2, start_date: todayAt(13), end_date: todayAt(14)}, false)

			await openPlannerView(page, alpha)
			await expect(page.locator('.calendar-block')).toHaveCount(0)

			await page.getByRole('button', {name: 'View settings'}).click()
			const checkbox = page.getByRole('checkbox', {name: 'Show my other tasks as busy time'})
			await expect(checkbox).toBeEnabled()
			await page.getByText('Show my other tasks as busy time').click()

			await expect(page.locator('.calendar-block.is-busy', {hasText: 'Bravo meeting'})).toBeVisible()
		})
	})
})
