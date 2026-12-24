import type {APIRequestContext, Page} from '@playwright/test'
import {test, expect} from '../../support/fixtures'
import {ProjectFactory} from '../../factories/project'
import {TaskFactory} from '../../factories/task'
import {UserFactory} from '../../factories/user'
import {login} from '../../support/authenticateUser'
import {createDefaultViews} from '../project/prepareProjects'

const options = (page: Page) => page.locator('.quick-add-suggestions.is-open').getByRole('option')
const quickAdd = (page: Page) => page.locator('.task-add textarea')

async function openProject(
	{page, apiContext}: {page: Page, apiContext: APIRequestContext},
	{language = 'en', settings = {}}: {language?: string, settings?: Record<string, unknown>},
) {
	const [user] = await UserFactory.create(1, {language, frontend_settings: JSON.stringify(settings)})
	await ProjectFactory.create(1, {id: 1, title: 'Home', owner_id: user.id})
	await createDefaultViews(1)
	await TaskFactory.create(1, {title: 'Farbe kaufen', project_id: 1})
	await login(page, apiContext, user)
	await page.goto('/projects/1/1')
}

async function createTask(page: Page, text: string): Promise<{title: string, due_date: string}> {
	const created = page.waitForResponse(response =>
		response.request().method() === 'POST' && response.url().includes('/tasks/bulk'))
	await quickAdd(page).fill(text)
	await quickAdd(page).press('Enter')
	const {tasks: [task]} = await (await created).json()
	return task
}

test.describe('Quick add in several languages', () => {
	test('completes German and English phrases', async ({page, apiContext}) => {
		await openProject({page, apiContext}, {settings: {quick_add_magic_languages: ['de', 'en']}})

		await quickAdd(page).pressSequentially('Bericht schreiben überm')
		await expect(options(page)).toHaveText([/^übermorgen/])
		await quickAdd(page).press('Tab')
		await expect(quickAdd(page)).toHaveValue('Bericht schreiben übermorgen ')
		await expect(page.locator('.quick-add-preview')).toContainText('“Bericht schreiben”')

		await quickAdd(page).fill('')
		await quickAdd(page).pressSequentially('Plan review tomo')
		await expect(options(page)).toHaveText([/^tomorrow/])
	})

	test('understands German by itself when the interface is German', async ({page, apiContext}) => {
		await openProject({page, apiContext}, {language: 'de-DE'})

		await quickAdd(page).pressSequentially('Wände streichen nach:far')
		await expect(options(page)).toHaveText(['Farbe kaufen'])
		await quickAdd(page).press('Enter')
		await expect(quickAdd(page)).toHaveValue('Wände streichen nach:"Farbe kaufen" ')

		await quickAdd(page).fill('Müll rausbringen jede Woche 7.12. ')
		await expect(page.locator('.quick-add-preview')).toContainText('„Müll rausbringen“')
		const task = await createTask(page, 'Müll rausbringen jede Woche 7.12.')
		expect(task.title).toBe('Müll rausbringen')
		expect(task.due_date).toContain('-12-07T')
	})

	test('reads 7.12. day first and 7/12 in the order that is set', async ({page, apiContext}) => {
		await openProject({page, apiContext}, {})
		expect((await createTask(page, 'Parcel 7.12.')).due_date).toContain('-12-07T')
		expect((await createTask(page, 'Parcel 7/12')).due_date).toContain('-07-12T')

		await page.goto('/user/settings/general')
		await page.locator('select[data-cy=quickAddDateOrder]').selectOption({label: '7 December (day first)'})
		await page.locator('[data-cy=quickAddLanguages]').getByLabel('Deutsch').check()
		await page.locator('[data-cy=saveGeneralSettings]').click()
		await expect(page.locator('.global-notification')).toContainText('Success')

		await page.goto('/projects/1/1')
		expect((await createTask(page, 'Parcel 7/12')).due_date).toContain('-12-07T')
		await quickAdd(page).pressSequentially('Paket nächs')
		await expect(options(page).first()).toContainText('nächste Woche')
	})
})
