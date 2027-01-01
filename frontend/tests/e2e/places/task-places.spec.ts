import type {Page} from '@playwright/test'

import {BucketFactory} from '../../factories/bucket'
import {LinkShareFactory} from '../../factories/link_sharing'
import {PlaceFactory} from '../../factories/place'
import {ProjectFactory} from '../../factories/project'
import {TaskFactory} from '../../factories/task'
import {TaskBucketFactory} from '../../factories/task_buckets'
import {TaskPlaceFactory} from '../../factories/task_place'
import {UserFactory} from '../../factories/user'
import {UserProjectFactory} from '../../factories/users_project'
import {expect, test} from '../../support/fixtures'
import {apiV2, recordRequests, SUPERMARKET} from '../../support/places'
import {createProjects} from '../project/prepareProjects'

const field = (page: Page) => page.locator('.task-view .property-places')
const chips = (page: Page) => field(page).locator('.place-chip')
const picker = (page: Page) => field(page).getByRole('combobox')

// Right after minutes it is no position but a timestamp, such as 10:20:48.131Z.
const POSITION = /(?<!\d:)(?:48\.13|11\.57)|Marienplatz/
// What only the owner may know about SUPERMARKET.
const SECRETS = new RegExp(`latitude|longitude|radius|spots|${POSITION.source}`)

test.describe('Places of a task', () => {
	test.beforeEach(async () => {
		await createProjects()
		await TaskFactory.create(1, {title: 'Buy milk'})
		await PlaceFactory.create(2, {
			title: (i: number) => ['Supermarket', 'Bakery'][i - 1],
			spots: [SUPERMARKET],
		})
	})

	test('attaches and removes a place', async ({authenticatedPage: page, apiContext, userToken}) => {
		const api = apiV2(apiContext, userToken)
		const sent = await recordRequests(page)
		await page.goto('/tasks/1')
		await expect(page.locator('.task-view h1.title.input')).toContainText('Buy milk')
		await page.keyboard.press('w')
		await expect(picker(page)).toBeFocused()
		await expect(field(page).getByRole('option')).toHaveText([/Bakery/, /Supermarket/])
		const attached = page.waitForResponse(response =>
			response.url().endsWith('/api/v2/tasks/1/places') && response.request().method() === 'POST')
		await field(page).getByRole('option', {name: 'Supermarket'}).click()
		expect((await attached).ok()).toBe(true)
		await expect(chips(page).filter({hasText: 'Supermarket'})).toBeVisible()
		expect(sent.filter(request => POSITION.test(request))).toEqual([])

		await page.reload()
		await expect(chips(page)).toHaveText('Supermarket')
		expect((await (await api.get('tasks/1')).json()).places).toEqual([{
			id: 1,
			title: 'Supermarket',
		}])

		const detached = page.waitForResponse(response => response.request().method() === 'DELETE')
		await field(page).getByRole('button', {name: 'Remove place Supermarket'}).click()
		expect((await detached).ok()).toBe(true)
		await expect(chips(page)).toHaveCount(0)
		await page.reload()
		await expect(page.locator('.task-view h1.title.input')).toContainText('Buy milk')
		await expect(chips(page)).toHaveCount(0)
		expect((await (await api.get('tasks/1')).json()).places).toBeUndefined()
		// Only the link is gone.
		expect((await api.get('places/1')).ok()).toBe(true)
	})

	test('closes the open list when a place is removed', async ({authenticatedPage: page}) => {
		// Not on the task, so there is always something to pick.
		await PlaceFactory.create(1, {
			id: 3,
			title: 'Pharmacy',
		}, false)
		await TaskPlaceFactory.create(2, {place_id: '{increment}'})
		await page.goto('/projects/1/1')
		await page.locator('.tasks .task').getByText('Buy milk').click()
		for (const title of ['Bakery', 'Supermarket']) {
			await picker(page).click()
			await expect(picker(page)).toHaveAttribute('aria-expanded', 'true')
			await field(page).getByRole('button', {name: `Remove place ${title}`}).click()
			await expect(chips(page).filter({hasText: title})).toHaveCount(0)
			await expect(picker(page)).toHaveAttribute('aria-expanded', 'false')
			await expect(field(page).getByRole('listbox')).toHaveCount(0)
		}
	})

	test('creates a place from the task', async ({authenticatedPage: page, apiContext, userToken}) => {
		await page.goto('/tasks/1')
		await expect(page.locator('.task-view h1.title.input')).toContainText('Buy milk')
		await page.keyboard.press('w')
		await picker(page).pressSequentially('Pharmacy')
		await field(page).getByRole('option', {name: /Pharmacy.*Create place/s}).click()

		const dialog = page.getByRole('dialog', {
			name: 'New place',
			exact: true,
		})
		await expect(dialog.getByLabel('Title')).toHaveValue('Pharmacy')
		await dialog.getByLabel('Position', {exact: true}).fill('48.2, 11.6')
		const attached = page.waitForResponse(response =>
			response.url().endsWith('/api/v2/tasks/1/places') && response.request().method() === 'POST')
		await dialog.getByRole('button', {
			name: 'Create',
			exact: true,
		}).click()
		await expect(dialog).toBeHidden()
		await expect(chips(page).filter({hasText: 'Pharmacy'})).toBeVisible()
		expect((await attached).ok()).toBe(true)

		await page.reload()
		await expect(chips(page)).toHaveText('Pharmacy')
		const stored = await (await apiV2(apiContext, userToken).get('places?q=Pharmacy')).json()
		expect(stored.items[0].spots[0].latitude).toBe(48.2)
	})

	test('leaves the task alone while keys are pressed in the place form', async ({authenticatedPage: page, apiContext, userToken}) => {
		await page.goto('/tasks/1')
		await expect(page.locator('.task-view h1.title.input')).toContainText('Buy milk')
		await page.keyboard.press('w')
		await picker(page).pressSequentially('Pharmacy')
		await field(page).getByRole('option', {name: /Create place/}).click()
		const dialog = page.getByRole('dialog', {
			name: 'New place',
			exact: true,
		})
		await dialog.getByRole('button', {name: 'Add spot'}).focus()
		for (const key of ['t', 's', 'Shift+T', 'Delete']) {
			await page.keyboard.press(key)
		}
		await expect(page.locator('dialog[open]')).toHaveCount(1)
		await dialog.getByRole('button', {name: 'Cancel'}).click()
		await expect(dialog).toBeHidden()
		await expect(page).toHaveURL('/tasks/1')
		await expect(page.locator('.task-view').getByRole('button', {name: 'Mark task done!'})).toBeVisible()
		expect(await (await apiV2(apiContext, userToken).get('tasks/1')).json()).toMatchObject({
			done: false,
			is_favorite: false,
		})

		// The same keys still work without the form.
		await picker(page).blur()
		await page.keyboard.press('t')
		await expect(page.locator('.task-view').getByRole('button', {name: 'Mark as undone'})).toBeVisible()
	})

	test('tells places with the same title apart', async ({authenticatedPage: page, apiContext, userToken}) => {
		await PlaceFactory.create(1, {
			id: 3,
			title: 'Bakery',
			spots: [{
				...SUPERMARKET,
				address: 'Station road',
			}],
		}, false)
		await page.goto('/tasks/1')
		await expect(page.locator('.task-view h1.title.input')).toContainText('Buy milk')
		await page.keyboard.press('w')
		await expect(field(page).getByRole('option')).toHaveText([
			/Bakery\s*Marienplatz 1/,
			/Bakery\s*Station road/,
			/^\s*Supermarket\s*$/,
		])
		const attached = page.waitForResponse(response =>
			response.url().endsWith('/api/v2/tasks/1/places') && response.request().method() === 'POST')
		await field(page).getByRole('option', {name: /Station road/}).click()
		expect((await attached).ok()).toBe(true)
		expect((await (await apiV2(apiContext, userToken).get('tasks/1')).json()).places).toEqual([{
			id: 3,
			title: 'Bakery',
		}])
	})

	test('shows the places in the list and on the board', async ({authenticatedPage: page}) => {
		await TaskPlaceFactory.create(2, {place_id: '{increment}'})
		await BucketFactory.create(1, {project_view_id: 4})
		await TaskBucketFactory.create(1, {
			task_id: 1,
			bucket_id: 1,
			project_view_id: 4,
		})
		await page.goto('/projects/1/1')
		await expect(page.locator('.tasks .task .place-chip')).toHaveText(['Bakery', 'Supermarket'])
		await page.goto('/projects/1/4')
		const card = page.locator('.kanban .task')
		await expect(card.locator('.place-chip')).toHaveText(['Bakery', 'Supermarket'])

		// Changing them in the task has to show on the card behind it.
		await card.getByText('Buy milk').click()
		await field(page).getByRole('button', {name: 'Remove place Bakery'}).click()
		await expect(chips(page)).toHaveText('Supermarket')
		await page.goBack()
		await expect(card.locator('.place-chip')).toHaveText('Supermarket')
	})
})

test.describe('Places on a shared task', () => {
	async function shareProject(permission: number) {
		// The logged in user has the id 1.
		await UserFactory.create(1, {
			id: 2,
			username: 'place-owner',
		}, false)
		await createProjects()
		await ProjectFactory.create(1, {
			title: 'Shared project',
			owner_id: 2,
		})
		await UserProjectFactory.create(1, {permission})
		await TaskFactory.create(1, {
			title: 'Buy milk',
			created_by_id: 2,
		})
		await PlaceFactory.create(1, {
			title: 'Supermarket',
			owner_id: 2,
			spots: [SUPERMARKET],
		})
		await TaskPlaceFactory.create()
	}

	test('shows a reader the title and nothing else', async ({authenticatedPage: page, apiContext, userToken}) => {
		await shareProject(0)
		const received: Promise<string>[] = []
		page.on('response', response => {
			if (response.url().includes('/api/v2/')) received.push(response.text().catch(() => ''))
		})
		await page.goto('/projects/1/1')
		await expect(page.locator('.tasks .place-chip')).toHaveText('Supermarket')
		await page.goto('/tasks/1')
		await expect(chips(page)).toHaveText('Supermarket')
		await expect(picker(page)).toHaveCount(0)
		await expect(field(page).getByRole('button')).toHaveCount(0)
		await page.goto('/places')
		await expect(page.getByText('You have not saved any places yet.')).toBeVisible()
		const bodies = (await Promise.all(received)).join('\n')
		expect(bodies).toContain('Supermarket')
		expect(bodies).not.toMatch(SECRETS)

		const api = apiV2(apiContext, userToken)
		for (const path of ['tasks/1', 'projects/1/tasks', 'tasks/1/places']) {
			const response = await api.get(path)
			expect(response.ok(), path).toBe(true)
			const body = await response.text()
			expect(body, path).toContain('Supermarket')
			expect(body, path).not.toMatch(SECRETS)
		}
		const refused = await api.get('places/1')
		expect(refused.ok()).toBe(false)
		expect(await refused.text()).not.toMatch(SECRETS)
	})

	test('lets someone who can write remove a place of someone else', async ({authenticatedPage: page, apiContext, userToken}) => {
		await shareProject(1)
		await page.goto('/tasks/1')
		await expect(chips(page)).toHaveText('Supermarket')
		const detached = page.waitForResponse(response => response.request().method() === 'DELETE')
		await field(page).getByRole('button', {name: 'Remove place Supermarket'}).click()
		expect((await detached).ok()).toBe(true)
		await page.reload()
		await expect(page.locator('.task-view h1.title.input')).toContainText('Buy milk')
		await expect(chips(page)).toHaveCount(0)
		// Not theirs, so it can't be put back either.
		expect((await apiV2(apiContext, userToken).post('tasks/1/places', {place_id: 1})).ok()).toBe(false)
	})

	for (const permission of [0, 1]) {
		test(`shows nothing to a link share with permission ${permission}`, async ({page}) => {
			await UserFactory.create()
			await createProjects()
			await TaskFactory.create(1, {title: 'Buy milk'})
			await PlaceFactory.create(1, {
				title: 'Supermarket',
				spots: [SUPERMARKET],
			})
			await TaskPlaceFactory.create()
			const [share] = await LinkShareFactory.create(1, {
				project_id: 1,
				permission,
			})
			const sent = await recordRequests(page)
			const received: Promise<string>[] = []
			page.on('response', response => {
				if (response.url().includes('/api/v2/')) received.push(response.text().catch(() => ''))
			})

			await page.goto(`/share/${share.hash}/auth`)
			await expect(page.locator('.tasks')).toContainText('Buy milk')
			await expect(page.locator('.place-chip')).toHaveCount(0)
			await page.locator('.tasks').getByText('Buy milk').click()
			await expect(page.locator('.task-view h1.title.input')).toContainText('Buy milk')
			await expect(field(page)).toHaveCount(0)

			for (const path of ['/places', '/places/new', '/nearby']) {
				await page.goto(`${path}#share-auth-token=${share.hash}`)
				await expect(page.getByRole('heading', {name: 'Not found'})).toBeVisible()
			}
			await expect(page.getByText('Supermarket')).toHaveCount(0)

			const bodies = (await Promise.all(received)).join('\n')
			expect(bodies).toContain('Buy milk')
			expect(bodies).not.toContain('Supermarket')
			expect(bodies).not.toMatch(SECRETS)
			expect(sent.filter(request => request.split('\n')[1].includes('/places'))
				.filter(request => request.split('\n')[1].includes('/api/'))).toEqual([])
		})
	}
})
