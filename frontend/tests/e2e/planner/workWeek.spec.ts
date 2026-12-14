import {test, expect} from '../../support/fixtures'
import type {APIRequestContext, Page} from '@playwright/test'
import dayjs from 'dayjs'

import {TaskFactory} from '../../factories/task'
import {ProjectFactory} from '../../factories/project'
import {seedPlannerSettings} from '../../support/plannerSettings'

interface Project {
	id: number
	title: string
}

const MON_FRI = 0b0111110

// The weeks start on Monday in these tests, so this week's days off are its last two days.
function thisWeeksSaturday(): dayjs.Dayjs {
	const today = dayjs().startOf('day')
	return today.subtract((today.day() + 6) % 7, 'day').add(5, 'day')
}

// The middle of the part of the first strip that is scrolled into view: the strip is as tall as
// the whole day.
async function pointOnStrip(page: Page): Promise<{x: number, y: number}> {
	const strip = (await page.locator('.folded-body').first().boundingBox())!
	const body = (await page.locator('.grid-body').boundingBox())!
	return {
		x: strip.x + strip.width / 2,
		y: body.y + body.height / 2,
	}
}

async function openWorkWeek(page: Page, apiContext: APIRequestContext, viewMode = 'week') {
	await page.addInitScript(mode => {
		localStorage.setItem('planner-view-mode', mode)
	}, viewMode)
	await page.goto('/planner')
	const token = await page.evaluate(() => localStorage.getItem('token'))
	// The planner keeps its settings in the account.
	await seedPlannerSettings(apiContext, token!, {week_shape: 'work'}, {
		week_start: 1,
		work_days: MON_FRI,
	})
	await page.reload()
	await page.waitForLoadState('networkidle')
}

test.describe('Planner work week', () => {
	let projects: Project[]

	test.beforeEach(async () => {
		projects = await ProjectFactory.create(1) as Project[]
	})

	test('folds the weekend into strips that open in place', async ({authenticatedPage: page, apiContext}) => {
		const saturday = thisWeeksSaturday()
		await TaskFactory.create(1, {
			id: 960,
			title: 'Saturday errand',
			project_id: projects[0].id,
			start_date: saturday.hour(10).toISOString(),
			end_date: saturday.hour(11).toISOString(),
		}, false)
		await openWorkWeek(page, apiContext)

		await expect(page.getByRole('button', {name: 'Work week'})).toBeVisible()
		await expect(page.locator('.day-head')).toHaveCount(5)
		const saturdayStrip = page.getByRole('button', {name: 'Open Saturday, 1 task'})
		await expect(saturdayStrip).toBeVisible()
		await expect(saturdayStrip.locator('.folded-count')).toHaveText('1')
		await expect(page.getByRole('button', {name: 'Open Sunday, nothing planned'})).toBeVisible()
		await expect(page.locator('.folded-body .folded-bar')).toHaveCount(1)
		expect((await saturdayStrip.boundingBox())!.width).toBeCloseTo(30, 0)

		await saturdayStrip.click()
		await expect(page.locator('.day-head')).toHaveCount(6)
		await expect(page.locator('.day-head.is-non-work')).toHaveAttribute('data-day', saturday.format('YYYY-MM-DD'))
		await expect(page.locator('.calendar-block', {hasText: 'Saturday errand'})).toBeVisible()

		// The keyboard reaches the other strip.
		const sundayStrip = page.getByRole('button', {name: 'Open Sunday, nothing planned'})
		await sundayStrip.focus()
		await page.keyboard.press('Enter')
		await expect(page.locator('.day-head')).toHaveCount(7)

		await page.getByRole('button', {name: 'Fold Sunday'}).click()
		await expect(page.locator('.day-head')).toHaveCount(6)

		// Turning the page folds what was opened.
		await page.getByRole('button', {name: 'Next', exact: true}).click()
		await page.getByRole('button', {name: 'Previous', exact: true}).click()
		await expect(page.locator('.day-head')).toHaveCount(5)
		await expect(saturdayStrip).toBeVisible()
	})

	test('a picked task held over a strip opens the day for it', async ({authenticatedPage: page, apiContext}) => {
		await TaskFactory.create(1, {
			id: 961,
			title: 'Weekend job',
			project_id: projects[0].id,
		}, false)
		await openWorkWeek(page, apiContext)

		await page.locator('.sidebar-task', {hasText: 'Weekend job'}).locator('.task-plan').click()
		const {x, y} = await pointOnStrip(page)
		await page.mouse.move(x, y)
		await page.mouse.move(x, y + 10)
		await expect(page.locator('.day-head')).toHaveCount(6)

		const saved = page.waitForResponse(response =>
			response.url().includes('/tasks/961') && response.request().method() === 'PATCH')
		await page.locator('.day-column.is-non-work').click({position: {x: 20, y: 300}})
		const task = await (await saved).json()
		expect(dayjs(task.start_date).format('YYYY-MM-DD')).toBe(thisWeeksSaturday().format('YYYY-MM-DD'))
	})

	test('a dragged sidebar task held over a strip opens the day', async ({authenticatedPage: page, apiContext}) => {
		await TaskFactory.create(1, {
			id: 962,
			title: 'Dragged to Saturday',
			project_id: projects[0].id,
		}, false)
		await openWorkWeek(page, apiContext)

		await page.locator('.sidebar-task', {hasText: 'Dragged to Saturday'}).hover()
		await page.mouse.down()
		const {x, y} = await pointOnStrip(page)
		await page.mouse.move(x, y, {steps: 5})
		await page.mouse.move(x, y + 5)
		await expect(page.locator('.day-head')).toHaveCount(6)

		const column = (await page.locator('.day-column.is-non-work').boundingBox())!
		const saved = page.waitForResponse(response =>
			response.url().includes('/tasks/962') && response.request().method() === 'PATCH')
		await page.mouse.move(column.x + column.width / 2, y, {steps: 5})
		await page.mouse.up()
		const task = await (await saved).json()
		expect(dayjs(task.start_date).format('YYYY-MM-DD')).toBe(thisWeeksSaturday().format('YYYY-MM-DD'))
	})

	test('narrows the weekend columns of the month', async ({authenticatedPage: page, apiContext}) => {
		await openWorkWeek(page, apiContext, 'month')

		await expect(page.locator('.month-cell.is-folded')).not.toHaveCount(0)
		const saturdays = page.getByRole('button', {name: 'Open the Saturday column'})
		await expect(saturdays).toBeVisible()
		const narrow = (await page.locator('.month-cell.is-folded').first().boundingBox())!.width
		const wide = (await page.locator('.month-cell:not(.is-folded)').first().boundingBox())!.width
		expect(narrow).toBeLessThan(wide / 2)

		await saturdays.click()
		await expect(page.getByRole('button', {name: 'Fold the Saturday column'})).toBeVisible()
		await expect(page.getByRole('button', {name: 'Open the Sunday column'})).toBeVisible()

		await page.getByRole('button', {name: 'Next', exact: true}).click()
		await expect(page.getByRole('button', {name: 'Open the Saturday column'})).toBeVisible()
	})

	test.describe('on a phone', () => {
		test.use({viewport: {width: 390, height: 844}, hasTouch: true})

		test('shows three work days and moves by one work day', async ({authenticatedPage: page, apiContext}) => {
			await openWorkWeek(page, apiContext)

			const weekButton = page.getByRole('button', {name: '3 workdays'})
			await expect(weekButton).toBeVisible()
			// The label fits on one line, as the other mode buttons' do.
			const dayButton = page.getByRole('button', {name: 'Day', exact: true})
			expect((await weekButton.boundingBox())!.height).toBeCloseTo((await dayButton.boundingBox())!.height, 0)
			await expect(page.locator('.day-head')).toHaveCount(3)
			const workDays = page.locator('.day-head')
			const first = dayjs(await workDays.first().getAttribute('data-day'))
			const second = dayjs(await workDays.nth(1).getAttribute('data-day'))
			const last = dayjs(await workDays.last().getAttribute('data-day'))
			expect([0, 6]).not.toContain(first.day())
			// Any weekend between the work days is a strip.
			await expect(page.locator('.folded-head')).toHaveCount(last.diff(first, 'day') - 2)

			await page.getByRole('button', {name: 'Next', exact: true}).click()
			await expect(workDays.first()).toHaveAttribute('data-day', second.format('YYYY-MM-DD'))
		})
	})
})
