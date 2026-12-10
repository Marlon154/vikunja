import {test, expect} from '../../support/fixtures'
import type {Page} from '@playwright/test'

import {BucketFactory} from '../../factories/bucket'
import {LabelFactory} from '../../factories/labels'
import {ProjectFactory} from '../../factories/project'
import {UserFactory} from '../../factories/user'
import {login} from '../../support/authenticateUser'
import {createDefaultViews} from '../project/prepareProjects'

async function createProjects(ownerId?: number) {
	const owner = ownerId === undefined ? {} : {owner_id: ownerId}
	const [website] = await ProjectFactory.create(1, {id: 1, title: 'Website relaunch', ...owner})
	await createDefaultViews(website.id)
	const [client] = await ProjectFactory.create(1, {id: 2, title: 'Client Alpha', ...owner}, false)
	await createDefaultViews(client.id, 5)
	return {website, client}
}

// Every quick add field on the page has its own list; only one is open at a time.
function suggestions(page: Page) {
	return page.locator('.quick-add-suggestions.is-open')
}

function options(page: Page) {
	return suggestions(page).getByRole('option')
}

test.describe('Quick add suggestions', () => {
	test('Suggests projects, quotes the picked one and creates the task there', async ({authenticatedPage: page}) => {
		await createProjects()
		await page.goto('/projects/1/1')

		const input = page.locator('.task-add textarea')
		await input.pressSequentially('Send invoice +cli')
		await expect(suggestions(page)).toBeVisible()
		await expect(options(page).first()).toContainText('Client Alpha')

		await input.press('Enter')
		await expect(input).toHaveValue('Send invoice +"Client Alpha" ')
		await expect(suggestions(page)).toBeHidden()
		await expect(page.locator('.quick-add-preview')).toContainText('Client Alpha')

		await input.press('Enter')
		await expect(input).toHaveValue('')
		await page.goto('/projects/2/5')
		await expect(page.locator('.tasks .task').filter({hasText: 'Send invoice'})).toBeVisible({timeout: 10000})
	})

	test('Offers the closest project for a typo', async ({authenticatedPage: page}) => {
		await createProjects()
		await page.goto('/projects/1/1')

		const input = page.locator('.task-add textarea')
		await input.pressSequentially('Pay +Clinet')
		await expect(options(page).first()).toContainText('No project matches “Clinet”')
		await expect(options(page).nth(1)).toContainText('Client Alpha')

		await input.press('Enter')
		await expect(input).toHaveValue('Pay +"Client Alpha" ')
	})

	test('Suggests labels and closes on Escape without leaving the field', async ({authenticatedPage: page}) => {
		await createProjects()
		await LabelFactory.create(1, {title: 'Urgent', hex_color: 'e8445a'})
		await page.goto('/projects/1/1')

		const input = page.locator('.task-add textarea')
		await input.pressSequentially('Call back *urg')
		await expect(options(page).first()).toContainText('Urgent')

		await input.press('Escape')
		await expect(suggestions(page)).toBeHidden()
		await expect(input).toBeFocused()
		await expect(input).toHaveValue('Call back *urg')
	})

	test('Leaves Enter to create the task once a token is typed out', async ({authenticatedPage: page}) => {
		await createProjects()
		await LabelFactory.create(1, {title: 'Urgent', hex_color: 'e8445a'})
		await page.goto('/projects/1/1')

		const input = page.locator('.task-add textarea')
		await input.pressSequentially('Call back *urgent')
		await expect(options(page).first()).toContainText('Urgent')

		await input.press('Enter')
		await expect(input).toHaveValue('')
		const task = page.locator('.tasks .task').filter({hasText: 'Call back'})
		await expect(task).toBeVisible({timeout: 10000})
		await expect(task).toContainText('Urgent')
	})

	test('Leaves Enter to create the task after a prefix with nothing chosen', async ({authenticatedPage: page}) => {
		await createProjects()
		await page.goto('/projects/1/1')

		const input = page.locator('.task-add textarea')
		await input.pressSequentially('Count 2 +')
		await expect(suggestions(page)).toBeVisible()
		await expect(suggestions(page)).toContainText('creates the task as typed')

		// The list opened by itself, so Enter still means "create".
		await input.press('Enter')
		await expect(input).toHaveValue('')
		await expect(page.locator('.tasks .task').filter({hasText: 'Count 2 +'})).toBeVisible({timeout: 10000})

		// Moving to a row is choosing it.
		await input.pressSequentially('Send invoice +')
		await expect(options(page).nth(1)).toContainText('Client Alpha')
		await input.press('ArrowDown')
		await input.press('Enter')
		await expect(input).toHaveValue('Send invoice +"Client Alpha" ')
	})

	test('Tells projects of one title apart by their parent', async ({authenticatedPage: page}) => {
		await createProjects()
		await ProjectFactory.create(1, {id: 3, title: 'Personal'}, false)
		await ProjectFactory.create(1, {id: 4, title: 'Notes', parent_project_id: 2}, false)
		await ProjectFactory.create(1, {id: 5, title: 'Notes', parent_project_id: 3}, false)
		await page.goto('/projects/1/1')

		const input = page.locator('.task-add textarea')
		await input.pressSequentially('Call the bank +Not')
		await expect(options(page)).toHaveCount(2)
		await expect(options(page).nth(1)).toContainText('Personal')

		await input.press('ArrowDown')
		await input.press('Enter')
		await expect(input).toHaveValue('Call the bank +Personal/Notes ')

		const created = page.waitForResponse(response =>
			['POST', 'PUT'].includes(response.request().method()) && /\/projects\/\d+\/tasks/.test(response.url()))
		await input.press('Enter')
		expect(new URL((await created).url()).pathname).toMatch(/\/projects\/5\/tasks/)
	})

	test('Keeps up with text that is still being composed', async ({authenticatedPage: page}) => {
		await createProjects()
		await page.goto('/projects/1/1')

		const input = page.locator('.task-add textarea')
		await input.pressSequentially('Send invoice ')
		// An input method holds a word back until it is confirmed; Android keyboards do it for every word.
		const ime = await page.context().newCDPSession(page)
		await ime.send('Input.imeSetComposition', {text: '+cli', selectionStart: 4, selectionEnd: 4})

		await expect(options(page).first()).toContainText('Client Alpha')

		await options(page).first().click()
		await expect(input).toHaveValue('Send invoice +"Client Alpha" ')
	})

	test('Completes dates with Tab and leaves Enter to create the task', async ({authenticatedPage: page}) => {
		await createProjects()
		await page.goto('/projects/1/1')

		const input = page.locator('.task-add textarea')
		await input.pressSequentially('Plan review tomo')
		await expect(suggestions(page)).toContainText('Due date')
		await expect(options(page).first()).toContainText('tomorrow')

		await input.press('Tab')
		await expect(input).toHaveValue('Plan review tomorrow ')
		await expect(input).toBeFocused()
		await expect(page.locator('.quick-add-preview')).toContainText('Due')

		await input.press('Enter')
		await expect(input).toHaveValue('')
		await expect(page.locator('.tasks .task').filter({hasText: 'Plan review'})).toBeVisible({timeout: 10000})
	})

	test('Suggests assignees in quick actions and keeps the bar open on Escape', async ({authenticatedPage: page, currentUser}) => {
		await createProjects()
		await page.goto('/projects/1/1')

		await page.getByRole('button', {name: 'Open the search/quick action bar'}).click()
		const input = page.locator('.quick-actions .action-input input')
		await expect(input).toBeFocused()
		await input.pressSequentially('New task')
		await page.locator('.quick-actions .result-item-button').filter({hasText: 'New task'}).click()

		await input.pressSequentially(`Call supplier @${currentUser.username.slice(0, 6)}`)
		await expect(suggestions(page)).toContainText('Assign to')
		await expect(options(page).first()).toContainText(currentUser.username)
		await input.press('Enter')
		await expect(input).toHaveValue(`Call supplier @${currentUser.username} `)

		await input.pressSequentially('+')
		await expect(options(page)).toHaveCount(2)
		await input.press('Escape')
		await expect(suggestions(page)).toBeHidden()
		await expect(input).toBeVisible()
		await expect(input).toBeFocused()
	})

	test('Suggests labels in a Kanban bucket', async ({authenticatedPage: page}) => {
		await createProjects()
		const [bucket] = await BucketFactory.create(1, {project_view_id: 4})
		await LabelFactory.create(1, {title: 'Urgent', hex_color: 'e8445a'})
		await page.goto('/projects/1/4')

		const column = page.locator('.kanban .bucket').filter({hasText: bucket.title})
		await column.locator('.bucket-footer .button').filter({hasText: 'Add a task'}).click()
		const input = column.locator('.bucket-footer .field .control input.input')
		await input.pressSequentially('Card *urg')
		await expect(options(page).first()).toContainText('Urgent')

		await options(page).first().click()
		await expect(input).toHaveValue('Card *Urgent ')
		await expect(input).toBeFocused()

		await input.press('Enter')
		const card = column.locator('.tasks .task').filter({hasText: 'Card'})
		await expect(card).toBeVisible({timeout: 10000})
		await expect(card).toContainText('Urgent')
	})

	test('Uses the custom prefix characters', async ({page, apiContext}) => {
		const [user] = await UserFactory.create(1, {
			frontend_settings: JSON.stringify({
				quick_add_magic_mode: 'custom',
				quick_add_magic_prefixes: {label: '#', project: '/', priority: '!', assignee: '@'},
			}),
		})
		await createProjects(user.id)
		await login(page, apiContext, user)
		await page.goto('/projects/1/1')

		const input = page.locator('.task-add textarea')
		await input.pressSequentially('Send invoice /cli')
		await expect(options(page).first()).toContainText('Client Alpha')
		await input.press('Enter')
		await expect(input).toHaveValue('Send invoice /"Client Alpha" ')

		await input.pressSequentially('+cli')
		await expect(suggestions(page)).toBeHidden()
	})
})
