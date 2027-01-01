import {test, expect} from '../../support/fixtures'
import type {APIRequestContext, Page} from '@playwright/test'
import dayjs from 'dayjs'

import {TaskFactory} from '../../factories/task'
import {ProjectFactory} from '../../factories/project'
import {updateUserSettings} from '../../support/updateUserSettings'
import {seedPlannerSettings} from '../../support/plannerSettings'

interface Project {
	id: number
	title: string
}

// A time inside today that is comfortably away from midnight so the block is
// unambiguously a timed block (not all-day).
function todayAt(hour: number): string {
	return dayjs().hour(hour).minute(0).second(0).millisecond(0).toISOString()
}

// Yesterday, so a date there has always passed and today's cell is always another day.
const yesterdayAt = (hour: number) => dayjs(todayAt(hour)).subtract(1, 'day').toISOString()

async function datesOf(page: Page, apiContext: APIRequestContext, id: number) {
	const token = await page.evaluate(() => localStorage.getItem('token'))
	const task = await (await apiContext.get(`tasks/${id}`, {headers: {Authorization: `Bearer ${token}`}})).json()
	return [task.start_date, task.end_date, task.due_date]
		.map(date => date.startsWith('0001') ? null : new Date(date).toISOString())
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

	test('repeats a due-only task into next week\'s all-day row', async ({authenticatedPage: page}) => {
		await TaskFactory.create(1, {
			id: 908,
			title: 'Weekly report due',
			project_id: projects[0].id,
			start_date: null,
			end_date: null,
			due_date: todayAt(17),
			repeat_unit: 'week',
			repeat_interval: 1,
			repeat_after: 7 * 86400,
		}, false)

		await page.goto('/planner')
		// Next week holds no stored instance; the task is only fetched as a repeater.
		await page.getByRole('button', {name: 'Next', exact: true}).click()

		const nextDue = dayjs().add(7, 'day').format('YYYY-MM-DD')
		const ghosts = page.locator('.all-day-chip.is-ghost', {hasText: 'Weekly report due'})
		await expect(ghosts).toHaveCount(1)
		await expect(page.locator(`.all-day-cell[data-day="${nextDue}"]`)).toContainText('Weekly report due')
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

	// AddTask emits its created tasks as one batch; a mismatch between that event
	// name and the planner's listener leaves the modal open and the task off the
	// grid, which is invisible to the "modal opens" test above.
	test('creating a task from the modal closes it and schedules the task on the grid', async ({authenticatedPage: page, apiContext}) => {
		await page.goto('/planner')

		// The planner is cross-project, so AddTask has no projectId from the route
		// and falls back to the default project — without one it only errors.
		const token = await page.evaluate(() => localStorage.getItem('token'))
		await updateUserSettings(apiContext, token!, {
			// Snake case, as the settings endpoint and the auth store both spell it.
			// A camelCase key is accepted with a 2xx and then dropped, so the write
			// looks fine and AddTask still finds no default project.
			default_project_id: projects[0].id,
			// Required-and-validated by the settings endpoint; omitting it 400s the
			// whole payload and the default project silently never lands.
			overdue_tasks_reminders_time: '9:00',
		})
		await page.reload()
		// The store must have the new setting before AddTask reads it.
		await page.waitForLoadState('networkidle')

		await page.locator('.day-column').first().dblclick({position: {x: 20, y: 200}})

		const dialog = page.locator('.modal-dialog')
		await dialog.locator('textarea').fill('Painted planner task')
		await dialog.getByRole('button', {name: 'Add'}).click()

		await expect(dialog).toBeHidden()
		await expect(page.locator('.calendar-block')).toContainText('Painted planner task')
		// It must land on the grid, not fall back into the unscheduled sidebar.
		await expect(page.locator('.planner-sidebar')).not.toContainText('Painted planner task')
	})

	test('double-clicking the all-day row opens the create-task modal', async ({authenticatedPage: page}) => {
		await page.goto('/planner')

		await page.locator('.all-day-cell').first().dblclick()

		const dialog = page.locator('.modal-dialog')
		await expect(dialog).toContainText('All day')
		await expect(dialog.locator('textarea')).toBeVisible()
	})

	test('renders the configured number of days in rolling mode', async ({authenticatedPage: page, apiContext, userToken}) => {
		// The planner keeps its settings in the account.
		await seedPlannerSettings(apiContext, userToken, {week_shape: 'days', days_to_show: 10})

		await page.goto('/planner')

		await expect(page.locator('.day-head')).toHaveCount(10)
	})

	test.describe('url', () => {
		test('opens the date and mode the url names', async ({authenticatedPage: page}) => {
			await page.goto('/planner?date=2027-03-10&mode=day')

			await expect(page.locator('.day-head')).toHaveCount(1)
			await expect(page.locator('.day-head')).toHaveAttribute('data-day', '2027-03-10')
		})

		test('keeps the url in step while navigating, without adding to the history', async ({authenticatedPage: page}) => {
			await page.goto('/planner?date=2027-03-10&mode=day')
			await expect(page.locator('.day-head')).toHaveAttribute('data-day', '2027-03-10')
			const historyLength = await page.evaluate(() => history.length)

			await page.getByRole('button', {name: 'Next', exact: true}).click()
			await expect(page).toHaveURL(/date=2027-03-11/)
			await expect(page).toHaveURL(/mode=day/)

			await page.getByRole('button', {name: 'Week', exact: true}).click()
			await expect(page).toHaveURL(/mode=week/)

			await page.getByRole('button', {name: 'Today', exact: true}).click()
			await expect(page).toHaveURL(new RegExp(`date=${dayjs().format('YYYY-MM-DD')}`))
			expect(await page.evaluate(() => history.length)).toBe(historyLength)
		})

		test('falls back to today and the remembered mode for values it cannot read', async ({authenticatedPage: page}) => {
			await page.addInitScript(() => localStorage.setItem('planner-view-mode', 'day'))
			await page.goto('/planner?date=2027-02-30&mode=year')

			await expect(page.locator('.day-head')).toHaveCount(1)
			await expect(page.locator('.day-head')).toHaveAttribute('data-day', dayjs().format('YYYY-MM-DD'))
		})
	})

	test('projects a daily recurring task into the next week', async ({authenticatedPage: page}) => {
		await TaskFactory.create(1, {
			id: 904,
			title: 'Daily standup',
			project_id: projects[0].id,
			start_date: todayAt(10),
			end_date: todayAt(11),
			// Stored like the API stores it: the calendar fields and their legacy pair.
			repeat_unit: 'day',
			repeat_interval: 1,
			repeat_after: 86400,
		}, false)

		await page.goto('/planner')
		// Next week contains no stored instance — only projected occurrences.
		await page.getByRole('button', {name: 'Next', exact: true}).click()

		await expect(page.locator('.calendar-block', {hasText: 'Daily standup'}).first()).toBeVisible()
	})

	test('projects a workday task onto workdays only', async ({authenticatedPage: page}) => {
		await TaskFactory.create(1, {
			id: 907,
			title: 'Workday check-in',
			project_id: projects[0].id,
			start_date: todayAt(10),
			end_date: todayAt(11),
			repeat_unit: 'weekday',
			repeat_interval: 1,
			repeat_after: 86400,
		}, false)

		await page.goto('/planner')
		await page.getByRole('button', {name: 'Next', exact: true}).click()

		const columns = page.locator('.day-column[data-day]')
		await expect(columns.locator('.calendar-block', {hasText: 'Workday check-in'}).first()).toBeVisible()
		for (const day of await columns.evaluateAll(els => els.map(el => (el as HTMLElement).dataset.day!))) {
			const weekday = dayjs(day).day()
			const blocks = page.locator(`.day-column[data-day="${day}"] .calendar-block`, {hasText: 'Workday check-in'})
			// Monday to Friday, the default work week.
			await expect(blocks, day).toHaveCount(weekday === 0 || weekday === 6 ? 0 : 1)
		}
	})

	test('marks a timed block done from its check, and undo brings it back', async ({authenticatedPage: page}) => {
		await TaskFactory.create(1, {
			id: 905,
			title: 'Quick done block',
			project_id: projects[0].id,
			start_date: todayAt(10),
			end_date: todayAt(11),
		}, false)

		await page.goto('/planner')

		const block = page.locator('.calendar-block', {hasText: 'Quick done block'})
		// The check only shows while its block is hovered.
		await block.hover()
		await block.getByRole('button', {name: 'Mark \'Quick done block\' as done'}).click()

		// Done tasks are hidden by default, so the block leaves the grid.
		await expect(block).toBeHidden()
		await expect(page.locator('.global-notification')).toContainText('The task was successfully marked as done.')

		await page.locator('.global-notification').getByRole('button', {name: 'Undo'}).click()
		await expect(block).toBeVisible()
	})

	test('marks an unscheduled task done from the sidebar', async ({authenticatedPage: page}) => {
		await TaskFactory.create(1, {
			id: 906,
			title: 'Quick done sidebar task',
			project_id: projects[0].id,
			start_date: null,
			end_date: null,
			due_date: null,
		}, false)

		await page.goto('/planner')

		const row = page.locator('.planner-sidebar .sidebar-task', {hasText: 'Quick done sidebar task'})
		await row.hover()
		await row.getByRole('button', {name: 'Mark \'Quick done sidebar task\' as done'}).click()

		await expect(page.locator('.planner-sidebar')).not.toContainText('Quick done sidebar task')
		// A click on the check must not also open the task.
		await expect(page).toHaveURL(/\/planner/)
	})

	test.describe('with a finger', () => {
		test.use({hasTouch: true})

		async function seedBlock(page: Page, id: number, title: string) {
			await TaskFactory.create(1, {
				id,
				title,
				project_id: projects[0].id,
				start_date: todayAt(10),
				end_date: todayAt(11),
			}, false)
			await page.goto('/planner')
			const block = page.locator('.calendar-block', {hasText: title})
			await block.scrollIntoViewIfNeeded()
			const box = (await block.boundingBox())!
			return {block, box, x: box.x + box.width / 2, y: box.y + box.height / 2}
		}

		// What the api answered to each change of the task.
		function reschedules(page: Page, id: number): Promise<{start_date: string}>[] {
			const saved: Promise<{start_date: string}>[] = []
			page.on('response', response => {
				if (response.request().method() === 'PATCH' && response.url().includes(`/tasks/${id}`)) {
					saved.push(response.json())
				}
			})
			return saved
		}

		test('holding a block picks it up and dragging moves it', async ({authenticatedPage: page}) => {
			const {box, x, y} = await seedBlock(page, 920, 'Finger dragged block')
			const patches = reschedules(page, 920)
			const touch = await page.context().newCDPSession(page)

			await touch.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x, y}]})
			await page.waitForTimeout(500)
			// The block is an hour tall, so its own height further down is an hour later.
			for (let step = 1; step <= 6; step++) {
				await touch.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [{x, y: y + box.height * step / 6}]})
			}
			await touch.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []})

			await expect.poll(() => patches.length).toBe(1)
			const saved = await patches[0]
			expect(dayjs(saved.start_date).diff(dayjs(todayAt(10)), 'minute')).toBe(60)
		})

		test('swiping over a block without holding it leaves it where it is', async ({authenticatedPage: page}) => {
			const {box, x, y} = await seedBlock(page, 921, 'Finger swiped block')
			const patches = reschedules(page, 921)
			const touch = await page.context().newCDPSession(page)

			await touch.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x, y}]})
			for (let step = 1; step <= 6; step++) {
				await touch.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [{x, y: y - box.height * step / 6}]})
			}
			await touch.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []})

			await page.waitForTimeout(500)
			expect(patches).toHaveLength(0)
			// Nor does the swipe count as a tap that opens the task.
			await expect(page).toHaveURL(/\/planner/)
			await expect(page.locator('.modal-container')).toHaveCount(0)
		})
	})

	test.describe('on a phone', () => {
		test.use({viewport: {width: 390, height: 844}, hasTouch: true})

		const PX_PER_HOUR = 60

		async function openPlanner(page: Page) {
			await page.addInitScript(pxPerHour => {
				localStorage.setItem('planner-px-per-hour', String(pxPerHour))
				localStorage.setItem('planner-user-zoomed', 'true')
			}, PX_PER_HOUR)
			await page.goto('/planner')
			await expect(page.locator('.calendar-grid')).toBeVisible()
		}

		test('shows three days and keeps the task list in a sheet', async ({authenticatedPage: page}) => {
			await TaskFactory.create(1, {
				id: 940,
				title: 'Task in the sheet',
				project_id: projects[0].id,
			}, false)
			await openPlanner(page)

			await expect(page.locator('.day-head')).toHaveCount(3)
			await expect(page.locator('.day-head').first()).toHaveAttribute('data-day', dayjs().format('YYYY-MM-DD'))
			await expect(page.locator('.planner-sidebar')).toHaveCount(0)

			await page.locator('.sidebar-toggle').click()
			await expect(page.locator('.planner-sidebar.is-sheet')).toContainText('Task in the sheet')

			await page.locator('.sheet-close').click()
			await expect(page.locator('.planner-sidebar')).toHaveCount(0)
		})

		test('names the days the way the language writes dates', async ({authenticatedPage: page, apiContext, userToken}) => {
			const label = page.locator('.range-label')
			await page.goto('/planner?mode=week&date=2026-12-24')
			await expect(label).toHaveText('Dec 24 – Dec 26')

			await updateUserSettings(apiContext, userToken, {language: 'de-DE'})
			await page.goto('/planner?mode=week&date=2026-12-24')
			await expect(label).toHaveText('24. Dez. – 26. Dez.')
			await page.goto('/planner?mode=day&date=2026-12-24')
			await expect(label).toHaveText('Do., 24. Dez.')
		})

		test('a task picked in the sheet lands where the grid is tapped', async ({authenticatedPage: page}) => {
			await TaskFactory.create(1, {
				id: 941,
				title: 'Tapped into place',
				project_id: projects[0].id,
				duration: 5400,
			}, false)
			await openPlanner(page)

			await page.locator('.sidebar-toggle').click()
			await page.locator('.sidebar-task', {hasText: 'Tapped into place'}).locator('.task-plan').click()
			// The sheet gets out of the way of the grid.
			await expect(page.locator('.planner-sidebar')).toHaveCount(0)
			await expect(page.locator('.placement-bar')).toContainText('Tapped into place')

			const saved = page.waitForResponse(response =>
				response.url().includes('/tasks/941') && response.request().method() === 'PATCH')
			await page.locator('.day-column').first().tap({position: {x: 40, y: 9 * PX_PER_HOUR}})
			const task = await (await saved).json()

			expect(dayjs(task.start_date).format('HH:mm')).toBe('09:00')
			expect(dayjs(task.end_date).diff(task.start_date, 'minute')).toBe(90)
			await expect(page.locator('.placement-bar')).toHaveCount(0)
			await expect(page.locator('.calendar-block', {hasText: 'Tapped into place'})).toBeVisible()
		})

		test('cancelling leaves the picked task unscheduled', async ({authenticatedPage: page}) => {
			await TaskFactory.create(1, {
				id: 942,
				title: 'Picked then dropped',
				project_id: projects[0].id,
			}, false)
			await openPlanner(page)

			await page.locator('.sidebar-toggle').click()
			await page.locator('.sidebar-task', {hasText: 'Picked then dropped'}).locator('.task-plan').click()
			await page.locator('.placement-bar button').click()
			await expect(page.locator('.placement-bar')).toHaveCount(0)

			// A tap on the grid is an ordinary tap again.
			await page.locator('.day-column').first().tap({position: {x: 40, y: 9 * PX_PER_HOUR}})
			await expect(page.locator('.calendar-block')).toHaveCount(0)
		})

		test('a sideways swipe over the grid turns to the next days', async ({authenticatedPage: page}) => {
			await openPlanner(page)
			const touch = await page.context().newCDPSession(page)
			// The loading screen fades out over the grid and would take the swipe.
			await expect(page.locator('.vikunja-loading')).toHaveCount(0)

			await touch.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x: 320, y: 600}]})
			for (const x of [280, 230, 180, 130, 90]) {
				await touch.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [{x, y: 602}]})
			}
			await touch.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []})

			await expect(page.locator('.day-head').first())
				.toHaveAttribute('data-day', dayjs().add(3, 'day').format('YYYY-MM-DD'))
		})
	})

	test('a moved task can be put back with undo', async ({authenticatedPage: page, apiContext}) => {
		await TaskFactory.create(1, {
			id: 945,
			title: 'Moved by mistake',
			project_id: projects[0].id,
			duration: 3600,
		}, false)
		await page.addInitScript(() => localStorage.setItem('planner-view-mode', 'day'))
		await page.goto('/planner')

		const saved = page.waitForResponse(response =>
			response.url().includes('/tasks/945') && response.request().method() === 'PATCH')
		await page.locator('.planner-sidebar .sidebar-task', {hasText: 'Moved by mistake'})
			.dragTo(page.locator('.day-column'), {targetPosition: {x: 40, y: 200}})
		await saved
		await expect(page.locator('.calendar-block', {hasText: 'Moved by mistake'})).toBeVisible()

		const undone = page.waitForResponse(response =>
			response.url().includes('/tasks/945') && response.request().method() === 'PATCH')
		await page.locator('.global-notification').getByRole('button', {name: 'Undo'}).click()
		await undone

		await expect(page.locator('.calendar-block', {hasText: 'Moved by mistake'})).toHaveCount(0)
		await expect(page.locator('.planner-sidebar')).toContainText('Moved by mistake')
		const token = await page.evaluate(() => localStorage.getItem('token'))
		const task = await (await apiContext.get('tasks/945', {headers: {Authorization: `Bearer ${token}`}})).json()
		expect(task.duration).toBe(3600)
		expect(dayjs(task.start_date).year()).toBeLessThan(1900)
	})

	test.describe('deadlines', () => {
		test('a passed deadline is overdue and a passed slot is a missed plan', async ({authenticatedPage: page, apiContext, userToken}) => {
			await seedPlannerSettings(apiContext, userToken, {show_overdue: true})
			const seed = (id: number, title: string, dates: Record<string, string>) =>
				TaskFactory.create(1, {id, title, project_id: projects[0].id, ...dates}, false)
			const tomorrowAt = (hour: number) => dayjs(todayAt(hour)).add(1, 'day').toISOString()
			await seed(952, 'Deadline passed', {due_date: yesterdayAt(11)})
			await seed(953, 'Slot passed', {
				start_date: yesterdayAt(9),
				end_date: yesterdayAt(10),
				due_date: tomorrowAt(12),
			})
			await seed(954, 'Planned too late', {
				start_date: tomorrowAt(9),
				end_date: tomorrowAt(10),
				due_date: yesterdayAt(12),
			})
			await seed(955, 'Due some time today', {due_date: todayAt(0)})
			await page.goto('/planner')

			const rows = (list: string) => page.locator(`.${list}-list .sidebar-task .task-title`)
			await expect(rows('overdue')).toHaveText(['Deadline passed', 'Planned too late'])
			await expect(rows('missed')).toHaveText(['Slot passed'])
			await expect(page.locator('.sidebar-task', {hasText: 'Due some time today'})).toHaveCount(1)
			await expect(page.locator('.sidebar-task', {hasText: 'Deadline passed'})).toHaveCount(1)
		})

		test('planning an overdue task keeps its deadline, which the toast offers to move along', async ({authenticatedPage: page, apiContext}) => {
			await TaskFactory.create(1, {
				id: 950,
				title: 'Late invoice',
				project_id: projects[0].id,
				due_date: yesterdayAt(23),
				duration: 3600,
			}, false)
			await page.addInitScript(() => localStorage.setItem('planner-view-mode', 'day'))
			await page.goto('/planner')

			const row = page.locator('.planner-sidebar .sidebar-task', {hasText: 'Late invoice'})
			await expect(row).toContainText('Due')
			await row.dragTo(page.locator('.day-column'), {targetPosition: {x: 40, y: 200}})

			await expect(page.locator('.calendar-block', {hasText: 'Late invoice'})).toBeVisible()
			const toast = page.locator('.global-notification')
			await expect(toast).toContainText('The plan ends after the deadline.')
			const [start, end, due] = await datesOf(page, apiContext, 950)
			expect(start).not.toBeNull()
			expect(due).toBe(yesterdayAt(23))

			await toast.getByRole('button', {name: 'Move deadline too'}).click()
			await expect.poll(() => datesOf(page, apiContext, 950)).toEqual([start, end, todayAt(23)])

			await toast.getByRole('button', {name: 'Undo'}).click()
			await expect.poll(() => datesOf(page, apiContext, 950)).toEqual([null, null, yesterdayAt(23)])
		})

		test('a task dropped on the sidebar loses its plan but not its deadline', async ({authenticatedPage: page, apiContext}) => {
			await TaskFactory.create(1, {
				id: 951,
				title: 'Back to the list',
				project_id: projects[0].id,
				start_date: todayAt(10),
				end_date: todayAt(11),
				due_date: todayAt(23),
			}, false)
			await page.addInitScript(() => localStorage.setItem('planner-view-mode', 'day'))
			await page.goto('/planner')

			const block = page.locator('.calendar-block', {hasText: 'Back to the list'})
			await block.hover()
			await page.mouse.down()
			const sidebar = (await page.locator('.planner-sidebar').boundingBox())!
			await page.mouse.move(sidebar.x + sidebar.width / 2, sidebar.y + sidebar.height / 2, {steps: 10})
			await page.mouse.up()

			await expect(block).toHaveCount(0)
			await expect.poll(() => datesOf(page, apiContext, 951)).toEqual([null, null, todayAt(23)])
			await page.reload()
			await expect(page.locator('.planner-sidebar .sidebar-task', {hasText: 'Back to the list'})).toContainText('Due')
			await expect(page.locator('.all-day-cell')).toContainText('Back to the list')
		})
	})

	test('shows how much time is planned on a day', async ({authenticatedPage: page}) => {
		await TaskFactory.create(1, {
			id: 946,
			title: 'First planned block',
			project_id: projects[0].id,
			start_date: todayAt(9),
			end_date: todayAt(11),
		}, false)
		await TaskFactory.create(1, {
			id: 947,
			title: 'Second planned block',
			project_id: projects[0].id,
			start_date: todayAt(13),
			end_date: dayjs(todayAt(13)).add(30, 'minute').toISOString(),
		}, false)
		await page.goto('/planner')

		await expect(page.locator(`.day-head[data-day="${dayjs().format('YYYY-MM-DD')}"] .day-load`))
			.toHaveText('2h 30m')
	})

	test('text dragged in from elsewhere is not taken for a task', async ({authenticatedPage: page}) => {
		await TaskFactory.create(1, {
			id: 948,
			title: 'Not what was dragged',
			project_id: projects[0].id,
			start_date: todayAt(10),
			end_date: todayAt(11),
		}, false)
		let changes = 0
		page.on('request', request => {
			if (request.method() === 'PATCH' && request.url().includes('/tasks/948')) {
				changes++
			}
		})
		async function dropText(selector: string) {
			const dataTransfer = await page.evaluateHandle(() => {
				const data = new DataTransfer()
				data.setData('text/plain', '948')
				return data
			})
			await page.locator(selector).first().dispatchEvent('drop', {dataTransfer})
		}

		await page.goto('/planner')
		await expect(page.locator('.calendar-block', {hasText: 'Not what was dragged'})).toBeVisible()
		for (const target of ['.day-column', '.all-day-cell', '.planner-sidebar']) {
			await dropText(target)
		}
		await page.getByRole('button', {name: 'Month', exact: true}).click()
		await expect(page.locator('.month-chip', {hasText: 'Not what was dragged'})).toBeVisible()
		await dropText('.month-cell')

		await page.waitForTimeout(500)
		expect(changes).toBe(0)
	})

	test.describe('month view', () => {
		// Anchored to the middle of the current month so these days are always on
		// the grid, whichever day of the month the suite happens to run on.
		function thisMonthAt(dayOfMonth: number, hour: number): string {
			return dayjs().date(dayOfMonth).hour(hour).minute(0).second(0).millisecond(0).toISOString()
		}

		function cellFor(page: Page, dayOfMonth: number) {
			return page.locator(`.month-cell[data-day="${dayjs().date(dayOfMonth).format('YYYY-MM-DD')}"]`)
		}

		async function openMonth(page: Page) {
			await page.goto('/planner')
			await page.getByRole('button', {name: 'Month', exact: true}).click()
			await expect(page.locator('.month-grid')).toBeVisible()
		}

		test('renders whole weeks under seven weekday headers', async ({authenticatedPage: page}) => {
			await openMonth(page)

			await expect(page.locator('.month-weekday')).toHaveCount(7)
			// 4 to 6 whole weeks, never a partial row.
			const cells = await page.locator('.month-cell').count()
			expect(cells % 7).toBe(0)
			expect(cells).toBeGreaterThanOrEqual(28)
			expect(cells).toBeLessThanOrEqual(42)
		})

		// The month grid has no time axis, so it lists timed tasks as chips where
		// the week grid draws them as blocks in the day columns.
		test('lists a timed task as a chip on its day', async ({authenticatedPage: page}) => {
			await TaskFactory.create(1, {
				id: 910,
				title: 'Timed month task',
				project_id: projects[0].id,
				start_date: thisMonthAt(10, 10),
				end_date: thisMonthAt(10, 11),
			}, false)

			await openMonth(page)

			await expect(cellFor(page, 10).locator('.month-chip')).toContainText('Timed month task')
			await expect(page.locator('.calendar-block')).toHaveCount(0)
		})

		test('spreads a multi-day task across every day it covers', async ({authenticatedPage: page}) => {
			await TaskFactory.create(1, {
				id: 911,
				title: 'Three day push',
				project_id: projects[0].id,
				start_date: thisMonthAt(10, 9),
				end_date: thisMonthAt(12, 17),
			}, false)

			await openMonth(page)

			for (const dayOfMonth of [10, 11, 12]) {
				await expect(cellFor(page, dayOfMonth).locator('.month-chip'))
					.toContainText('Three day push')
			}
			await expect(page.locator('.month-chip', {hasText: 'Three day push'})).toHaveCount(3)
		})

		test('collapses a crowded day behind "+N more" and expands it on click', async ({authenticatedPage: page}) => {
			await TaskFactory.create(15, {
				project_id: projects[0].id,
				title: (i: number) => `Crowded task ${i}`,
				start_date: thisMonthAt(15, 9),
				end_date: thisMonthAt(15, 10),
			}, false)

			await openMonth(page)

			const cell = cellFor(page, 15)
			const more = cell.locator('.month-more')

			// However many chips the cell measures room for, it is not all fifteen.
			await expect(more).toBeVisible()
			expect(await cell.locator('.month-chip').count()).toBeLessThan(15)

			await more.click()

			await expect(cell.locator('.month-chip')).toHaveCount(15)
			await expect(more).toBeHidden()
		})

		// Only paging to another month folds the cells again, not every other change to the planner.
		test('keeps a day expanded while the planner re-renders', async ({authenticatedPage: page}) => {
			await TaskFactory.create(15, {
				project_id: projects[0].id,
				title: (i: number) => `Crowded task ${i}`,
				start_date: thisMonthAt(15, 9),
				end_date: thisMonthAt(15, 10),
			}, false)
			await openMonth(page)
			const cell = cellFor(page, 15)
			await cell.locator('.month-more').click()
			await expect(cell.locator('.month-chip')).toHaveCount(15)

			await page.getByRole('button', {name: 'Hide the sidebar'}).click()
			await expect(page.locator('.planner-sidebar')).toBeHidden()

			await expect(cell.locator('.month-chip')).toHaveCount(15)
			await expect(cell.locator('.month-more')).toBeHidden()
		})

		const todayCell = (page: Page) => page.locator('.month-cell.is-today')

		test('a missed plan dragged onto a day keeps its time and length', async ({authenticatedPage: page, apiContext, userToken}) => {
			await seedPlannerSettings(apiContext, userToken, {show_overdue: true})
			await TaskFactory.create(1, {
				id: 912,
				title: 'Missed meeting',
				project_id: projects[0].id,
				start_date: yesterdayAt(14),
				end_date: yesterdayAt(16),
			}, false)
			await openMonth(page)

			await page.locator('.missed-list .sidebar-task', {hasText: 'Missed meeting'}).dragTo(todayCell(page))

			await expect(todayCell(page).locator('.month-chip')).toContainText('Missed meeting')
			await expect.poll(() => datesOf(page, apiContext, 912)).toEqual([todayAt(14), todayAt(16), null])
		})

		test('an overdue task picked in the sidebar is planned for the clicked day and keeps its deadline', async ({authenticatedPage: page, apiContext, userToken}) => {
			await seedPlannerSettings(apiContext, userToken, {show_overdue: true})
			await TaskFactory.create(1, {
				id: 913,
				title: 'Missed deadline',
				project_id: projects[0].id,
				due_date: yesterdayAt(17),
			}, false)
			await openMonth(page)

			const row = page.locator('.overdue-list .sidebar-task', {hasText: 'Missed deadline'})
			await row.hover()
			await row.locator('.task-plan').click()
			await todayCell(page).click()

			await expect(todayCell(page).locator('.month-chip')).toContainText('Missed deadline')
			await expect.poll(() => datesOf(page, apiContext, 913)).toEqual([todayAt(0), todayAt(0), yesterdayAt(17)])
		})

		test('a task without dates becomes an all-day task of the day it is dragged onto', async ({authenticatedPage: page, apiContext}) => {
			await TaskFactory.create(1, {
				id: 914,
				title: 'Undated month task',
				project_id: projects[0].id,
			}, false)
			await openMonth(page)

			await page.locator('.planner-sidebar .sidebar-task', {hasText: 'Undated month task'}).dragTo(cellFor(page, 10))

			await expect(cellFor(page, 10).locator('.month-chip')).toContainText('Undated month task')
			await expect.poll(() => datesOf(page, apiContext, 914)).toEqual([thisMonthAt(10, 0), thisMonthAt(10, 0), null])
		})

		test('hides the zoom controls, which have no time axis to act on', async ({authenticatedPage: page}) => {
			await page.goto('/planner')
			await expect(page.locator('.zoom-controls')).toBeVisible()

			await page.getByRole('button', {name: 'Month', exact: true}).click()

			await expect(page.locator('.zoom-controls')).toBeHidden()
		})

		test('double-clicking a day opens the create-task modal for that day', async ({authenticatedPage: page}) => {
			await openMonth(page)

			await cellFor(page, 10).dblclick()

			const dialog = page.locator('.modal-dialog')
			await expect(dialog).toContainText('All day')
			await expect(dialog.locator('textarea')).toBeVisible()
		})
	})

	test.describe('duration', () => {
		const PX_PER_HOUR = 60

		// A fixed zoom, so the height of a block says how long it is.
		async function openPlanner(page: Page) {
			await page.addInitScript(pxPerHour => {
				localStorage.setItem('planner-px-per-hour', String(pxPerHour))
				localStorage.setItem('planner-user-zoomed', 'true')
				localStorage.setItem('planner-view-mode', 'day')
			}, PX_PER_HOUR)
			await page.goto('/planner')
			await expect(page.locator('.calendar-grid')).toBeVisible()
		}

		async function heightOf(page: Page, title: string): Promise<number> {
			const block = page.locator('.calendar-block', {hasText: title})
			await expect(block).toBeVisible()
			return (await block.boundingBox())!.height
		}

		test('shows the duration of an unscheduled task in the sidebar', async ({authenticatedPage: page}) => {
			await TaskFactory.create(1, {
				id: 930,
				title: 'Ninety minute task',
				project_id: projects[0].id,
				duration: 5400,
			}, false)

			await openPlanner(page)

			await expect(page.locator('.planner-sidebar .sidebar-task', {hasText: 'Ninety minute task'}))
				.toContainText('1h 30m')
		})

		test('a task dropped on the grid takes up as much time as it lasts', async ({authenticatedPage: page}) => {
			await TaskFactory.create(1, {
				id: 931,
				title: 'Two hour task',
				project_id: projects[0].id,
				duration: 7200,
			}, false)
			await openPlanner(page)

			const saved = page.waitForResponse(response =>
				response.url().includes('/tasks/931') && response.request().method() === 'PATCH')
			await page.locator('.planner-sidebar .sidebar-task', {hasText: 'Two hour task'})
				.dragTo(page.locator('.day-column'), {targetPosition: {x: 40, y: 9 * PX_PER_HOUR}})
			await saved

			expect(await heightOf(page, 'Two hour task')).toBeCloseTo(2 * PX_PER_HOUR, 0)
			await expect(page.locator('.planner-sidebar')).not.toContainText('Two hour task')
		})

		test('a task without a duration takes up the default and keeps that as its duration', async ({authenticatedPage: page, apiContext}) => {
			await TaskFactory.create(1, {
				id: 932,
				title: 'No duration yet',
				project_id: projects[0].id,
			}, false)
			await openPlanner(page)

			const saved = page.waitForResponse(response =>
				response.url().includes('/tasks/932') && response.request().method() === 'PATCH')
			await page.locator('.planner-sidebar .sidebar-task', {hasText: 'No duration yet'})
				.dragTo(page.locator('.day-column'), {targetPosition: {x: 40, y: 9 * PX_PER_HOUR}})
			await saved

			expect(await heightOf(page, 'No duration yet')).toBeCloseTo(PX_PER_HOUR, 0)
			const token = await page.evaluate(() => localStorage.getItem('token'))
			const task = await (await apiContext.get('tasks/932', {headers: {Authorization: `Bearer ${token}`}})).json()
			expect(task.duration).toBe(3600)
		})

		test('a duration typed with a new task wins over the slot it was created in', async ({authenticatedPage: page, apiContext}) => {
			await page.goto('/planner')
			const token = await page.evaluate(() => localStorage.getItem('token'))
			await updateUserSettings(apiContext, token!, {
				default_project_id: projects[0].id,
				overdue_tasks_reminders_time: '9:00',
			})
			await openPlanner(page)
			await page.waitForLoadState('networkidle')

			await page.locator('.day-column').dblclick({position: {x: 40, y: 9 * PX_PER_HOUR}})
			const dialog = page.locator('.modal-dialog')
			await dialog.locator('textarea').fill('Deep work for 2h')
			await dialog.getByRole('button', {name: 'Add'}).click()
			await expect(dialog).toBeHidden()

			const block = page.locator('.calendar-block', {hasText: 'Deep work'})
			await expect(block).not.toContainText('for 2h')
			expect(await heightOf(page, 'Deep work')).toBeCloseTo(2 * PX_PER_HOUR, 0)
		})

		test('changing the duration in the task detail moves the end of its slot', async ({authenticatedPage: page}) => {
			await TaskFactory.create(1, {
				id: 933,
				title: 'Resize me by typing',
				project_id: projects[0].id,
				start_date: todayAt(10),
				end_date: todayAt(11),
				duration: 3600,
			}, false)
			await openPlanner(page)
			expect(await heightOf(page, 'Resize me by typing')).toBeCloseTo(PX_PER_HOUR, 0)

			await page.locator('.calendar-block', {hasText: 'Resize me by typing'}).click()
			const duration = page.locator('.duration-input')
			await expect(duration).toHaveValue('1h')
			await duration.fill('2h 30m')
			await duration.press('Enter')
			await expect(page.locator('.global-notification')).toContainText('saved')
			await page.keyboard.press('Escape')

			await expect.poll(() => heightOf(page, 'Resize me by typing')).toBeCloseTo(2.5 * PX_PER_HOUR, 0)
		})
	})
})
