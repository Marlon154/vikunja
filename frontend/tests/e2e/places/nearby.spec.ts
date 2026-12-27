import type {Locator, Page} from '@playwright/test'

import {PlaceFactory} from '../../factories/place'
import {TaskFactory} from '../../factories/task'
import {TaskPlaceFactory} from '../../factories/task_place'
import {expect, test} from '../../support/fixtures'
import {
	allowPosition,
	apiV2,
	countPositionCalls,
	expectPositionNotSent,
	FAR_AWAY,
	moveTo,
	NEAR_SUPERMARKET,
	recordRequests,
	SUPERMARKET,
} from '../../support/places'
import {createProjects} from '../project/prepareProjects'

const banner = (page: Page) => page.locator('.nearby-banner')
const nearbyPlace = (page: Page, title: string) => page.locator('[data-cy="nearbyPlace"]').filter({hasText: title})
const turnOn = (page: Page) => page.getByRole('button', {name: 'Use my position'}).click()

const tasksAtPlaces = (sent: string[]) => sent.filter(request => request.split('\n')[2].includes('places in'))

/** The WCAG contrast ratio of the text of an element to the background behind it. */
function contrastOf(element: Locator): Promise<number> {
	return element.evaluate(node => {
		const channels = (colour: string) => colour.match(/[\d.]+/g)!.map(Number)
		const luminance = (colour: string) => {
			const [red, green, blue] = channels(colour)
				.map(value => value / 255)
				.map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
			return .2126 * red + .7152 * green + .0722 * blue
		}
		let behind: Element | null = node
		while (behind && channels(getComputedStyle(behind).backgroundColor)[3] === 0) behind = behind.parentElement
		const [darker, lighter] = [
			luminance(getComputedStyle(node).color),
			luminance(getComputedStyle(behind ?? document.documentElement).backgroundColor),
		].sort((a, b) => a - b)
		return (lighter + .05) / (darker + .05)
	})
}

test.beforeEach(async () => {
	await createProjects()
	await TaskFactory.create(4, {
		title: (i: number) => ['Buy milk', 'Buy eggs', 'Buy bread', 'Call Anna'][i - 1],
		done: (i: number) => i === 2,
	})
	await PlaceFactory.create(1, {
		title: 'Supermarket',
		spots: [SUPERMARKET],
	})
	await PlaceFactory.create(1, {
		id: 2,
		title: 'Bakery',
		spots: [{
			latitude: 48.3,
			longitude: 11.7,
		}],
	}, false)
	await PlaceFactory.create(1, {
		id: 3,
		title: 'Without a position',
	}, false)
	await TaskPlaceFactory.create(3, {
		task_id: '{increment}',
		place_id: (i: number) => i === 3 ? 2 : 1,
	})
})

test.describe('Nearby', () => {
	test('does not ask for the position before it is turned on', async ({authenticatedPage: page}) => {
		const sent = await recordRequests(page)
		const positionCalls = await countPositionCalls(page)
		await allowPosition(page, NEAR_SUPERMARKET)
		for (const [path, text] of [
			['/projects/1/1', 'Buy milk'],
			['/tasks/1', 'Supermarket'],
			['/places', 'Bakery'],
			['/nearby', 'Your position stays in this browser.'],
		]) {
			await page.goto(path)
			await expect(page.locator('main')).toContainText(text)
			expect(await positionCalls(), path).toBe(0)
		}
		await expect(page.locator('.menu-container').getByRole('link', {name: 'Nearby'})).toHaveCount(0)
		await expect(banner(page)).toHaveCount(0)
		expect(tasksAtPlaces(sent)).toEqual([])
	})

	test('shows the open tasks at a place while the device is there', async ({authenticatedPage: page, apiContext, userToken}) => {
		const sent = await recordRequests(page)
		await allowPosition(page, FAR_AWAY)
		await page.goto('/places')
		await page.getByRole('link', {name: 'See your open tasks at the places you are near right now.'}).click()
		await turnOn(page)
		await expect(page.getByText('You are not near any of your places.')).toBeVisible()
		await expect(page.locator('[data-cy="closestPlace"]')).toHaveText([/Supermarket/, /Bakery/])
		expect(tasksAtPlaces(sent)).toEqual([])

		await page.context().setGeolocation(NEAR_SUPERMARKET)
		const supermarket = nearbyPlace(page, 'Supermarket')
		await expect(supermarket).toContainText('Buy milk')
		await expect(supermarket).toContainText('90 m away')
		await expect(supermarket).not.toContainText('Buy eggs')
		await expect(page.locator('[data-cy="nearbyPlace"]')).toHaveCount(1)
		await expect(page.locator('main')).not.toContainText('Call Anna')

		// It stays on after a reload.
		await page.reload()
		await expect(supermarket).toContainText('Buy milk')
		await supermarket.locator('.task').filter({hasText: 'Buy milk'}).locator('.fancy-checkbox').click()
		await expect(page.locator('.global-notification')).toContainText('The task was successfully marked as done')
		expect((await (await apiV2(apiContext, userToken).get('tasks/1')).json()).done).toBe(true)
		await page.reload()
		await expect(supermarket).toContainText('No open tasks here.')

		await page.context().setGeolocation(FAR_AWAY)
		await expect(supermarket).toHaveCount(0)
		expect(tasksAtPlaces(sent).length).toBeGreaterThan(0)
		expectPositionNotSent(sent, NEAR_SUPERMARKET, FAR_AWAY)
	})

	test('hints at open tasks while near a place', async ({authenticatedPage: page}) => {
		const sent = await recordRequests(page)
		await allowPosition(page, FAR_AWAY)
		await page.goto('/nearby')
		await turnOn(page)
		await expect(page.getByText('You are not near any of your places.')).toBeVisible()
		await page.locator('.menu-container').getByRole('link', {name: 'First Project'}).click()
		await expect(page.locator('.tasks')).toContainText('Call Anna')
		await expect(banner(page)).toHaveCount(0)

		await page.context().setGeolocation(NEAR_SUPERMARKET)
		await expect(banner(page)).toContainText('You\'re near Supermarket')
		await expect(banner(page)).toContainText('Buy milk')
		await expect(banner(page)).not.toContainText('Buy eggs')

		await banner(page).getByRole('button', {name: 'Close banner'}).click()
		await expect(banner(page)).toHaveCount(0)
		await page.locator('.menu-container').getByRole('link', {
			name: 'Labels',
			exact: true,
		}).click()
		await expect(page).toHaveURL('/labels')
		await expect(banner(page)).toHaveCount(0)

		// Leaving and coming back counts as another visit.
		await moveTo(page, FAR_AWAY)
		await page.context().setGeolocation(NEAR_SUPERMARKET)
		await expect(banner(page)).toContainText('You\'re near Supermarket')
		await banner(page).getByRole('link', {name: '1 open task'}).click()
		await expect(page).toHaveURL('/nearby')
		await expect(nearbyPlace(page, 'Supermarket')).toContainText('Buy milk')
		await expect(banner(page)).toHaveCount(0)

		await page.locator('.menu-container').getByRole('link', {name: 'First Project'}).click()
		await expect(banner(page)).toBeVisible()
		await page.context().setGeolocation(FAR_AWAY)
		await expect(banner(page)).toHaveCount(0)
		expectPositionNotSent(sent, NEAR_SUPERMARKET, FAR_AWAY)
	})

	test('stops when it is turned off', async ({authenticatedPage: page}) => {
		const positionCalls = await countPositionCalls(page)
		await allowPosition(page, NEAR_SUPERMARKET)
		await page.goto('/nearby')
		await turnOn(page)
		await expect(nearbyPlace(page, 'Supermarket')).toContainText('Buy milk')
		await expect(page.locator('.menu-container').getByRole('link', {name: 'Nearby'})).toBeVisible()
		await page.getByRole('button', {name: 'Stop using my position'}).click()
		await expect(nearbyPlace(page, 'Supermarket')).toHaveCount(0)
		await expect(page.locator('.menu-container').getByRole('link', {name: 'Nearby'})).toHaveCount(0)

		await page.goto('/projects/1/1')
		await expect(page.locator('.tasks')).toContainText('Buy milk')
		await expect(banner(page)).toHaveCount(0)
		expect(await positionCalls()).toBe(0)
	})

	test('explains a refused position and picks up a later permission', async ({authenticatedPage: page}) => {
		await page.context().setGeolocation(NEAR_SUPERMARKET)
		await page.goto('/nearby')
		await turnOn(page)
		await expect(page.getByText('Vikunja may not use your position.')).toBeVisible()
		await allowPosition(page, NEAR_SUPERMARKET)
		await page.getByRole('button', {name: 'Try again'}).click()
		await expect(nearbyPlace(page, 'Supermarket')).toContainText('Buy milk')
		await expect(page.getByText('Vikunja may not use your position.')).toHaveCount(0)
	})

	test('keeps its small print readable', async ({authenticatedPage: page}) => {
		await allowPosition(page, NEAR_SUPERMARKET)
		await page.goto('/nearby')
		await turnOn(page)
		for (const text of [
			nearbyPlace(page, 'Supermarket').getByText('90 m away'),
			page.getByText('Your position stays in this browser.'),
		]) {
			await expect(text).toBeVisible()
			expect(await contrastOf(text)).toBeGreaterThanOrEqual(4.5)
		}
	})

	test('explains places that do not load and tries again', async ({authenticatedPage: page}) => {
		let isBroken = true
		await page.route(url => url.pathname.endsWith('/api/v2/places'), route => isBroken
			? route.fulfill({
				status: 502,
				contentType: 'application/problem+json',
				body: JSON.stringify({
					status: 502,
					title: 'Bad Gateway',
					detail: 'The server is away',
				}),
			})
			: route.fallback())
		await allowPosition(page, NEAR_SUPERMARKET)
		await page.goto('/nearby')
		await turnOn(page)
		await expect(page.locator('main')).toContainText('The server is away')
		isBroken = false
		await page.getByRole('button', {name: 'Try again'}).click()
		await expect(nearbyPlace(page, 'Supermarket')).toContainText('Buy milk')
	})

	test('explains when no place has a position', async ({authenticatedPage: page}) => {
		await PlaceFactory.create(1, {title: 'Somewhere'})
		await allowPosition(page, NEAR_SUPERMARKET)
		await page.goto('/nearby')
		await turnOn(page)
		await expect(page.getByText('None of your places has a position yet.')).toBeVisible()
	})
})
