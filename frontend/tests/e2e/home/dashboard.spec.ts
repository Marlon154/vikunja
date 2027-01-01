import {test, expect} from '../../support/fixtures'
import dayjs from 'dayjs'

import {ProjectFactory} from '../../factories/project'
import {TaskFactory} from '../../factories/task'
import {BucketFactory} from '../../factories/bucket'
import {LicenseFactory} from '../../factories/license'
import {createDefaultViews} from '../project/prepareProjects'
import {updateUserSettings} from '../../support/updateUserSettings'

const HOUR = 60 * 60

async function seedProject(userId: number) {
	const [project] = await ProjectFactory.create(1, {
		id: 1,
		title: 'Website relaunch',
		owner_id: userId,
	})
	const views = await createDefaultViews(project.id)
	await BucketFactory.create(1, {project_view_id: views[3].id})
	return project
}

function task(id: number, projectId: number, userId: number, fields: Record<string, unknown>) {
	const now = new Date().toISOString()
	return {
		id,
		index: id,
		project_id: projectId,
		created_by_id: userId,
		done: false,
		created: now,
		updated: now,
		...fields,
	}
}

test.describe('Dashboard', () => {
	test('ranks what needs attention now above what is coming up', async ({authenticatedPage: page, currentUser}) => {
		const project = await seedProject(currentUser.id)
		await TaskFactory.seed(TaskFactory.table, [
			task(1, project.id, currentUser.id, {
				title: 'Due tomorrow',
				due_date: dayjs().add(1, 'day').hour(12).toISOString(),
			}),
			task(2, project.id, currentUser.id, {
				title: 'Overdue invoice',
				due_date: dayjs().subtract(2, 'day').toISOString(),
				priority: 2,
			}),
			task(3, project.id, currentUser.id, {
				title: 'Fix production bug',
				priority: 5,
				duration: HOUR,
			}),
			task(4, project.id, currentUser.id, {
				title: 'No date at all',
			}),
		])

		await page.goto('/')

		const needsNow = page.getByTestId('focusNeedsNow')
		await expect(needsNow.locator('.focus-task')).toHaveCount(2)
		await expect(needsNow.locator('.focus-task').nth(0)).toContainText('Fix production bug')
		await expect(needsNow.locator('.focus-task').nth(0)).toContainText('DO NOW')
		await expect(needsNow.locator('.focus-task').nth(1)).toContainText('Overdue invoice')
		await expect(needsNow.locator('.focus-task').nth(1)).toContainText('Overdue 2 days')
		await expect(needsNow).not.toContainText('Due tomorrow')
		await expect(needsNow).not.toContainText('No date at all')

		await expect(page.locator('#focus-coming-up').locator('..').locator('..')).toContainText('Due tomorrow')
		await expect(page.getByTestId('dashboardSummary')).toContainText('1 overdue')
		await expect(page.getByTestId('dashboardSummary')).toContainText('about 1h of work')
	})

	test('ranks a missed plan below what is overdue', async ({authenticatedPage: page, currentUser}) => {
		const project = await seedProject(currentUser.id)
		const yesterday = dayjs().subtract(1, 'day').hour(9).minute(0).second(0)
		await TaskFactory.seed(TaskFactory.table, [
			task(1, project.id, currentUser.id, {
				title: 'Did not get to it',
				start_date: yesterday.toISOString(),
				end_date: yesterday.add(1, 'hour').toISOString(),
				priority: 4,
			}),
			task(2, project.id, currentUser.id, {
				title: 'Overdue invoice',
				due_date: dayjs().subtract(2, 'day').toISOString(),
			}),
		])

		await page.goto('/')

		const rows = page.getByTestId('focusNeedsNow').locator('.focus-task')
		await expect(rows).toHaveCount(2)
		await expect(rows.nth(0)).toContainText('Overdue invoice')
		await expect(rows.nth(1)).toContainText(`Planned for ${yesterday.format('dddd')}, not done`)
		await expect(page.getByTestId('dashboardSummary')).toContainText('1 overdue')

		// It waits for a new time slot on the day plan.
		await page.getByRole('tab', {name: 'Day plan'}).click()
		await expect(page.getByTestId('dayPlanQueue')).toContainText('Did not get to it')
	})

	test('lists planned tasks in coming up, once and with when they are due', async ({authenticatedPage: page, currentUser}) => {
		const project = await seedProject(currentUser.id)
		const at = (offset: number, hour: number) => dayjs().add(offset, 'day').hour(hour).minute(0).second(0)
		await TaskFactory.seed(TaskFactory.table, [
			task(1, project.id, currentUser.id, {
				title: 'Write the draft',
				start_date: at(2, 9).toISOString(),
				end_date: at(2, 11).toISOString(),
				due_date: at(3, 12).toISOString(),
			}),
			task(2, project.id, currentUser.id, {
				title: 'Planned only',
				start_date: at(4, 14).toISOString(),
				end_date: at(4, 15).toISOString(),
			}),
		])

		await page.goto('/')

		const comingUp = page.locator('section[aria-labelledby="focus-coming-up"]')
		await expect(comingUp.locator('.focus-task')).toHaveCount(2)
		await expect(comingUp.locator('.focus-task').nth(0)).toContainText('Write the draft')
		await expect(comingUp.locator('.focus-task').nth(0)).toContainText(`Planned ${at(2, 9).format('ddd')} 09:00`)
		await expect(comingUp.locator('.focus-task').nth(0)).toContainText(`Due ${at(3, 12).format('ddd')} 12:00`)
		await expect(comingUp.locator('.focus-task').nth(1)).toContainText(`Planned ${at(4, 14).format('ddd')}`)
	})

	test('marks a task done from the focus list', async ({authenticatedPage: page, currentUser}) => {
		const project = await seedProject(currentUser.id)
		await TaskFactory.seed(TaskFactory.table, [
			task(1, project.id, currentUser.id, {
				title: 'Overdue invoice',
				due_date: dayjs().subtract(1, 'day').toISOString(),
			}),
		])

		await page.goto('/')

		const row = page.getByTestId('focusNeedsNow').locator('.focus-task', {hasText: 'Overdue invoice'})
		await expect(row).toBeVisible()
		const doneRequest = page.waitForResponse(response =>
			response.url().includes('/tasks/1') &&
			['POST', 'PUT', 'PATCH'].includes(response.request().method()),
		)
		await row.locator('.fancy-checkbox').click()
		const response = await doneRequest
		expect(response.ok()).toBe(true)

		await expect(page.getByTestId('focusNeedsNow')).toHaveCount(0)
		await expect(page.getByText('Nothing needs you right now.')).toBeVisible()
		await expect(page.getByTestId('dashboardSummary')).toContainText('1 done today')
	})

	test('lists the tasks done today and opens one again', async ({authenticatedPage: page, apiContext, currentUser, userToken}) => {
		const project = await seedProject(currentUser.id)
		await TaskFactory.seed(TaskFactory.table, [
			task(1, project.id, currentUser.id, {
				title: 'Call the landlord',
				due_date: dayjs().subtract(1, 'day').toISOString(),
				done: true,
				done_at: dayjs().startOf('day').add(1, 'second').toISOString(),
			}),
			task(2, project.id, currentUser.id, {
				title: 'Finished last week',
				done: true,
				done_at: dayjs().subtract(7, 'day').toISOString(),
			}),
		])

		await page.goto('/')
		const list = page.getByTestId('focusDoneToday')
		await expect(page.getByTestId('dashboardSummary')).toContainText('1 done today')
		await expect(list).toBeHidden()

		await page.getByRole('button', {name: 'Show done tasks'}).click()
		await expect(list.locator('.focus-task')).toHaveCount(1)
		await expect(list).toContainText('Call the landlord')

		await page.getByRole('button', {name: 'Hide done tasks'}).click()
		await expect(list).toBeHidden()

		await page.getByRole('button', {name: 'Show done tasks'}).click()
		await list.locator('.fancy-checkbox').click()
		await expect(page.getByTestId('focusNeedsNow')).toContainText('Call the landlord')
		await expect(list).toHaveCount(0)

		const stored = await apiContext.get('tasks/1', {headers: {Authorization: `Bearer ${userToken}`}})
		expect((await stored.json()).done).toBe(false)
	})

	test('shows how far the last viewed projects are', async ({authenticatedPage: page, currentUser}) => {
		const project = await seedProject(currentUser.id)
		await ProjectFactory.create(1, {
			id: 2,
			title: 'Nothing in here',
			owner_id: currentUser.id,
		}, false)
		await TaskFactory.seed(TaskFactory.table, [1, 2, 3].map(id => task(id, project.id, currentUser.id, {
			title: `Step ${id}`,
			due_date: dayjs().subtract(id, 'day').toISOString(),
			done: id === 3,
			done_at: id === 3 ? dayjs().subtract(2, 'day').toISOString() : undefined,
		})))
		await page.addInitScript(() => localStorage.setItem('projectHistory', JSON.stringify([{id: 1}, {id: 2}])))

		await page.goto('/')
		const projects = page.getByTestId('projectCardGrid')
		await expect(projects.getByRole('link', {name: 'Website relaunch 1 of 3 tasks done'})).toBeVisible()
		await expect(projects.locator('progress')).toHaveCount(1)
		await expect(projects.locator('progress')).toHaveAttribute('value', '33')
		await expect(projects.getByRole('link', {name: 'Nothing in here', exact: true})).toBeVisible()

		await page.getByTestId('focusNeedsNow').locator('.focus-task', {hasText: 'Step 1'})
			.locator('.fancy-checkbox').click()
		await expect(projects).toContainText('2 of 3')
	})

	test.describe('with time tracking', () => {
		test.beforeEach(async () => {
			await LicenseFactory.enable(['time_tracking'])
		})

		test.afterEach(async () => {
			await LicenseFactory.disable()
		})

		test('starts a quick timer and keeps it running across the tabs', async ({
			authenticatedPage: page,
			apiContext,
			currentUser,
			userToken,
		}) => {
			await seedProject(currentUser.id)

			await page.goto('/')
			const read = page.getByTestId('quickTimers').getByRole('button', {name: 'Read'})
			await read.click()
			await expect(read).toHaveAttribute('aria-pressed', 'true')
			await page.getByRole('tab', {name: 'Day plan'}).click()
			await page.reload()
			await expect(read).toHaveAttribute('aria-pressed', 'true')

			const response = await apiContext.get('/api/v2/time-entries', {
				headers: {Authorization: `Bearer ${userToken}`},
			})
			expect((await response.json()).items).toMatchObject([{
				comment: 'Read',
				end_time: null,
			}])
		})
	})

	test('keeps the chosen tab across reloads', async ({authenticatedPage: page, currentUser}) => {
		await seedProject(currentUser.id)

		await page.goto('/')
		await page.getByRole('tab', {name: 'Day plan'}).click()
		await expect(page.getByTestId('dayPlanCapacity')).toBeVisible()

		await page.reload()
		await expect(page.getByRole('tab', {name: 'Day plan'})).toHaveAttribute('aria-selected', 'true')
		await expect(page.getByTestId('dayPlanCapacity')).toBeVisible()
	})

	test('adds a task from the day plan and lists it as not scheduled yet', async ({authenticatedPage: page, apiContext, currentUser, userToken}) => {
		const project = await seedProject(currentUser.id)
		await updateUserSettings(apiContext, userToken, {default_project_id: project.id})

		await page.goto('/')
		await page.getByRole('tab', {name: 'Day plan'}).click()

		const addTask = page.locator('.add-task-textarea')
		await expect(addTask).toBeVisible()
		await addTask.fill('Write the release notes')
		const created = page.waitForResponse(response =>
			response.url().includes('/tasks/bulk') && response.request().method() === 'POST',
		)
		await addTask.press('Enter')
		await created

		await expect(page.getByTestId('dayPlanQueue')).toContainText('Write the release notes')
	})

	test('shows how full tomorrow is', async ({authenticatedPage: page, apiContext, currentUser, userToken}) => {
		const project = await seedProject(currentUser.id)
		const tomorrow = dayjs().add(1, 'day').startOf('day')
		await TaskFactory.seed(TaskFactory.table, [
			task(1, project.id, currentUser.id, {
				title: 'Order lab supplies',
				start_date: tomorrow.hour(10).toISOString(),
				end_date: tomorrow.hour(11).toISOString(),
			}),
		])

		await page.goto('/')
		await page.getByRole('tab', {name: 'Day plan'}).click()

		const card = page.getByTestId('dayPlanTomorrow')
		await expect(card).toContainText('1h planned')
		await expect(card).toContainText('Light day')

		const stretched = await apiContext.patch('/api/v2/tasks/1', {
			headers: {
				Authorization: `Bearer ${userToken}`,
				'Content-Type': 'application/merge-patch+json',
			},
			data: {end_date: tomorrow.hour(23).toISOString()},
		})
		expect(stretched.ok()).toBe(true)
		await page.reload()
		await expect(card).toContainText('13h planned')
		await expect(card).toContainText('more than your working hours')

		// The card is about the day after today, so it goes when another day is open.
		await page.locator('.plan-nav').getByRole('button', {name: 'Next'}).click()
		await expect(page.getByTestId('dayPlanCapacity')).toContainText('13h planned')
		await expect(card).toHaveCount(0)
	})

	test('plans the suggested task into a free gap', async ({authenticatedPage: page, currentUser}) => {
		const project = await seedProject(currentUser.id)
		await TaskFactory.seed(TaskFactory.table, [
			task(1, project.id, currentUser.id, {
				title: 'Draft the blog post',
				duration: HOUR,
				priority: 3,
			}),
		])

		await page.goto('/')
		await page.getByRole('tab', {name: 'Day plan'}).click()
		await expect(page.getByTestId('dayPlanQueue')).toContainText('Draft the blog post')

		// Tomorrow's working hours are all free, whatever the time is now.
		await page.locator('.plan-nav').getByRole('button', {name: 'Next'}).click()

		const suggestion = page.getByTestId('dayPlanSuggestion')
		await expect(suggestion).toContainText('Free from')
		await expect(suggestion).toContainText('Draft the blog post')
		const update = page.waitForResponse(response =>
			response.url().includes('/tasks/1') &&
			['POST', 'PUT', 'PATCH'].includes(response.request().method()),
		)
		await suggestion.getByRole('button', {name: 'Plan it'}).click()
		expect((await update).ok()).toBe(true)

		await expect(page.locator('.calendar-block')).toContainText('Draft the blog post')
		await expect(page.getByTestId('dayPlanQueue')).toHaveCount(0)
		await expect(page.getByTestId('dayPlanCapacity')).toContainText('1h planned')
	})

	test('plans a waiting task by dragging it onto the schedule', async ({authenticatedPage: page, currentUser}) => {
		const project = await seedProject(currentUser.id)
		await TaskFactory.seed(TaskFactory.table, [
			task(1, project.id, currentUser.id, {
				title: 'Draft the blog post',
				duration: HOUR,
				priority: 3,
			}),
		])
		await page.goto('/')
		await page.getByRole('tab', {name: 'Day plan'}).click()

		const update = page.waitForResponse(response =>
			response.url().includes('/tasks/1') && response.request().method() === 'PATCH')
		await page.getByTestId('dayPlanQueue').locator('.plan-queue-row').dragTo(page.locator('.home-day-plan .day-column'))
		expect((await update).ok()).toBe(true)

		await expect(page.locator('.calendar-block')).toContainText('Draft the blog post')
	})
})
