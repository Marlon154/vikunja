import type {Page} from '@playwright/test'

import {PlaceFactory} from '../../factories/place'
import {TaskFactory} from '../../factories/task'
import {TaskPlaceFactory} from '../../factories/task_place'
import {expect, test} from '../../support/fixtures'
import {
	allowPosition,
	apiV2,
	configurePlaces,
	countPositionCalls,
	expectPositionNotSent,
	NEAR_SUPERMARKET,
	recordRequests,
	serveFakeTiles,
	SUPERMARKET,
	TILE_HOST,
} from '../../support/places'
import {createProjects} from '../project/prepareProjects'

const place = (page: Page, title: string) => page.locator('[data-cy="place"]').filter({hasText: title})
const form = (page: Page, name: string) => page.getByRole('dialog', {
	name,
	exact: true,
})

async function openNewPlace(page: Page) {
	await page.goto('/places')
	await page.getByRole('link', {name: 'New place'}).click()
	const dialog = form(page, 'New place')
	await expect(dialog).toBeVisible()
	// A new place starts with one empty spot.
	return dialog
}

test.describe('Places', () => {
	test('creates a place with typed coordinates', async ({authenticatedPage: page, apiContext, userToken}) => {
		await page.goto('/')
		await page.locator('.menu-container').getByRole('link', {
			name: 'Places',
			exact: true,
		}).click()
		await expect(page.getByText('You have not saved any places yet.')).toBeVisible()
		await page.getByRole('link', {name: 'New place'}).click()

		const dialog = form(page, 'New place')
		await expect(dialog.getByLabel('Title')).toBeFocused()
		await dialog.getByLabel('Title').fill('Supermarket')
		await dialog.getByLabel('Address (optional)').fill('Marienplatz 1')
		await dialog.getByLabel('Position', {exact: true}).fill('48.13743, 11.57549')
		await dialog.getByRole('button', {
			name: 'Create',
			exact: true,
		}).click()

		await expect(dialog).toBeHidden()
		await expect(page).toHaveURL('/places')
		await expect(place(page, 'Supermarket')).toContainText('Marienplatz 1')
		await page.reload()
		await expect(place(page, 'Supermarket')).toContainText('Marienplatz 1')

		const {items} = await (await apiV2(apiContext, userToken).get('places')).json()
		expect(items).toHaveLength(1)
		expect(items[0]).toMatchObject({
			title: 'Supermarket',
			spots: [{
				address: 'Marienplatz 1',
				latitude: 48.13743,
				longitude: 11.57549,
				// The default, because the field was left empty.
				radius: 200,
			}],
		})
	})

	for (const [service, link] of [
		['Google Maps', 'https://www.google.com/maps/place/Marienplatz/@48.1,11.5,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d48.13743!4d11.57549'],
		['OpenStreetMap', 'https://www.openstreetmap.org/?mlat=48.13743&mlon=11.57549#map=17/48.1/11.5'],
	]) {
		test(`reads the position from a pasted ${service} link`, async ({authenticatedPage: page, apiContext, userToken}) => {
			const sent = await recordRequests(page)
			const dialog = await openNewPlace(page)
			await dialog.getByLabel('Title').fill('Supermarket')
			const position = dialog.getByLabel('Position', {exact: true})
			await page.evaluate(text => navigator.clipboard.writeText(text), link)
			await position.press('ControlOrMeta+v')
			await expect(position).toHaveValue('48.13743, 11.57549')
			expectPositionNotSent(sent, SUPERMARKET)

			await dialog.getByLabel('Radius in metres').fill('350')
			await dialog.getByRole('button', {
				name: 'Create',
				exact: true,
			}).click()
			await expect(place(page, 'Supermarket')).toContainText('1 spot')

			const {items} = await (await apiV2(apiContext, userToken).get('places')).json()
			expect(items[0].spots).toEqual([{
				address: '',
				latitude: 48.13743,
				longitude: 11.57549,
				radius: 350,
			}])
			expect(sent.join('\n')).not.toContain(new URL(link).hostname)
		})
	}

	test('says what is wrong instead of saving', async ({authenticatedPage: page, apiContext, userToken}) => {
		const dialog = await openNewPlace(page)
		const position = dialog.getByLabel('Position', {exact: true})
		await position.fill('https://maps.app.goo.gl/abc123')
		// The error appears while the button is being clicked, which must not swallow the click.
		await dialog.getByRole('button', {
			name: 'Create',
			exact: true,
		}).click()
		await expect(dialog.getByText('Short links do not contain the position.')).toBeVisible()
		await expect(dialog.getByLabel('Title')).toBeFocused()
		await expect(dialog.getByLabel('Title')).toHaveAttribute('aria-invalid', 'true')

		await position.fill('91, 13')
		await expect(dialog.getByText('These coordinates do not exist.')).toBeVisible()
		await dialog.getByRole('button', {name: 'Cancel'}).click()
		await expect(dialog).toBeHidden()

		const {items} = await (await apiV2(apiContext, userToken).get('places')).json()
		expect(items ?? []).toEqual([])
	})

	test('renames a place and removes a spot', async ({authenticatedPage: page, apiContext, userToken}) => {
		await createProjects()
		await TaskFactory.create(1, {title: 'Buy milk'})
		await PlaceFactory.create(1, {
			title: 'Supermarket',
			spots: [SUPERMARKET, {
				...SUPERMARKET,
				address: 'Second branch',
				latitude: 48.2,
			}],
		})
		await TaskPlaceFactory.create()

		await page.goto('/projects/1/1')
		await expect(page.locator('.tasks .place-chip')).toHaveText('Supermarket')
		await page.locator('.menu-container').getByRole('link', {
			name: 'Places',
			exact: true,
		}).click()
		await place(page, 'Supermarket').getByRole('button', {name: 'Edit place: Supermarket'}).click()

		const dialog = form(page, 'Edit place')
		await expect(dialog.getByLabel('Position', {exact: true}).first()).toHaveValue('48.13743, 11.57549')
		await dialog.getByLabel('Title').fill('Grocery store')
		await dialog.getByRole('button', {name: 'Remove spot 1'}).click()
		await dialog.getByRole('button', {name: 'Save'}).click()
		await expect(dialog).toBeHidden()
		await expect(place(page, 'Grocery store')).toContainText('Second branch')

		// Without a reload the list comes from the cache.
		await page.goBack()
		await expect(page.locator('.tasks .place-chip')).toHaveText('Grocery store')
		await page.reload()
		await expect(page.locator('.tasks .place-chip')).toHaveText('Grocery store')

		const stored = await (await apiV2(apiContext, userToken).get('places/1')).json()
		expect(stored.title).toBe('Grocery store')
		expect(stored.spots).toHaveLength(1)
		expect(stored.spots[0].address).toBe('Second branch')
	})

	test('deletes a place and removes it from its tasks', async ({authenticatedPage: page, apiContext, userToken}) => {
		await createProjects()
		await TaskFactory.create(1, {title: 'Buy milk'})
		await PlaceFactory.create(2, {title: (i: number) => ['Supermarket', 'Bakery'][i - 1]})
		await TaskPlaceFactory.create(2, {place_id: '{increment}'})

		await page.goto('/places')
		await place(page, 'Supermarket').getByRole('button', {name: 'Delete place: Supermarket'}).click()
		const confirm = page.getByRole('dialog', {name: 'Delete place'})
		await expect(confirm).toContainText('This deletes "Supermarket"')
		await confirm.getByRole('button', {name: 'Do it!'}).click()
		await expect(place(page, 'Supermarket')).toHaveCount(0)
		await page.reload()
		await expect(place(page, 'Bakery')).toBeVisible()
		await expect(place(page, 'Supermarket')).toHaveCount(0)

		await page.goto('/projects/1/1')
		await expect(page.locator('.tasks .place-chip')).toHaveText('Bakery')
		const task = await (await apiV2(apiContext, userToken).get('tasks/1')).json()
		expect(task.places).toEqual([{
			id: 2,
			title: 'Bakery',
		}])
	})

	test('does not list the places of someone else', async ({authenticatedPage: page}) => {
		await PlaceFactory.create(1, {title: 'My bakery'})
		await PlaceFactory.create(1, {
			id: 2,
			title: 'Their home',
			owner_id: 99,
		}, false)
		await page.goto('/places')
		await expect(place(page, 'My bakery')).toBeVisible()
		await expect(page.locator('main')).not.toContainText('Their home')
	})
})

test.describe('Position in the place form', () => {
	test('fills in the position of the device and sends it only when saving', async ({authenticatedPage: page, apiContext, userToken}) => {
		const sent = await recordRequests(page)
		const positionCalls = await countPositionCalls(page)
		await allowPosition(page, NEAR_SUPERMARKET)
		const dialog = await openNewPlace(page)
		await dialog.getByLabel('Title').fill('Here')
		expect(await positionCalls()).toBe(0)

		await dialog.getByRole('button', {name: 'Use my position'}).click()
		await expect(dialog.getByLabel('Position', {exact: true})).toHaveValue('48.138154, 11.576135')
		expect(await positionCalls()).toBe(1)
		expectPositionNotSent(sent, NEAR_SUPERMARKET)

		await dialog.getByRole('button', {
			name: 'Create',
			exact: true,
		}).click()
		await expect(place(page, 'Here')).toBeVisible()
		const withPosition = sent.filter(request => request.includes('48.138'))
		expect(withPosition).toHaveLength(1)
		// In the body, not in the url.
		expect(withPosition[0].split('\n').slice(0, 2)).toEqual(['POST', expect.stringMatching(/\/api\/v2\/places$/)])

		const {items} = await (await apiV2(apiContext, userToken).get('places')).json()
		expect(items[0].spots[0]).toMatchObject({
			latitude: 48.138154,
			longitude: 11.576135,
		})
	})

	test('explains a refused position and keeps the typed one', async ({authenticatedPage: page}) => {
		const dialog = await openNewPlace(page)
		await dialog.getByLabel('Position', {exact: true}).fill('48.13743, 11.57549')
		await dialog.getByRole('button', {name: 'Use my position'}).click()
		await expect(dialog.getByRole('alert')).toContainText('Vikunja may not use your position.')
		await expect(dialog.getByLabel('Position', {exact: true})).toHaveValue('48.13743, 11.57549')
	})
})

test.describe('Address search and map', () => {
	test('offers neither without a configured server and contacts nobody', async ({authenticatedPage: page}) => {
		const elsewhere = await serveFakeTiles(page)
		const dialog = await openNewPlace(page)
		await dialog.getByLabel('Position', {exact: true}).fill('48.13743, 11.57549')
		await expect(dialog.getByRole('button', {name: 'Use my position'})).toBeVisible()
		await expect(dialog.getByRole('button', {name: 'Search address'})).toHaveCount(0)
		await expect(dialog.getByRole('region', {name: 'Map'})).toHaveCount(0)
		expect(elsewhere).toEqual([])
	})

	test('sets the position by clicking on the map', async ({authenticatedPage: page, apiContext, userToken}) => {
		const elsewhere = await serveFakeTiles(page)
		await configurePlaces(page, {map: true})
		await page.goto('/places')
		await expect(page.getByRole('heading', {name: 'Places'})).toBeVisible()
		// Only the form needs the map.
		expect(elsewhere).toEqual([])

		await page.getByRole('link', {name: 'New place'}).click()
		const dialog = form(page, 'New place')
		await dialog.getByLabel('Title').fill('Supermarket')
		await dialog.getByLabel('Position', {exact: true}).fill('48.13743, 11.57549')
		const map = dialog.getByRole('region', {name: 'Map'})
		await expect(map).toHaveCount(0)
		await expect(dialog).toContainText(`The map comes from ${TILE_HOST}`)
		// The tiles show where the spot is, so nothing may load before the user asks for the map.
		expect(elsewhere).toEqual([])

		await dialog.getByRole('button', {name: 'Show map'}).click()
		await expect(dialog.getByRole('button', {name: 'Hide map'})).toBeFocused()
		await expect(map.locator('.place-map__marker')).toHaveText('1')
		await expect(dialog).toContainText('© Test map')
		await expect.poll(() => elsewhere.length).toBeGreaterThan(0)
		expect(elsewhere.every(url => new URL(url).hostname === TILE_HOST)).toBe(true)

		// The marker is in the middle, so this is a bit to the north east.
		const box = (await map.boundingBox())!
		await map.click({
			position: {
				x: box.width / 2 + 60,
				y: box.height / 2 - 40,
			},
		})
		const position = dialog.getByLabel('Position', {exact: true})
		await expect(position).not.toHaveValue('48.13743, 11.57549')
		await dialog.getByRole('button', {
			name: 'Create',
			exact: true,
		}).click()
		await expect(place(page, 'Supermarket')).toBeVisible()

		const {items} = await (await apiV2(apiContext, userToken).get('places')).json()
		const [spot] = items[0].spots
		expect(spot.latitude).toBeGreaterThan(48.1375)
		expect(spot.latitude).toBeLessThan(48.139)
		expect(spot.longitude).toBeGreaterThan(11.5756)
		expect(spot.longitude).toBeLessThan(11.579)
	})

	test('does not tell the map host about a saved or a current position', async ({authenticatedPage: page}) => {
		await PlaceFactory.create(1, {
			title: 'Supermarket',
			spots: [SUPERMARKET],
		})
		const elsewhere = await serveFakeTiles(page)
		await configurePlaces(page, {map: true})
		await allowPosition(page, NEAR_SUPERMARKET)
		await page.goto('/places')
		await place(page, 'Supermarket').getByRole('button', {name: 'Edit place: Supermarket'}).click()
		const dialog = form(page, 'Edit place')
		await expect(dialog.getByRole('button', {name: 'Show map'})).toBeVisible()
		await dialog.getByRole('button', {name: 'Use my position'}).click()
		await expect(dialog.getByLabel('Position', {exact: true})).toHaveValue('48.138154, 11.576135')
		await dialog.getByLabel('Title').fill('Grocery store')
		await dialog.getByRole('button', {name: 'Save'}).click()
		await expect(place(page, 'Grocery store')).toBeVisible()
		expect(elsewhere).toEqual([])
	})

	test('says when the map server does not answer, until it does', async ({authenticatedPage: page}) => {
		await serveFakeTiles(page)
		await configurePlaces(page, {map: true})
		const tilesOfServer = `https://${TILE_HOST}/**`
		await page.route(tilesOfServer, route => route.abort())
		const dialog = await openNewPlace(page)
		await dialog.getByLabel('Position', {exact: true}).fill('48.13743, 11.57549')
		await dialog.getByRole('button', {name: 'Show map'}).click()
		const message = dialog.getByRole('status').filter({hasText: 'The map could not be loaded.'})
		await expect(message).toBeVisible()

		await page.unroute(tilesOfServer)
		await dialog.getByRole('button', {name: 'Zoom in'}).click()
		await expect(message).toHaveCount(0)
	})

	test('selects a spot on the map with the keyboard', async ({authenticatedPage: page}) => {
		await PlaceFactory.create(1, {
			title: 'Supermarket',
			spots: [SUPERMARKET, {
				...SUPERMARKET,
				latitude: 48.1395,
			}],
		})
		await serveFakeTiles(page)
		await configurePlaces(page, {map: true})
		await page.goto('/places')
		await place(page, 'Supermarket').getByRole('button', {name: 'Edit place: Supermarket'}).click()
		const dialog = form(page, 'Edit place')
		await dialog.getByRole('button', {name: 'Show map'}).click()
		await expect(dialog).toContainText('to set the position of spot 1.')

		await dialog.getByRole('button', {
			name: 'Spot 2',
			exact: true,
		}).press('Enter')
		await expect(dialog).toContainText('to set the position of spot 2.')
		await dialog.getByRole('button', {
			name: 'Spot 1',
			exact: true,
		}).press('Space')
		await expect(dialog).toContainText('to set the position of spot 1.')
	})

	test('looks up an address only when asked to', async ({authenticatedPage: page}) => {
		await configurePlaces(page, {search: true})
		const searches: string[] = []
		await page.route('**/api/v2/places/search', async route => {
			expect(route.request().method()).toBe('POST')
			searches.push(route.request().postData() ?? '')
			await route.fulfill({
				json: {
					results: [{
						address: SUPERMARKET.address,
						latitude: SUPERMARKET.latitude,
						longitude: SUPERMARKET.longitude,
					}, {
						address: 'Marienplatz, Stuttgart',
						latitude: 48.76,
						longitude: 9.17,
					}],
				},
			})
		})
		const sent = await recordRequests(page)
		const dialog = await openNewPlace(page)
		const address = dialog.getByLabel('Address (optional)')
		await address.pressSequentially('Marienplatz')
		await expect(dialog.getByText('this server sends the text to its address search service')).toBeVisible()
		expect(searches).toEqual([])

		await address.press('Enter')
		await expect(dialog.getByRole('status').filter({hasText: '2 addresses found'})).toBeVisible()
		expect(searches.map(body => JSON.parse(body))).toEqual([{query: 'Marienplatz'}])
		await dialog.getByRole('button', {name: SUPERMARKET.address}).click()
		await expect(address).toHaveValue(SUPERMARKET.address)
		await expect(address).toBeFocused()
		await expect(dialog.getByLabel('Position', {exact: true})).toHaveValue('48.13743, 11.57549')
		expect(searches).toHaveLength(1)
		expect(sent.filter(request => request.split('\n')[1].includes('Marienplatz'))).toEqual([])
	})

	test('says so when the address search does not work', async ({authenticatedPage: page}) => {
		await configurePlaces(page, {search: true})
		await page.route('**/api/v2/places/search', route => route.fulfill({
			status: 429,
			contentType: 'application/problem+json',
			body: JSON.stringify({
				status: 429,
				title: 'Too Many Requests',
				detail: 'rate limited',
				code: 21005,
			}),
		}))
		const dialog = await openNewPlace(page)
		await dialog.getByLabel('Address (optional)').fill('Marienplatz')
		await dialog.getByRole('button', {name: 'Search address'}).click()
		await expect(dialog.getByRole('alert')).toContainText('There are too many address searches at the moment.')
		await expect(dialog.getByLabel('Address (optional)')).toHaveValue('Marienplatz')
	})
})
