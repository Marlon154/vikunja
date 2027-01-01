import type {Page} from '@playwright/test'

import {PlaceFactory} from '../../factories/place'
import {TaskFactory} from '../../factories/task'
import {UserFactory} from '../../factories/user'
import {login} from '../../support/authenticateUser'
import {expect, test} from '../../support/fixtures'
import {apiV2, recordRequests, SUPERMARKET} from '../../support/places'
import {createProjects} from '../project/prepareProjects'

const options = (page: Page) => page.locator('.quick-add-suggestions.is-open').getByRole('option')
const preview = (page: Page) => page.locator('.quick-add-preview')
const task = (page: Page, title: string) => page.locator('.tasks .task').filter({hasText: title})

test.describe('Places in quick add', () => {
	test.beforeEach(async () => {
		await createProjects()
		await TaskFactory.truncate()
		await PlaceFactory.create(4, {
			title: (i: number) => ['Supermarket', 'Lidl (Nord)', 'Bakery', 'Bakery'][i - 1],
			spots: [SUPERMARKET],
		})
	})

	test('suggests a place and attaches it to the new task', async ({authenticatedPage: page, apiContext, userToken}) => {
		const sent = await recordRequests(page)
		await page.goto('/projects/1/1')
		const input = page.locator('.task-add textarea')
		await input.pressSequentially('Buy milk place:lid')
		await expect(options(page)).toHaveText([/Lidl \(Nord\)/])
		await input.press('Enter')
		await expect(input).toHaveValue('Buy milk place:"Lidl (Nord)" ')
		await expect(preview(page)).toContainText(/Place\s*Lidl \(Nord\)/)
		await input.press('Enter')
		await expect(input).toHaveValue('')
		await expect(task(page, 'Buy milk').locator('.place-chip')).toHaveText('Lidl (Nord)')

		await page.reload()
		await expect(task(page, 'Buy milk').locator('.place-chip')).toHaveText('Lidl (Nord)')
		await expect(task(page, 'Buy milk')).not.toContainText('place:')
		const {items} = await (await apiV2(apiContext, userToken).get('projects/1/tasks')).json()
		expect(items.map(({title, places}: {title: string, places: unknown}) => ({
			title,
			places,
		}))).toEqual([{
			title: 'Buy milk',
			places: [{
				id: 2,
				title: 'Lidl (Nord)',
			}],
		}])
		expect(sent.filter(request => /(?<!\d:)(?:48\.13|11\.57)|Marienplatz/.test(request))).toEqual([])
	})

	test('attaches several places and works for several tasks', async ({authenticatedPage: page}) => {
		await page.goto('/projects/1/1')
		const input = page.locator('.task-add textarea')
		await input.fill('Buy milk place:supermarket place:"Lidl (Nord)"\nBuy bread place:Supermarket')
		await input.press('Enter')
		for (const _ of ['at once', 'after a reload']) {
			await expect(task(page, 'Buy milk').locator('.place-chip')).toHaveText(['Lidl (Nord)', 'Supermarket'])
			await expect(task(page, 'Buy bread').locator('.place-chip')).toHaveText('Supermarket')
			await page.reload()
		}
	})

	test('keeps unknown and ambiguous places in the title', async ({authenticatedPage: page}) => {
		await page.goto('/projects/1/1')
		const input = page.locator('.task-add textarea')
		await input.fill('Buy nails place:Hornbach ')
		await expect(preview(page)).toContainText('no place “Hornbach”, stays in the title')
		await input.press('Enter')
		await expect(task(page, 'Buy nails place:Hornbach')).toBeVisible()

		await input.fill('Buy rolls place:Bakery ')
		await expect(preview(page)).toContainText('several places are called “Bakery”, stays in the title')
		await input.press('Enter')
		await expect(task(page, 'Buy rolls place:Bakery')).toBeVisible()
		await expect(page.locator('.tasks .place-chip')).toHaveCount(0)
	})

	test('knows the German word next to the English one', async ({page, apiContext}) => {
		const [user] = await UserFactory.create(1, {
			language: 'de-DE',
			frontend_settings: JSON.stringify({}),
		})
		await login(page, apiContext, user)
		await page.goto('/projects/1/1')
		const input = page.locator('.task-add textarea')
		await page.locator('.quick-add-magic-trigger-btn').click()
		await expect(page.locator('.quick-add-cheat-sheet code').filter({hasText: /^(ort|place):/})).toHaveText([
			'ort:Supermarkt',
			'ort:"Alte Post"',
			'place:Supermarket',
			'place:"Post office"',
		])
		await page.keyboard.press('Escape')

		await input.pressSequentially('Milch kaufen morgen ort:lid')
		await expect(options(page)).toHaveText([/Lidl \(Nord\)/])
		await input.press('Enter')
		await expect(input).toHaveValue('Milch kaufen morgen ort:"Lidl (Nord)" ')
		await input.pressSequentially('place:supermarket ort:Hornbach ')
		await expect(preview(page)).toContainText('Milch kaufen ort:Hornbach')
		await input.press('Enter')

		await expect(input).toHaveValue('')
		await expect(task(page, 'Milch kaufen ort:Hornbach').locator('.place-chip')).toHaveText(['Lidl (Nord)', 'Supermarket'])
	})
})
