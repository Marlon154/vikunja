import {type Page} from '@playwright/test'
import {test, expect} from '../../support/fixtures'
import {ProjectFactory} from '../../factories/project'
import {TaskFactory} from '../../factories/task'
import {BucketFactory} from '../../factories/bucket'
import {TaskBucketFactory} from '../../factories/task_buckets'
import {TaskRelationFactory} from '../../factories/task_relation'
import {TaskReminderFactory} from '../../factories/task_reminders'
import {createDefaultViews} from '../project/prepareProjects'

test.describe('Task recurrence', () => {
	test.beforeEach(async () => {
		await ProjectFactory.create(1, {id: 1})
	})

	test('sets repeat-every-day via preset button', async ({authenticatedPage: page, apiContext, userToken}) => {
		const [task] = await TaskFactory.create(1, {
			id: 1,
			project_id: 1,
			due_date: new Date(Date.now() + 86_400_000).toISOString(),
		}, false)
		await page.goto(`/tasks/${task.id}`)

		await page.locator('.task-view .property-repeat .property-value-button').click()

		const save = page.waitForResponse(r =>
			new URL(r.url()).pathname.endsWith(`/tasks/${task.id}`) && r.request().method() === 'PATCH',
		)
		await page.getByRole('button', {name: 'Every Day'}).click()
		expect((await save).ok()).toBeTruthy()
		const response = await apiContext.get(`/api/v2/tasks/${task.id}`, {headers: {Authorization: `Bearer ${userToken}`}})
		expect(await response.json()).toMatchObject({repeat_unit: 'day', repeat_interval: 1, repeat_after: 86400})
	})

	for (const view of ['task detail', 'project list', 'Kanban board', 'related tasks']) {
		test(`completing and undoing a recurring task from the ${view}`, async ({
			authenticatedPage: page,
			apiContext,
			userToken,
		}) => {
			await createDefaultViews(1)
			const day = 86_400_000
			const due = Math.floor(Date.now() / 1000) * 1000 + 2 * day
			const [task] = await TaskFactory.create(1, {
				id: 1,
				project_id: 1,
				start_date: new Date(due - day).toISOString(),
				due_date: new Date(due).toISOString(),
				end_date: new Date(due + day).toISOString(),
				repeat_after: 86400,
			})
			await TaskReminderFactory.create(1, {
				task_id: task.id,
				reminder: new Date(due - 3_600_000).toISOString(),
			})

			async function expectSchedule(expectedDue: number) {
				const response = await apiContext.get(`/api/v2/tasks/${task.id}`, {
					headers: {Authorization: `Bearer ${userToken}`},
				})
				expect(response.ok()).toBe(true)
				const saved = await response.json()
				expect(saved.done).toBe(false)
				expect(Date.parse(saved.start_date)).toBe(expectedDue - day)
				expect(Date.parse(saved.due_date)).toBe(expectedDue)
				expect(Date.parse(saved.end_date)).toBe(expectedDue + day)
				expect(Date.parse(saved.reminders[0].reminder)).toBe(expectedDue - 3_600_000)
			}

			if (view === 'task detail') {
				await page.goto(`/tasks/${task.id}`)
				await page.getByRole('button', {name: 'Mark task done!'}).click()
			} else if (view === 'project list') {
				await page.goto('/projects/1/1')
				await page.locator(`[data-task-id="${task.id}"] .fancy-checkbox`).click()
			} else if (view === 'Kanban board') {
				const [bucket] = await BucketFactory.create(1, {project_view_id: 4})
				await TaskBucketFactory.create(1, {
					project_view_id: 4,
					bucket_id: bucket.id,
					task_id: task.id,
				})
				await page.goto('/projects/1/4')
				await page.locator('.kanban-card').getByRole('link', {name: task.title}).click({
					modifiers: ['ControlOrMeta'],
				})
			} else {
				const [parent] = await TaskFactory.create(1, {id: 2}, false)
				await TaskRelationFactory.create(1, {
					task_id: parent.id,
					other_task_id: task.id,
				})
				await page.goto(`/tasks/${parent.id}`)
				await page.locator('.related-tasks .task-done-checkbox').click()
			}

			const undo = page.locator('.global-notification').getByRole('button', {name: 'Undo', exact: true})
			await expect(undo).toBeVisible()
			await expectSchedule(due + day)

			const undone = page.waitForResponse(r =>
				new URL(r.url()).pathname.endsWith(`/tasks/${task.id}`) && r.request().method() === 'PATCH',
			)
			await undo.click()
			expect((await undone).ok()).toBe(true)
			await expectSchedule(due)
		})
	}

	test('repeats on chosen weekdays', async ({authenticatedPage: page, apiContext, userToken}) => {
		const [task] = await TaskFactory.create(1, {
			id: 1,
			project_id: 1,
			due_date: new Date(Date.now() + 86_400_000).toISOString(),
		}, false)
		await page.goto(`/tasks/${task.id}`)
		await page.locator('.task-view .property-repeat .property-value-button').click()

		const saved = () => page.waitForResponse(r =>
			new URL(r.url()).pathname.endsWith(`/tasks/${task.id}`) && r.request().method() === 'PATCH',
		)
		const workdays = saved()
		await page.getByRole('button', {name: 'Every workday'}).click()
		expect((await workdays).ok()).toBeTruthy()

		// The user's work week, Monday to Friday by default.
		const days = page.getByRole('group', {name: 'Days of the week'})
		await expect(days.getByRole('button', {name: 'Monday'})).toHaveAttribute('aria-pressed', 'true')
		await expect(days.getByRole('button', {name: 'Saturday'})).toHaveAttribute('aria-pressed', 'false')

		const chosen = saved()
		await days.getByRole('button', {name: 'Saturday'}).click()
		expect((await chosen).ok()).toBeTruthy()

		const response = await apiContext.get(`/api/v2/tasks/${task.id}`, {headers: {Authorization: `Bearer ${userToken}`}})
		expect(await response.json()).toMatchObject({repeat_unit: 'weekday', repeat_interval: 1, repeat_weekdays: 0b1111110})
	})

	test('completing a workday task on a Friday moves it to Monday', async ({
		authenticatedPage: page, apiContext, userToken,
	}) => {
		// The next Friday at least a day ahead, at noon UTC so no time zone moves it to another day.
		const friday = new Date(Date.now() + 86_400_000)
		friday.setUTCDate(friday.getUTCDate() + (5 - friday.getUTCDay() + 7) % 7)
		friday.setUTCHours(12, 0, 0, 0)
		const [task] = await TaskFactory.create(1, {
			id: 1,
			project_id: 1,
			due_date: friday.toISOString(),
			repeat_unit: 'weekday',
			repeat_interval: 1,
		}, false)
		await page.goto(`/tasks/${task.id}`)

		await expect(page.locator('.task-view .property-repeat')).toContainText('Every workday')

		const completed = page.waitForResponse(r =>
			new URL(r.url()).pathname.endsWith(`/tasks/${task.id}`) && r.request().method() === 'PATCH',
		)
		await page.locator('.task-view .action-buttons .button').filter({hasText: 'Mark task done!'}).click()
		await completed

		const response = await apiContext.get(`/api/v2/tasks/${task.id}`, {headers: {Authorization: `Bearer ${userToken}`}})
		const refreshed = await response.json()
		expect(refreshed.done).toBe(false)
		const due = new Date(refreshed.due_date)
		expect(due.getUTCDay()).toBe(1)
		// Three days later; a daylight saving change in the user's time zone that weekend moves it by an hour.
		expect(Math.abs(due.getTime() - friday.getTime() - 3 * 86_400_000)).toBeLessThanOrEqual(3_600_000)
	})
	test.describe('a weekly checklist kept as subtasks', () => {
		const week = 7 * 86_400_000
		let due: Date
		let checklistDue: Date

		test.beforeEach(async () => {
			due = new Date(Date.now() + 86_400_000)
			checklistDue = new Date(due.getTime() - 2 * 3_600_000)
			await TaskFactory.create(1, {
				id: 1,
				title: 'Weekly review',
				due_date: due.toISOString(),
				repeat_unit: 'week',
				repeat_interval: 1,
				repeat_after: 7 * 86400,
			}, false)
			await TaskFactory.create(1, {id: 2, title: 'Inbox zero', done: true, due_date: checklistDue.toISOString()}, false)
			await TaskFactory.create(1, {id: 3, title: 'Plan next week', done: true}, false)
			// Each subtask relation is stored from both sides.
			await TaskRelationFactory.create(1, {id: 1, task_id: 1, other_task_id: 2, relation_kind: 'subtask'}, false)
			await TaskRelationFactory.create(1, {id: 2, task_id: 2, other_task_id: 1, relation_kind: 'parenttask'}, false)
			await TaskRelationFactory.create(1, {id: 3, task_id: 1, other_task_id: 3, relation_kind: 'subtask'}, false)
			await TaskRelationFactory.create(1, {id: 4, task_id: 3, other_task_id: 1, relation_kind: 'parenttask'}, false)
		})

		const subtask = (page: Page, title: string) => page.locator('.related-tasks .task').filter({hasText: title}).getByRole('checkbox')

		async function markDone(page: Page) {
			const completed = page.waitForResponse(r =>
				new URL(r.url()).pathname.endsWith('/tasks/1') && r.request().method() === 'PATCH',
			)
			await page.locator('.task-view .action-buttons .button').filter({hasText: 'Mark task done!'}).click()
			expect((await completed).ok()).toBeTruthy()
		}

		test('reopens with the task and moves along with it', async ({authenticatedPage: page, apiContext, userToken}) => {
			await page.goto('/tasks/1')
			await expect(subtask(page, 'Inbox zero')).toBeChecked()

			await markDone(page)

			await expect(subtask(page, 'Inbox zero')).not.toBeChecked()
			await expect(subtask(page, 'Plan next week')).not.toBeChecked()
			const response = await apiContext.get('/api/v2/tasks/2', {headers: {Authorization: `Bearer ${userToken}`}})
			const reopened = await response.json()
			expect(reopened.done).toBe(false)
			// A week later; a daylight saving change in the user's time zone moves it by an hour.
			expect(Math.abs(new Date(reopened.due_date).getTime() - checklistDue.getTime() - week)).toBeLessThanOrEqual(3_600_000)
		})

		test('stays done when the task says so', async ({authenticatedPage: page, apiContext, userToken}) => {
			await page.goto('/tasks/1')
			await page.locator('.task-view .property-repeat .property-value-button').click()

			const saved = page.waitForResponse(r =>
				new URL(r.url()).pathname.endsWith('/tasks/1') && r.request().method() === 'PATCH',
			)
			await expect(page.getByRole('checkbox', {name: 'Reopen subtasks when this repeats'})).toBeChecked()
			await page.getByText('Reopen subtasks when this repeats').click()
			expect((await saved).ok()).toBeTruthy()

			await markDone(page)

			const headers = {Authorization: `Bearer ${userToken}`}
			expect(await (await apiContext.get('/api/v2/tasks/1', {headers})).json()).toMatchObject({done: false, repeat_subtasks: 'keep'})
			expect(await (await apiContext.get('/api/v2/tasks/2', {headers})).json()).toMatchObject({done: true})
		})
	})
})
