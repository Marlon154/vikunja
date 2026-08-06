import {test, expect} from '../../support/fixtures'
import dayjs from 'dayjs'

import {TaskFactory} from '../../factories/task'
import {ProjectFactory} from '../../factories/project'

interface Project {
	id: number
	title: string
}

// A time inside today that is comfortably away from midnight so the block is
// unambiguously a timed block (not all-day).
function todayAt(hour: number): string {
	return dayjs().hour(hour).minute(0).second(0).millisecond(0).toISOString()
}

test.describe('Planner', () => {
	let projects: Project[]

	test.beforeEach(async () => {
		projects = await ProjectFactory.create(1) as Project[]
	})

	test('renders the grid and an unscheduled task in the sidebar', async ({authenticatedPage: page}) => {
		await TaskFactory.create(1, {
			id: 901,
			title: 'Unscheduled planner task',
			project_id: projects[0].id,
			start_date: null,
			end_date: null,
			due_date: null,
		}, false)

		await page.goto('/planner')

		await expect(page.locator('.calendar-grid')).toBeVisible()
		await expect(page.locator('.planner-sidebar')).toContainText('Unscheduled planner task')
	})

	test('shows a scheduled task as a timed block', async ({authenticatedPage: page}) => {
		await TaskFactory.create(1, {
			id: 902,
			title: 'Scheduled block task',
			project_id: projects[0].id,
			start_date: todayAt(10),
			end_date: todayAt(11),
		}, false)

		await page.goto('/planner')

		await expect(page.locator('.calendar-block')).toContainText('Scheduled block task')
	})

	test('shows a due-only task in the all-day row', async ({authenticatedPage: page}) => {
		await TaskFactory.create(1, {
			id: 903,
			title: 'Due only task',
			project_id: projects[0].id,
			start_date: null,
			end_date: null,
			due_date: todayAt(0),
		}, false)

		await page.goto('/planner')

		await expect(page.locator('.all-day-chip')).toContainText('Due only task')
	})

	test('toggles between week and day views', async ({authenticatedPage: page}) => {
		await page.goto('/planner')

		// Week view shows 7 day headers, day view shows 1.
		await expect(page.locator('.day-head')).toHaveCount(7)
		await page.getByRole('button', {name: 'Day', exact: true}).click()
		await expect(page.locator('.day-head')).toHaveCount(1)
	})

	test('offers a sort control for the unscheduled sidebar', async ({authenticatedPage: page}) => {
		await page.goto('/planner')

		const sortSelect = page.locator('.planner-sidebar .sort-select select')
		await expect(sortSelect).toBeVisible()
		// Includes the client-side random shuffle and excludes nonsensical date sorts.
		await expect(sortSelect.locator('option', {hasText: 'Random'})).toHaveCount(1)
	})

	test('double-clicking an empty slot opens the create-task modal', async ({authenticatedPage: page}) => {
		await page.goto('/planner')

		await page.locator('.day-column').first().dblclick({position: {x: 20, y: 200}})

		const dialog = page.locator('.modal-dialog')
		await expect(dialog).toContainText('New task')
		await expect(dialog.locator('textarea')).toBeVisible()
	})

	test('double-clicking the all-day row opens the create-task modal', async ({authenticatedPage: page}) => {
		await page.goto('/planner')

		await page.locator('.all-day-cell').first().dblclick()

		const dialog = page.locator('.modal-dialog')
		await expect(dialog).toContainText('All day')
		await expect(dialog.locator('textarea')).toBeVisible()
	})

	test('renders the configured number of days in rolling mode', async ({authenticatedPage: page}) => {
		// Seed planner settings before the app reads them (mergeDefaults fills the rest).
		await page.addInitScript(() => {
			localStorage.setItem('planner-settings', JSON.stringify({fullWeek: false, daysToShow: 10}))
		})

		await page.goto('/planner')

		await expect(page.locator('.day-head')).toHaveCount(10)
	})

	test('moves and resizes a block with the keyboard', async ({authenticatedPage: page}) => {
		// Rolling mode starting today, so tomorrow is always visible for the
		// day-move below (in week mode today could be the last visible day).
		await page.addInitScript(() => {
			localStorage.setItem('planner-settings', JSON.stringify({fullWeek: false, daysToShow: 3}))
		})
		await TaskFactory.create(1, {
			id: 905,
			title: 'Keyboard block task',
			project_id: projects[0].id,
			start_date: todayAt(10),
			end_date: todayAt(11),
		}, false)

		await page.goto('/planner')

		const block = page.locator('.calendar-block', {hasText: 'Keyboard block task'})
		await block.focus()

		// Arrow down moves one slot (default 30min) later: 10:30 – 11:30.
		let updated = page.waitForResponse(resp => resp.url().includes('/tasks/905') && resp.request().method() === 'POST' && resp.ok())
		await page.keyboard.press('ArrowDown')
		await updated
		await expect(block).toContainText('10:30')
		await expect(block).toBeFocused()

		// Shift+down grows the end by one slot: 10:30 – 12:00.
		updated = page.waitForResponse(resp => resp.url().includes('/tasks/905') && resp.request().method() === 'POST' && resp.ok())
		await page.keyboard.press('Shift+ArrowDown')
		await updated
		await expect(block).toHaveAttribute('aria-label', /12:00/)

		// Arrow right moves to tomorrow; the block is re-created in another
		// column, so this exercises the focus restoration by task id.
		const tomorrow = dayjs().add(1, 'day').format('YYYY-MM-DD')
		updated = page.waitForResponse(resp => resp.url().includes('/tasks/905') && resp.request().method() === 'POST' && resp.ok())
		await page.keyboard.press('ArrowRight')
		await updated
		const movedBlock = page.locator(`.day-column[data-day="${tomorrow}"] .calendar-block`, {hasText: 'Keyboard block task'})
		await expect(movedBlock).toBeVisible()
		await expect(movedBlock).toBeFocused()
		await expect(page.locator('.planner-view [role="status"]')).toContainText('Keyboard block task scheduled')

		// The moves persisted, not just painted optimistically.
		await page.reload()
		await expect(page.locator(`.day-column[data-day="${tomorrow}"] .calendar-block`, {hasText: 'Keyboard block task'})).toContainText('10:30')
	})

	test('unschedules a block with delete and moves focus to its sidebar row', async ({authenticatedPage: page}) => {
		await TaskFactory.create(1, {
			id: 906,
			title: 'Unschedule me',
			project_id: projects[0].id,
			start_date: todayAt(10),
			end_date: todayAt(11),
		}, false)

		await page.goto('/planner')

		const block = page.locator('.calendar-block', {hasText: 'Unschedule me'})
		await block.focus()
		const updated = page.waitForResponse(resp => resp.url().includes('/tasks/906') && resp.request().method() === 'POST' && resp.ok())
		await page.keyboard.press('Delete')
		await updated

		const sidebarTask = page.locator('.sidebar-task', {hasText: 'Unschedule me'})
		await expect(sidebarTask).toBeVisible()
		await expect(sidebarTask).toBeFocused()
		await expect(page.locator('.calendar-block')).toHaveCount(0)
	})

	test('arrow keys page the visible window back and forth', async ({authenticatedPage: page}) => {
		await page.goto('/planner')

		const label = page.locator('.range-label')
		await expect(label).toBeVisible()
		const before = await label.textContent() ?? ''

		await page.keyboard.press('ArrowRight')
		await expect(label).not.toHaveText(before)

		await page.keyboard.press('ArrowLeft')
		await expect(label).toHaveText(before)
	})

	test('grid cursor: a creates a task at the cursor slot', async ({authenticatedPage: page}) => {
		await page.goto('/planner')

		await page.locator('.grid-body').focus()
		// The first arrow key also conjures the cursor when none is set yet.
		await page.keyboard.press('ArrowDown')
		await expect(page.locator('.slot-cursor')).toBeVisible()

		await page.keyboard.press('a')
		const dialog = page.locator('.modal-dialog')
		await expect(dialog).toContainText('New task')
		await expect(dialog.locator('textarea')).toBeVisible()
	})

	test('grid cursor: enter opens the task under the cursor, even below its first cell', async ({authenticatedPage: page}) => {
		await TaskFactory.create(1, {
			id: 908,
			title: 'Under cursor',
			project_id: projects[0].id,
			// Default working hours start at 08:00, where the cursor spawns.
			start_date: todayAt(8),
			end_date: todayAt(10),
		}, false)

		await page.goto('/planner')
		await expect(page.locator('.calendar-block', {hasText: 'Under cursor'})).toBeVisible()

		await page.locator('.grid-body').focus()
		// Move one slot down: still inside the two-hour block, but not its top cell.
		await page.keyboard.press('ArrowDown')
		await page.keyboard.press('Enter')

		await expect(page).toHaveURL(/\/tasks\/908/)
	})

	test('grid cursor: i schedules a sidebar task at the cursor slot', async ({authenticatedPage: page}) => {
		await TaskFactory.create(1, {
			id: 907,
			title: 'Insert me',
			project_id: projects[0].id,
			start_date: null,
			end_date: null,
			due_date: null,
		}, false)

		await page.goto('/planner')
		const row = page.locator('.sidebar-task', {hasText: 'Insert me'})
		await expect(row).toBeVisible()

		await page.locator('.grid-body').focus()
		await page.keyboard.press('i')
		await expect(row).toBeFocused()

		const updated = page.waitForResponse(resp => resp.url().includes('/tasks/907') && resp.request().method() === 'POST' && resp.ok())
		await page.keyboard.press('Enter')
		await updated

		await expect(page.locator('.calendar-block', {hasText: 'Insert me'})).toBeVisible()
		await expect(page.locator('.sidebar-task')).toHaveCount(0)
	})

	test('projects a daily recurring task into the next week', async ({authenticatedPage: page}) => {
		await TaskFactory.create(1, {
			id: 904,
			title: 'Daily standup',
			project_id: projects[0].id,
			start_date: todayAt(10),
			end_date: todayAt(11),
			repeat_after: 86400, // one day, in seconds
		}, false)

		await page.goto('/planner')
		// Next week contains no stored instance — only projected occurrences.
		await page.getByRole('button', {name: 'Next', exact: true}).click()

		await expect(page.locator('.calendar-block', {hasText: 'Daily standup'}).first()).toBeVisible()
	})
})
