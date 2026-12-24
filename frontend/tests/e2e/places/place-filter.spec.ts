import type {Page} from '@playwright/test'

import {PlaceFactory} from '../../factories/place'
import {TaskFactory} from '../../factories/task'
import {TaskPlaceFactory} from '../../factories/task_place'
import {expect, test} from '../../support/fixtures'
import {
	allowPosition,
	expectPositionNotSent,
	FAR_AWAY,
	NEAR_SUPERMARKET,
	recordRequests,
	SUPERMARKET,
} from '../../support/places'
import {createProjects} from '../project/prepareProjects'

const popup = (page: Page) => page.locator('.filter-popup')
const tasks = (page: Page) => page.locator('.tasks')

async function openFilters(page: Page) {
	await page.locator('.filter-container button').filter({hasText: 'Filters'}).click()
	await expect(popup(page)).toBeVisible()
}

const showMode = (page: Page, name: 'Simple' | 'Advanced') => page.getByRole('tab', {
	name,
	exact: true,
}).click()

async function typeFilter(page: Page, filter: string) {
	const editor = page.locator('.filter-input .ProseMirror')
	await editor.click()
	await editor.press('ControlOrMeta+a')
	await editor.press('Backspace')
	await editor.pressSequentially(filter)
	return editor
}

// Two places are called "Bakery", and the third title would end the value of a filter.
const TITLES = ['Supermarket', 'Bakery', 'Bakery', 'Lidl (Nord), hall & yard']

test.beforeEach(async () => {
	await createProjects()
	await TaskFactory.create(5, {title: (i: number) => [
		'Buy milk',
		'Buy bread',
		'Buy rolls',
		'Buy screws',
		'Call Anna',
	][i - 1]})
	await PlaceFactory.create(4, {title: (i: number) => TITLES[i - 1]})
	await PlaceFactory.create(1, {
		id: 5,
		title: 'Post office',
		spots: [SUPERMARKET],
	}, false)
	await TaskPlaceFactory.create(4, {
		task_id: '{increment}',
		place_id: '{increment}',
	})
	await TaskPlaceFactory.create(1, {
		id: 5,
		task_id: 1,
		place_id: 5,
	}, false)
})

test.describe('Filter by place', () => {
	test('picks a place in Simple and keeps it in Advanced and after a reload', async ({authenticatedPage: page}) => {
		await page.goto('/projects/1/1')
		await openFilters(page)
		const places = popup(page).getByRole('combobox', {
			name: 'Places',
			exact: true,
		})
		await places.click()
		// Every place is offered before anything is typed.
		await expect(popup(page).getByRole('listbox', {name: 'Places'}).getByRole('option')).toHaveCount(5)
		await places.pressSequentially('super')
		await popup(page).getByRole('option', {name: 'Supermarket'}).click()
		await expect(tasks(page)).not.toContainText('Buy bread')
		await expect(tasks(page)).toContainText('Buy milk')

		await showMode(page, 'Advanced')
		await expect(popup(page).locator('.ProseMirror')).toContainText('places in Supermarket')
		await page.reload()
		await expect(tasks(page)).toContainText('Buy milk')
		await expect(tasks(page)).not.toContainText('Buy bread')
		await openFilters(page)
		await expect(popup(page).locator('.ProseMirror')).toContainText('places in Supermarket')
	})

	test('completes and applies a place in Advanced', async ({authenticatedPage: page}) => {
		const requests: string[] = []
		page.on('request', request => {
			const filter = new URL(request.url()).searchParams.get('filter')
			if (filter) requests.push(filter)
		})
		await page.goto('/projects/1/1')
		await openFilters(page)
		await showMode(page, 'Advanced')
		const editor = await typeFilter(page, 'places = post')
		await page.locator('#filter-autocomplete-popup').getByRole('button', {name: 'Post office'}).click()
		await expect(editor).toContainText('places = Post office')
		await popup(page).getByRole('button', {name: 'Show results'}).click()
		await expect(tasks(page)).toContainText('Buy milk')
		await expect(tasks(page)).not.toContainText('Buy bread')
		// Names never reach the server.
		expect(requests.at(-1)).toBe('places = 5')
	})

	test('finds the tasks without a place', async ({authenticatedPage: page}) => {
		await page.goto('/projects/1/1')
		await openFilters(page)
		await showMode(page, 'Advanced')
		await typeFilter(page, 'places = null')
		await popup(page).getByRole('button', {name: 'Show results'}).click()
		await expect(tasks(page)).not.toContainText('Buy milk')
		await expect(tasks(page)).toContainText('Call Anna')
	})

	for (const [title, id, task] of [
		['Post office', 5, 'Buy milk'],
		['Bakery #3', 3, 'Buy rolls'],
		['Lidl (Nord), hall & yard', 4, 'Buy screws'],
	] as const) {
		test(`saves a filter with ${title} and opens it again`, async ({authenticatedPage: page, apiContext, userToken}) => {
			await page.goto('/filters/new')
			await page.locator('input#Title').fill('At the place')
			await showMode(page, 'Advanced')
			await typeFilter(page, 'places = ')
			await page.locator('#filter-autocomplete-popup').getByRole('button', {name: title}).click()
			// On by default for a new filter, which would add every task without a place.
			await page.locator('.fancy-checkbox').filter({hasText: 'Include Tasks which'}).click()
			const created = page.waitForResponse(response =>
				response.url().endsWith('/api/v2/filters') && response.request().method() === 'POST')
			await page.locator('button.is-primary.is-fullwidth').click()
			const response = await created
			expect(response.ok()).toBe(true)
			const {id: filterId} = await response.json()
			await expect(tasks(page)).toContainText(task)
			await expect(tasks(page)).not.toContainText('Call Anna')
			await expect(tasks(page)).not.toContainText('Buy bread')

			const load = async () => (await (await apiContext.get(
				`filters/${filterId}`,
				{headers: {Authorization: `Bearer ${userToken}`}},
			)).json()).filters.filter
			expect(await load()).toBe(`places = ${id}`)

			// Reading it into the editor and writing it back must not change it.
			await page.goto(`/projects/${-filterId - 1}/settings/edit`)
			await showMode(page, 'Advanced')
			await expect(page.locator('.filter-input .ProseMirror')).toContainText(title === 'Post office'
				? 'places = Post office'
				: `places = ${id}`)
			await page.locator('input#Title').fill('Renamed')
			const saved = page.waitForResponse(update =>
				update.url().endsWith(`/api/v2/filters/${filterId}`) && update.request().method() === 'PUT')
			await page.locator('footer.card-footer .button').filter({hasText: /^Save$/}).click()
			expect((await saved).ok()).toBe(true)
			expect(await load()).toBe(`places = ${id}`)
		})
	}

	test('fills in the places near the device', async ({authenticatedPage: page}) => {
		const sent = await recordRequests(page)
		await allowPosition(page, FAR_AWAY)
		await page.goto('/projects/1/1')
		await openFilters(page)
		const nearMe = popup(page).getByRole('button', {name: 'Near me'})
		await nearMe.click()
		await expect(popup(page)).toContainText('None of your places is near you right now.')
		await expect(page).not.toHaveURL(/filter=.*places/)

		await page.context().setGeolocation(NEAR_SUPERMARKET)
		// The form accepts a position that is 10 s old.
		await expect(async () => {
			await nearMe.click()
			await expect(popup(page).getByRole('group', {
				name: 'Places',
				exact: true,
			})).toContainText('Post office', {timeout: 1000})
		}).toPass({timeout: 20_000})
		await expect(tasks(page)).toContainText('Buy milk')
		await expect(tasks(page)).not.toContainText('Buy bread')
		await expect.poll(() => new URL(page.url()).searchParams.get('filter')).toContain('places in')
		expectPositionNotSent(sent, NEAR_SUPERMARKET, FAR_AWAY)
	})

	test('says why it does not know the position', async ({authenticatedPage: page}) => {
		await page.goto('/projects/1/1')
		await openFilters(page)
		await popup(page).getByRole('button', {name: 'Near me'}).click()
		await expect(popup(page).getByRole('alert')).toContainText('Vikunja may not use your position.')
	})
})
