import {test, expect} from '../../support/fixtures'
import type {APIRequestContext, Page, Locator} from '@playwright/test'

import {BucketFactory} from '../../factories/bucket'
import {ProjectFactory} from '../../factories/project'
import {ProjectViewFactory} from '../../factories/project_view'
import {TaskFactory} from '../../factories/task'
import {TaskBucketFactory} from '../../factories/task_buckets'
import {TimeEntryFactory} from '../../factories/time_entry'
import {LicenseFactory} from '../../factories/license'
import {UserFactory} from '../../factories/user'
import {UserProjectFactory} from '../../factories/users_project'
import {createProjects} from '../project/prepareProjects'
import {clickTaskAction} from '../../support/taskDetail'
import {updateUserSettings} from '../../support/updateUserSettings'

// Pick a project in the form's project picker. Waits for the project store to
// hydrate (the sidebar shows it) before searching so the result is there.
async function selectProject(page: Page, form: Locator, title: string) {
	await expect(page.locator('.menu-container').getByText(title)).toBeVisible()
	const input = form.locator('.multiselect').first().locator('input')
	await input.click()
	// pressSequentially (not fill) so the multiselect's @keyup search fires.
	await input.pressSequentially(title, {delay: 30})
	await form.locator('.search-result-button').filter({hasText: title}).first().click()
}

// Pick a task in the form's task picker (the second multiselect, after project).
async function selectTask(form: Locator, title: string) {
	const input = form.locator('.multiselect').nth(1).locator('input')
	await input.click()
	await input.pressSequentially(title, {delay: 30})
	await form.locator('.search-result-button').filter({hasText: title}).first().click()
}

// Open the time-tracking section on a task detail page.
async function openTaskTimeTracking(page: Page, taskId: number): Promise<Locator> {
	await page.goto(`/tasks/${taskId}`)
	await clickTaskAction(page, 'Track time')
	const section = page.locator('.task-time-tracking')
	await expect(section).toBeVisible()
	return section
}

test.describe('Time tracking', () => {
	test.describe('with the feature licensed', () => {
		test.beforeEach(async () => {
			await LicenseFactory.enable(['time_tracking'])
		})

		test.afterEach(async () => {
			await LicenseFactory.disable()
		})

		test('shows the page and the sidebar entry', async ({authenticatedPage: page}) => {
			await page.goto('/')
			await expect(page.locator('.menu-container').getByRole('link', {name: 'Time tracking'})).toBeVisible()

			await page.goto('/time-tracking')
			await expect(page.locator('[data-cy="addTimeEntry"]')).toBeVisible()
		})

		test('logs a manual time entry', async ({authenticatedPage: page, apiContext, userToken}) => {
			await ProjectFactory.create(1, {title: 'E2E tracked project'}, false)

			await page.goto('/time-tracking')
			await page.locator('[data-cy="addTimeEntry"]').click()

			const form = page.locator('[data-cy="timeEntryForm"]')
			await expect(form).toBeVisible()

			await selectProject(page, form, 'E2E tracked project')
			// Smart-fill populates both from and to, so the entry is complete.
			await form.locator('[data-cy="smartFill"]').click()
			await form.locator('[data-cy="saveTimeEntry"]').click()

			await expect(page.locator('[data-cy="timeEntry"]').filter({hasText: 'E2E tracked project'})).toBeVisible()
			await page.reload()
			await expect(page.locator('[data-cy="timeEntry"]')).toHaveCount(1)
			const stored = await apiContext.get('/api/v2/time-entries', {headers: {Authorization: `Bearer ${userToken}`}})
			expect(stored.ok()).toBeTruthy()
			expect((await stored.json()).items).toEqual([expect.objectContaining({end_time: expect.any(String)})])
		})

		test('saving with an empty To logs a completed entry, not a running timer', async ({authenticatedPage: page}) => {
			await ProjectFactory.create(1, {title: 'E2E save project'}, false)

			await page.goto('/time-tracking')
			await page.locator('[data-cy="addTimeEntry"]').click()
			const form = page.locator('[data-cy="timeEntryForm"]')
			await selectProject(page, form, 'E2E save project')
			// No smart-fill: leave "To" empty, then Save.
			await form.locator('[data-cy="saveTimeEntry"]').click()

			// The entry is completed (no open-ended "…") and no timer started.
			const entries = page.locator('[data-cy="timeEntry"]')
			await expect(entries).toHaveCount(1)
			await expect(entries.first()).not.toContainText('…')
			await expect(page.locator('[data-cy="timerBadge"]')).not.toBeVisible()
		})

		test('switching from a task to a project logs against the project', async ({authenticatedPage: page}) => {
			await ProjectFactory.create(1, {id: 1, title: 'XOR project'}, false)
			await TaskFactory.create(1, {id: 1, title: 'XOR task', project_id: 1}, false)

			await page.goto('/time-tracking')
			await page.locator('[data-cy="addTimeEntry"]').click()
			const form = page.locator('[data-cy="timeEntryForm"]')

			// Pick a task, then change your mind to a project — the task must be cleared.
			await selectTask(form, 'XOR task')
			await selectProject(page, form, 'XOR project')

			await form.locator('[data-cy="smartFill"]').click()
			await form.locator('[data-cy="saveTimeEntry"]').click()

			const entry = page.locator('[data-cy="timeEntry"]').first()
			await expect(entry).toContainText('XOR project')
			await expect(entry).not.toContainText('XOR task')
		})

		test('starts a timer and stopping it updates the same entry in the list', async ({authenticatedPage: page}) => {
			await ProjectFactory.create(1, {title: 'E2E timer project'}, false)

			await page.goto('/time-tracking')
			await page.locator('[data-cy="addTimeEntry"]').click()

			const form = page.locator('[data-cy="timeEntryForm"]')
			await selectProject(page, form, 'E2E timer project')
			await form.locator('[data-cy="startTimer"]').click()

			const badge = page.locator('[data-cy="timerBadge"]')
			await expect(badge).toBeVisible()

			// The running entry is in the list with an open-ended time range.
			const entries = page.locator('[data-cy="timeEntry"]')
			await expect(entries).toHaveCount(1)
			await expect(entries.first()).toContainText('…')

			await badge.locator('[data-cy="stopTimer"]').click()
			await expect(badge).not.toBeVisible()

			// The same entry is updated in place — end time set, no longer open-ended.
			await expect(entries).toHaveCount(1)
			await expect(entries.first()).not.toContainText('…')
		})

		test('does not show another user\'s readable running timer in the header', async ({
			authenticatedPage: page,
			currentUser,
		}) => {
			const [timerOwner] = await UserFactory.create(1, {id: currentUser.id + 100}, false)
			const [sharedProject] = await ProjectFactory.create(1, {
				id: 1001,
				title: 'Shared active timer project',
				owner_id: timerOwner.id,
			}, false)
			await UserProjectFactory.create(1, {
				project_id: sharedProject.id,
				user_id: currentUser.id,
				permission: 0,
			}, false)
			await TimeEntryFactory.create(1, {
				project_id: sharedProject.id,
				user_id: timerOwner.id,
				end_time: null,
				comment: 'other user running timer',
			}, false)

			const activeTimerHydrated = page.waitForResponse(response =>
				response.request().method() === 'GET' &&
				response.url().includes('/api/v2/time-entries') &&
				new URL(response.url()).searchParams.get('per_page') === '1',
			)
			await page.goto('/time-tracking')
			await activeTimerHydrated

			await expect(page.locator('[data-cy="timeEntry"]').filter({hasText: 'other user running timer'})).toBeVisible()
			await expect(page.locator('[data-cy="timerBadge"]')).not.toBeVisible()
		})

		test('hides edit/delete on entries owned by another user', async ({authenticatedPage: page, currentUser}) => {
			const [other] = await UserFactory.create(1, {id: currentUser.id + 100}, false)
			const [shared] = await ProjectFactory.create(1, {id: 2001, title: 'Shared log project', owner_id: other.id}, false)
			await UserProjectFactory.create(1, {project_id: shared.id, user_id: currentUser.id, permission: 0}, false)
			await TimeEntryFactory.create(1, {id: 10, project_id: shared.id, user_id: other.id, comment: 'theirs'}, false)
			await TimeEntryFactory.create(1, {id: 11, project_id: shared.id, user_id: currentUser.id, comment: 'mine'}, false)

			await page.goto('/time-tracking')
			const theirs = page.locator('[data-cy="timeEntry"]').filter({hasText: 'theirs'})
			const mine = page.locator('[data-cy="timeEntry"]').filter({hasText: 'mine'})
			await expect(theirs).toBeVisible()
			await expect(mine).toBeVisible()

			// The current user keeps the controls on their own entry, but not the other's.
			await expect(mine.locator('[data-cy="editTimeEntry"]')).toBeVisible()
			await expect(theirs.locator('[data-cy="editTimeEntry"]')).toHaveCount(0)
			await expect(theirs.locator('[data-cy="deleteTimeEntry"]')).toHaveCount(0)
		})

		test('task detail: logs an entry and toggles the form with the + button', async ({authenticatedPage: page}) => {
			await ProjectFactory.create(1, {title: 'P'}, false)
			await TaskFactory.create(1, {title: 'Tracked task', project_id: 1}, false)

			const section = await openTaskTimeTracking(page, 1)
			const form = section.locator('[data-cy="timeEntryForm"]')

			// No entries yet → the form is shown implicitly.
			await expect(form).toBeVisible()

			await form.locator('[data-cy="smartFill"]').click()
			await form.locator('[data-cy="saveTimeEntry"]').click()
			await expect(section.locator('[data-cy="timeEntry"]')).toHaveCount(1)

			// With an entry, the form collapses behind the + button.
			await expect(form).not.toBeVisible()
			const addButton = section.locator('[data-cy="addTaskTimeEntry"]')
			await expect(addButton).toBeVisible()
			await addButton.click()
			await expect(form).toBeVisible()
		})

		test('task detail: stopping a timer updates the entry in the list', async ({authenticatedPage: page}) => {
			await ProjectFactory.create(1, {title: 'P'}, false)
			await TaskFactory.create(1, {title: 'Timed task', project_id: 1}, false)

			const section = await openTaskTimeTracking(page, 1)
			await section.locator('[data-cy="timeEntryForm"] [data-cy="startTimer"]').click()

			const badge = page.locator('[data-cy="timerBadge"]')
			await expect(badge).toBeVisible()

			const entries = section.locator('[data-cy="timeEntry"]')
			await expect(entries).toHaveCount(1)
			await expect(entries.first()).toContainText('…')

			await badge.locator('[data-cy="stopTimer"]').click()
			await expect(badge).not.toBeVisible()

			await expect(entries).toHaveCount(1)
			await expect(entries.first()).not.toContainText('…')
		})

		test('edits an entry from the list', async ({authenticatedPage: page, apiContext, userToken}) => {
			await ProjectFactory.create(1, {id: 1, title: 'Edit project'}, false)
			await TaskFactory.create(1, {id: 1, project_id: 1, title: 'Tracked task'}, false)
			await TimeEntryFactory.create(1, {id: 1, task_id: 1, comment: 'original comment'}, false)
			const taskRequests: string[] = []
			page.on('request', request => {
				if (/\/api\/v2\/tasks\/\d+$/.test(new URL(request.url()).pathname)) taskRequests.push(request.url())
			})

			await page.goto('/time-tracking')
			const entries = page.locator('[data-cy="timeEntry"]')
			await expect(entries).toHaveCount(1)
			await expect(entries.first()).toContainText('Tracked task')
			await expect(entries.first()).toContainText('Edit project')

			await entries.first().locator('[data-cy="editTimeEntry"]').click()
			const form = page.locator('[data-cy="timeEntryForm"]')
			const comment = form.locator('[data-cy="timeEntryComment"]')
			await expect(form.locator('.multiselect').nth(1).locator('input')).toHaveValue('Tracked task')
			await expect(comment).toHaveValue('original comment')
			await comment.fill('edited comment')
			await form.locator('[data-cy="updateTimeEntry"]').click()

			await expect(entries).toHaveCount(1)
			await expect(entries.first()).toContainText('edited comment')
			await expect(entries.first()).not.toContainText('original comment')
			await page.reload()
			await expect(entries.first()).toContainText('edited comment')
			const stored = await apiContext.get('/api/v2/time-entries/1', {headers: {Authorization: `Bearer ${userToken}`}})
			expect(stored.ok()).toBeTruthy()
			expect(await stored.json()).toMatchObject({comment: 'edited comment', task_id: 1, task: {id: 1, title: 'Tracked task'}})
			expect(taskRequests).toEqual([])
		})

		test('keeps a newer draft when an earlier update finishes', async ({
			authenticatedPage: page,
			apiContext,
			userToken,
		}) => {
			await ProjectFactory.create(1, {
				id: 1,
				title: 'Draft project',
			}, false)
			await TimeEntryFactory.create(1, {
				id: 1,
				project_id: 1,
				comment: 'original',
			}, false)
			await page.goto('/time-tracking')
			await page.locator('[data-cy="editTimeEntry"]').click()
			const comment = page.locator('[data-cy="timeEntryComment"]')
			await comment.fill('first draft')
			let release!: () => void
			let received!: () => void
			const responseGate = new Promise<void>(resolve => { release = resolve })
			const requestReceived = new Promise<void>(resolve => { received = resolve })
			await page.route('**/api/v2/time-entries/1', async route => {
				if (route.request().method() !== 'PUT') return route.continue()
				const response = await route.fetch()
				received()
				await responseGate
				await route.fulfill({response})
			})
			await page.locator('[data-cy="updateTimeEntry"]').click()
			await requestReceived
			await comment.fill('newer draft')
			release()
			await expect(page.locator('[data-cy="timeEntry"]')).toContainText('first draft')
			await expect(page.locator('[data-cy="updateTimeEntry"]')).not.toHaveClass(/is-loading/)
			await expect(comment).toHaveValue('newer draft')
			const stored = await apiContext.get('/api/v2/time-entries/1', {
				headers: {Authorization: `Bearer ${userToken}`},
			})
			expect((await stored.json()).comment).toBe('first draft')
		})

		test('deletes an entry from the list', async ({authenticatedPage: page, apiContext, userToken}) => {
			await ProjectFactory.create(1, {id: 1, title: 'Delete project'}, false)
			await TimeEntryFactory.create(1, {id: 1, project_id: 1, comment: 'to be deleted'}, false)

			await page.goto('/time-tracking')
			const entries = page.locator('[data-cy="timeEntry"]')
			await expect(entries).toHaveCount(1)

			await entries.first().locator('[data-cy="deleteTimeEntry"]').click()
			await expect(entries).toHaveCount(0)
			await page.reload()
			await expect(entries).toHaveCount(0)
			const stored = await apiContext.get('/api/v2/time-entries', {headers: {Authorization: `Bearer ${userToken}`}})
			expect(stored.ok()).toBeTruthy()
			expect((await stored.json()).items ?? []).toEqual([])
		})

		test('filters by project, reflected in the url and restored on reload', async ({authenticatedPage: page}) => {
			await ProjectFactory.create(1, {id: 1, title: 'Alpha'}, false)
			await ProjectFactory.create(1, {id: 2, title: 'Beta'}, false)
			await TimeEntryFactory.create(1, {id: 1, project_id: 1, comment: 'alpha entry'}, false)
			await TimeEntryFactory.create(1, {id: 2, project_id: 2, comment: 'beta entry'}, false)

			await page.goto('/time-tracking')
			const entries = page.locator('[data-cy="timeEntry"]')
			await expect(entries).toHaveCount(2)

			// Narrow to project Alpha in the filter modal.
			await page.locator('[data-cy="openTimeTrackingFilters"]').click()
			const dialog = page.locator('dialog[open]')
			const projectInput = dialog.locator('.multiselect').first().locator('input')
			await projectInput.click()
			await projectInput.pressSequentially('Alpha', {delay: 30})
			await dialog.locator('.search-result-button').filter({hasText: 'Alpha'}).first().click()

			// The filter is written to the url.
			await expect(page).toHaveURL(/[?&]project=1\b/)

			// ...and survives a reload (restored from the url): only Alpha's entry.
			await page.reload()
			await expect(entries).toHaveCount(1)
			await expect(entries.first()).toContainText('Alpha')
			await expect(page).toHaveURL(/[?&]project=1\b/)
		})

		test('filters by user, reflected in the url', async ({authenticatedPage: page, currentUser}) => {
			const [other] = await UserFactory.create(1, {id: currentUser.id + 100}, false)
			const [shared] = await ProjectFactory.create(1, {id: 1, title: 'Shared', owner_id: other.id}, false)
			await UserProjectFactory.create(1, {project_id: shared.id, user_id: currentUser.id, permission: 0}, false)
			await TimeEntryFactory.create(1, {id: 10, project_id: shared.id, user_id: other.id, comment: 'theirs'}, false)
			await TimeEntryFactory.create(1, {id: 11, project_id: shared.id, user_id: currentUser.id, comment: 'mine'}, false)

			await page.goto('/time-tracking')
			const entries = page.locator('[data-cy="timeEntry"]')
			await expect(entries).toHaveCount(2)

			await page.locator('[data-cy="openTimeTrackingFilters"]').click()
			const dialog = page.locator('dialog[open]')
			const userInput = dialog.getByPlaceholder('Search for a user…')
			await userInput.click()
			await userInput.pressSequentially(other.username, {delay: 10})
			const result = dialog.locator('.search-result-button').filter({hasText: other.username}).first()
			await expect(result).toBeVisible({timeout: 5000})
			await result.click()

			await expect(page).toHaveURL(new RegExp(`[?&]user=${other.username}\\b`))
		})

		test('clearing the date range does not crash the page', async ({authenticatedPage: page}) => {
			await page.goto('/time-tracking')
			// The default range surfaces as "Today" in the toolbar label.
			await expect(page.locator('.time-tracking__range')).toHaveText('Today')

			await page.locator('[data-cy="openTimeTrackingFilters"]').click()
			// Open the range popup (its trigger is the first button in the picker) and clear via Custom.
			await page.locator('dialog[open] .datepicker-with-range-container').getByRole('button').first().click()
			await page.getByRole('button', {name: 'Custom', exact: true}).click()

			// rangeLabel must not call getFullYear on a null date — the page stays alive.
			await expect(page.locator('.time-tracking__range')).toHaveText('Select a range')
			await expect(page.locator('[data-cy="addTimeEntry"]')).toBeVisible()
		})

		test('clears user filter search results when the search input is cleared', async ({authenticatedPage: page, currentUser}) => {
			const [other] = await UserFactory.create(1, {id: currentUser.id + 100}, false)

			await page.goto('/time-tracking')
			await page.locator('[data-cy="openTimeTrackingFilters"]').click()
			const userMultiselect = page.locator('dialog[open] .field').filter({has: page.locator('label', {hasText: /^User$/})}).locator('.multiselect')
			const input = userMultiselect.locator('input')

			await input.click()
			await input.pressSequentially(other.username, {delay: 10})
			await expect(userMultiselect.locator('.search-result-button').filter({hasText: other.username})).toBeVisible({timeout: 5000})

			await input.press('ControlOrMeta+a')
			await input.press('Backspace')
			await expect(input).toHaveValue('')
			await expect(userMultiselect.locator('.search-results')).toHaveCount(0)
		})

		test.describe('without project or task', () => {
			test('logs an entry with nothing selected', async ({
				authenticatedPage: page,
				apiContext,
				userToken,
			}) => {
				await page.goto('/time-tracking')
				await page.locator('[data-cy="addTimeEntry"]').click()
				const form = page.locator('[data-cy="timeEntryForm"]')
				await expect(form.locator('[data-cy="timeEntryPrivateHint"]')).toBeVisible()

				await form.locator('[data-cy="timeEntryComment"]').fill('private work')
				await form.locator('[data-cy="smartFill"]').click()
				await form.locator('[data-cy="saveTimeEntry"]').click()

				const entry = page.locator('[data-cy="timeEntry"]').filter({hasText: 'private work'})
				await expect(entry.locator('[data-cy="timeEntryNoProject"]')).toBeVisible()
				await page.reload()
				await expect(entry.locator('[data-cy="timeEntryNoProject"]')).toBeVisible()

				const stored = await apiContext.get('/api/v2/time-entries', {
					headers: {Authorization: `Bearer ${userToken}`},
				})
				expect((await stored.json()).items).toEqual([
					expect.objectContaining({
						comment: 'private work',
						task_id: 0,
						project_id: 0,
					}),
				])
			})

			test('starts a timer with nothing selected', async ({
				authenticatedPage: page,
				apiContext,
				userToken,
			}) => {
				await page.goto('/time-tracking')
				await page.locator('[data-cy="addTimeEntry"]').click()
				await page.locator('[data-cy="timeEntryForm"] [data-cy="startTimer"]').click()

				const badge = page.locator('[data-cy="timerBadge"]')
				await expect(badge).toContainText('No project')

				const stored = await apiContext.get('/api/v2/time-entries', {
					headers: {Authorization: `Bearer ${userToken}`},
				})
				expect((await stored.json()).items).toEqual([
					expect.objectContaining({
						task_id: 0,
						project_id: 0,
						end_time: null,
					}),
				])
				await page.reload()
				await expect(badge).toContainText('No project')
			})

			test('clearing the project of an entry detaches it', async ({
				authenticatedPage: page,
				apiContext,
				userToken,
			}) => {
				await ProjectFactory.create(1, {
					id: 1,
					title: 'Detach project',
				}, false)
				await TimeEntryFactory.create(1, {
					id: 1,
					project_id: 1,
					comment: 'was on a project',
				}, false)

				await page.goto('/time-tracking')
				const entry = page.locator('[data-cy="timeEntry"]').filter({hasText: 'was on a project'})
				await expect(entry).toContainText('Detach project')
				await entry.locator('[data-cy="editTimeEntry"]').click()

				const form = page.locator('[data-cy="timeEntryForm"]')
				await form.locator('.multiselect').first().locator('.removal-button').click()
				await expect(form.locator('[data-cy="timeEntryPrivateHint"]')).toBeVisible()
				await form.locator('[data-cy="updateTimeEntry"]').click()

				await expect(entry.locator('[data-cy="timeEntryNoProject"]')).toBeVisible()
				const stored = await apiContext.get('/api/v2/time-entries/1', {
					headers: {Authorization: `Bearer ${userToken}`},
				})
				expect(await stored.json()).toMatchObject({
					task_id: 0,
					project_id: 0,
				})
			})

			test('editing only the comment keeps the project', async ({
				authenticatedPage: page,
				apiContext,
				userToken,
			}) => {
				await ProjectFactory.create(1, {
					id: 1,
					title: 'Keep project',
				}, false)
				await TimeEntryFactory.create(1, {
					id: 1,
					project_id: 1,
					comment: 'before',
				}, false)

				await page.goto('/time-tracking')
				const entries = page.locator('[data-cy="timeEntry"]')
				await entries.first().locator('[data-cy="editTimeEntry"]').click()
				const form = page.locator('[data-cy="timeEntryForm"]')
				await form.locator('[data-cy="timeEntryComment"]').fill('after')
				await form.locator('[data-cy="updateTimeEntry"]').click()

				await expect(entries.first()).toContainText('after')
				const stored = await apiContext.get('/api/v2/time-entries/1', {
					headers: {Authorization: `Bearer ${userToken}`},
				})
				expect(await stored.json()).toMatchObject({
					project_id: 1,
					comment: 'after',
				})
			})
		})
	})

	test.describe('quick timers', () => {
		test.beforeEach(async () => {
			await LicenseFactory.enable(['time_tracking'])
		})

		test.afterEach(async () => {
			await LicenseFactory.disable()
		})

		async function storedEntries(apiContext: APIRequestContext, userToken: string) {
			const response = await apiContext.get('/api/v2/time-entries', {
				headers: {Authorization: `Bearer ${userToken}`},
			})
			return (await response.json()).items
		}

		test('starts and stops a timer without a project', async ({authenticatedPage: page, apiContext, userToken}) => {
			await page.goto('/time-tracking')
			const read = page.locator('[data-cy="quickTimer"]').filter({hasText: 'Read'})
			await read.click()

			await expect(page.locator('[data-cy="timerBadge"]')).toBeVisible()
			await expect(read).toHaveAttribute('aria-pressed', 'true')
			await page.reload()
			await expect(read).toHaveAttribute('aria-pressed', 'true')

			await read.click()
			await expect(page.locator('[data-cy="timerBadge"]')).not.toBeVisible()
			const entries = await storedEntries(apiContext, userToken)
			expect(entries).toHaveLength(1)
			expect(entries[0]).toMatchObject({
				comment: 'Read',
				task_id: 0,
				project_id: 0,
			})
			expect(entries[0].end_time).not.toBeNull()
		})

		test('turns the plain start button into a stop button', async ({authenticatedPage: page}) => {
			await page.goto('/time-tracking')
			const group = page.locator('[data-cy="quickTimers"]')
			await group.getByRole('button', {name: 'Start timer'}).click()
			await expect(page.locator('[data-cy="timerBadge"]')).toBeVisible()

			await group.getByRole('button', {name: 'Stop timer'}).click()
			await expect(page.locator('[data-cy="timerBadge"]')).not.toBeVisible()
			await expect(group.getByRole('button', {name: 'Start timer'})).toBeVisible()
		})

		test('switches timers from a project page', async ({authenticatedPage: page, apiContext, userToken}) => {
			await createProjects(1)
			await page.goto('/projects/1/1')

			const group = page.locator('[data-cy="projectQuickTimers"]')
			await group.locator('[data-cy="quickTimer"]').filter({hasText: 'Code'}).click()
			await expect(group.locator('[data-cy="quickTimer"]').filter({hasText: 'Code'}))
				.toHaveAttribute('aria-pressed', 'true')

			await group.locator('[data-cy="projectTimerMenu"]').click()
			await group.locator('[data-cy="projectTimerMenuItem"]').filter({hasText: 'Read'}).click()
			await expect(group.locator('[data-cy="quickTimer"]').filter({hasText: 'Read'}))
				.toHaveAttribute('aria-pressed', 'true')

			const entries = await storedEntries(apiContext, userToken)
			expect(entries.map((entry: {comment: string, project_id: number, end_time: string | null}) => ({
				comment: entry.comment,
				project_id: entry.project_id,
				running: entry.end_time === null,
			}))).toEqual([
				{
					comment: 'Code',
					project_id: 1,
					running: false,
				},
				{
					comment: 'Read',
					project_id: 1,
					running: true,
				},
			])
		})

		test('offers every timer in the menu on a phone', async ({authenticatedPage: page}) => {
			await createProjects(1)
			await page.setViewportSize({
				width: 390,
				height: 800,
			})
			await page.goto('/projects/1/1')

			const group = page.locator('[data-cy="projectQuickTimers"]')
			await group.locator('[data-cy="projectTimerMenu"]').click()
			await expect(group.locator('[data-cy="quickTimer"]').first()).not.toBeVisible()
			await group.locator('[data-cy="projectTimerMenuItem"]').filter({hasText: 'Code'}).click()
			await expect(page.locator('[data-cy="timerBadge"]')).toBeVisible()
		})

		test('never pushes the filter button out of a narrow project header', async ({authenticatedPage: page}) => {
			await createProjects(1)
			for (const width of [1100, 1000, 900, 800]) {
				await page.setViewportSize({
					width,
					height: 800,
				})
				await page.goto('/projects/1/1')
				await expect(page.locator('[data-cy="projectTimerMenu"]')).toBeVisible()
				const filters = page.locator('.switch-view-container .filter-container')
				await expect.poll(async () => {
					const box = await filters.boundingBox()
					const container = await page.locator('.switch-view-container').boundingBox()
					return box!.x + box!.width - (container!.x + container!.width)
				}, `at ${width}px`).toBeLessThanOrEqual(1)
			}
		})

		test('shows the views as buttons as long as they fit beside the timers', async ({authenticatedPage: page}) => {
			await ProjectFactory.create(1)
			await ProjectViewFactory.create(4, {
				project_id: 1,
				title: (i: number) => ['List', 'Gantt', 'Table', 'Kanban'][i - 1],
			})
			await page.setViewportSize({
				width: 1280,
				height: 800,
			})
			await page.goto('/projects/1/1')
			await expect(page.locator('[data-cy="projectTimerMenu"]')).toBeVisible()
			const gantt = page.locator('.switch-view-container').getByRole('link', {name: 'Gantt'})
			await expect(gantt).toBeVisible()

			await page.setViewportSize({
				width: 800,
				height: 800,
			})
			await expect(gantt).not.toBeVisible()

			await page.setViewportSize({
				width: 1280,
				height: 800,
			})
			await expect(gantt).toBeVisible()
		})

		test('keeps edited timers and books one on its project', async ({
			authenticatedPage: page,
			apiContext,
			userToken,
		}) => {
			await ProjectFactory.create(1, {title: 'Thesis'}, false)
			await page.goto('/time-tracking')
			await page.locator('[data-cy="editQuickTimers"]').click()

			const editor = page.locator('[data-cy="quickTimersEditor"]')
			await editor.locator('[data-cy="removeQuickTimer"]').first().click()
			await editor.locator('[data-cy="addQuickTimer"]').click()
			const row = editor.locator('[data-cy="quickTimerRow"]').last()
			await row.locator('[data-cy="quickTimerTitle"]').fill('Write')
			await selectProject(page, row, 'Thesis')
			await editor.locator('[data-cy="saveQuickTimers"]').click()
			await expect(editor).not.toBeVisible()

			await page.reload()
			const buttons = page.locator('[data-cy="quickTimer"]')
			await expect(buttons).toHaveText([/Start timer/, /Read/, /Write\s*Thesis/])
			await buttons.last().click()
			await expect(page.locator('[data-cy="timerBadge"]')).toBeVisible()
			expect((await storedEntries(apiContext, userToken))[0]).toMatchObject({
				comment: 'Write',
				project_id: 1,
			})
		})

		test('keeps the project of a timer while that project is in the trash', async ({
			authenticatedPage: page,
			apiContext,
			userToken,
		}) => {
			await ProjectFactory.create(1, {title: 'Inbox'})
			await ProjectFactory.create(1, {
				id: 2,
				title: 'Thesis',
				deleted_at: new Date().toISOString(),
				deleted_by_id: 1,
			}, false)
			const timers = [
				{
					title: 'Code',
					project_id: 0,
				},
				{
					title: 'Review',
					project_id: 0,
				},
				{
					title: 'Review',
					project_id: 2,
				},
			]
			await updateUserSettings(apiContext, userToken, {frontend_settings: {quick_timers: timers}})
			await page.goto('/time-tracking')
			await expect(page.locator('.menu-container').getByText('Inbox')).toBeVisible()
			await page.locator('[data-cy="editQuickTimers"]').click()

			const editor = page.locator('[data-cy="quickTimersEditor"]')
			const trashed = editor.locator('[data-cy="quickTimerRow"]').last()
			await expect(trashed.getByPlaceholder('Project not available')).toBeVisible()
			await expect(editor.getByPlaceholder('Any project')).toHaveCount(2)

			// Tabbing through the project field makes it report, after a search delay of 200 ms, that it is empty.
			await trashed.locator('[data-cy="quickTimerTitle"]').focus()
			await page.keyboard.press('Tab')
			await expect(trashed.getByPlaceholder('Project not available')).toBeFocused()
			await page.waitForTimeout(400)
			await editor.locator('[data-cy="quickTimerTitle"]').first().fill('Write')
			await editor.locator('[data-cy="saveQuickTimers"]').click()
			await expect(editor).not.toBeVisible()

			const user = await apiContext.get('user', {headers: {Authorization: `Bearer ${userToken}`}})
			expect((await user.json()).settings.frontend_settings.quick_timers).toEqual([
				{
					title: 'Write',
					project_id: 0,
				},
				...timers.slice(1),
			])
		})

		test('starts and stops a timer on a board card', async ({authenticatedPage: page, apiContext, userToken}) => {
			const [{views}] = await createProjects(1)
			const [bucket] = await BucketFactory.create(1, {project_view_id: views[3].id})
			const tasks = await TaskFactory.create(3, {
				title: (i: number) => ['Write report', 'Review report', 'Old report'][i - 1],
				done: (i: number) => i === 3,
			})
			for (const [index, {id}] of tasks.entries()) {
				await TaskBucketFactory.create(1, {
					task_id: id,
					bucket_id: bucket.id,
					project_view_id: views[3].id,
				}, index === 0)
			}
			const cardOf = (title: string) => page.locator('.kanban .task').filter({hasText: title})
			await page.goto(`/projects/1/${views[3].id}`)
			await expect(cardOf('Old report')).toBeVisible()
			await expect(cardOf('Old report').locator('[data-cy="taskTimer"]')).toHaveCount(0)

			await cardOf('Write report').getByRole('button', {name: 'Start timer for Write report'}).click()
			const stop = cardOf('Write report').getByRole('button', {name: 'Stop timer for Write report'})
			await expect(stop).toContainText(/\d\d:\d\d/)
			await expect(page).toHaveURL(new RegExp(`/projects/1/${views[3].id}$`))
			await page.reload()
			await expect(stop).toBeVisible()
			await expect(cardOf('Write report')).toHaveClass(/is-tracked/)
			await expect(cardOf('Review report')).not.toHaveClass(/is-tracked/)

			// Starting another card ends the first timer.
			await cardOf('Review report').getByRole('button', {name: 'Start timer for Review report'}).click()
			await expect(cardOf('Review report')).toHaveClass(/is-tracked/)
			await expect(cardOf('Write report')).not.toHaveClass(/is-tracked/)
			await cardOf('Review report').getByRole('button', {name: 'Stop timer for Review report'}).click()
			await expect(page.locator('[data-cy="timerBadge"]')).not.toBeVisible()

			const entries = await storedEntries(apiContext, userToken)
			expect(entries.map((entry: {task_id: number, end_time: string | null}) => ({
				task_id: entry.task_id,
				running: entry.end_time === null,
			})).sort((a: {task_id: number}, b: {task_id: number}) => a.task_id - b.task_id)).toEqual([
				{
					task_id: tasks[0].id,
					running: false,
				},
				{
					task_id: tasks[1].id,
					running: false,
				},
			])
		})

		test('stops a timer with a comment on a card, even once the task is done', async ({authenticatedPage: page}) => {
			const [{views}] = await createProjects(1)
			const [bucket] = await BucketFactory.create(1, {project_view_id: views[3].id})
			const [task] = await TaskFactory.create(1, {title: 'Write report'})
			await TaskBucketFactory.create(1, {
				task_id: task.id,
				bucket_id: bucket.id,
				project_view_id: views[3].id,
			})
			await TimeEntryFactory.create(1, {
				task_id: task.id,
				comment: 'First draft',
				end_time: null,
			}, false)
			await page.goto(`/projects/1/${views[3].id}`)

			const card = page.locator('.kanban .task')
			await card.getByRole('checkbox').click()
			await expect(card.getByRole('checkbox')).toBeChecked()
			await card.getByRole('button', {name: 'Stop timer for Write report'}).click()
			await expect(card.locator('[data-cy="taskTimer"]')).toHaveCount(0)
			await expect(page.locator('[data-cy="timerBadge"]')).not.toBeVisible()
			await page.reload()
			await expect(card).toBeVisible()
			await expect(page.locator('[data-cy="timerBadge"]')).not.toBeVisible()
		})

		test('starts a finished entry again', async ({authenticatedPage: page, apiContext, userToken}) => {
			await ProjectFactory.create(1, {title: 'P'}, false)
			await TaskFactory.create(1, {
				title: 'Timed task',
				project_id: 1,
			}, false)
			await TimeEntryFactory.create(1, {
				task_id: 1,
				comment: 'first half',
			}, false)

			await page.goto('/time-tracking')
			await page.locator('[data-cy="restartTimeEntry"]').click()
			await expect(page.locator('[data-cy="timerBadge"]')).toBeVisible()
			await expect(page.locator('[data-cy="timeEntry"]')).toHaveCount(2)
			// Only the finished one can be started again.
			await expect(page.locator('[data-cy="restartTimeEntry"]')).toHaveCount(1)
			expect((await storedEntries(apiContext, userToken)).find((entry: {end_time: string | null}) => !entry.end_time))
				.toMatchObject({
					comment: 'first half',
					task_id: 1,
				})
		})
	})

	test.describe('without the feature licensed', () => {
		test.beforeEach(async () => {
			await LicenseFactory.disable()
		})

		test('hides the sidebar entry and blocks the route', async ({authenticatedPage: page}) => {
			await page.goto('/')
			await expect(page.locator('.menu-container').getByRole('link', {name: 'Time tracking'})).toHaveCount(0)

			await page.goto('/time-tracking')
			await expect(page.locator('[data-cy="addTimeEntry"]')).not.toBeVisible()
		})

		test('offers no timer on a board card', async ({authenticatedPage: page}) => {
			const [{views}] = await createProjects(1)
			const [bucket] = await BucketFactory.create(1, {project_view_id: views[3].id})
			const [task] = await TaskFactory.create(1, {project_id: 1})
			await TaskBucketFactory.create(1, {
				task_id: task.id,
				bucket_id: bucket.id,
				project_view_id: views[3].id,
			})
			await page.goto(`/projects/1/${views[3].id}`)
			await expect(page.locator('.kanban .task').getByRole('checkbox')).toBeVisible()
			await expect(page.locator('[data-cy="taskTimer"]')).toHaveCount(0)
		})
	})
})
