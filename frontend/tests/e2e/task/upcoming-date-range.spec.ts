import {test, expect} from '../../support/fixtures'
import type {Page} from '@playwright/test'
import dayjs from 'dayjs'

import {ProjectFactory} from '../../factories/project'
import {TaskFactory} from '../../factories/task'

function dateKey(date: Date) {
	const month = String(date.getMonth() + 1).padStart(2, '0')
	const day = String(date.getDate()).padStart(2, '0')
	return `${date.getFullYear()}-${month}-${day}`
}

async function pickPreset(page: Page, name: string) {
	const popup = page.locator('.datepicker-with-range-container .popup')
	const trigger = page.getByRole('button', {name: 'Select a date range'})

	await trigger.click()
	await popup.locator('.selections').getByRole('button', {name, exact: true}).click()
	await expect(page).toHaveTitle(`${name} | Vikunja`)
	if (!await popup.isVisible()) {
		await trigger.click()
	}

	return popup.locator('.calendar-month__cell:is(.is-selected, .is-in-range) button')
}

test.describe('Upcoming date range picker', () => {
	test('highlights a datemath preset in the calendar', async ({authenticatedPage: page}) => {
		await page.goto('/tasks/by/upcoming')

		const today = new Date()
		const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (today.getDay() + 6) % 7)
		const week = Array.from({length: 7}, (_, i) => dateKey(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i)))

		const thisWeek = await pickPreset(page, 'This Week')
		await expect(thisWeek).toHaveCount(7)
		await expect(thisWeek.first()).toHaveAttribute('data-date', week[0])
		await expect(thisWeek.last()).toHaveAttribute('data-date', week[6])

		await page.keyboard.press('Escape')

		// The end of `now/d+1d` is exclusive, so tomorrow must not be highlighted.
		const todayRange = await pickPreset(page, 'Today')
		await expect(todayRange).toHaveCount(1)
		await expect(todayRange).toHaveAttribute('data-date', dateKey(today))
	})
})

test.describe('Upcoming tasks', () => {
	test('lists planned tasks by the day of their plan, each task once', async ({authenticatedPage: page}) => {
		await ProjectFactory.create(1)
		const at = (offset: number, hour: number) =>
			dayjs().add(offset, 'day').hour(hour).minute(0).second(0).millisecond(0).toISOString()
		const seed = (id: number, title: string, dates: Record<string, string>) =>
			TaskFactory.create(1, {id, title, project_id: 1, ...dates}, false)
		await seed(1, 'Only due', {due_date: at(3, 12)})
		await seed(2, 'Planned before it is due', {start_date: at(2, 9), end_date: at(2, 10), due_date: at(4, 12)})
		await seed(3, 'All day today', {start_date: at(0, 0), end_date: at(0, 0)})
		await seed(4, 'Planned next month', {start_date: at(30, 9), end_date: at(30, 10)})

		await page.goto('/tasks/by/upcoming')

		const rows = page.locator('.tasks > li')
		await expect(rows.locator('.task-link')).toHaveText(['All day today', 'Planned before it is due', 'Only due'])
		await expect(rows.nth(0)).toContainText(`Planned ${dayjs().format('ddd')}`)
		await expect(rows.nth(1).locator('.planned-at')).toHaveText(new RegExp(`Planned ${dayjs(at(2, 9)).format('ddd')} (09:00 AM|09:00)`))
		await expect(rows.nth(2).locator('.planned-at')).toHaveCount(0)
	})
})
