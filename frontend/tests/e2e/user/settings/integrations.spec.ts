import type {Page} from '@playwright/test'
import {test, expect} from '../../../support/fixtures'
import {gotoUserSettings} from '../../../support/userSettings'
import {IntegrationAccountFactory} from '../../../factories/integrationAccount'
import {ProjectFactory} from '../../../factories/project'
import {ProjectIntegrationFactory} from '../../../factories/projectIntegration'
import {UserFactory} from '../../../factories/user'

const GARDEN = 'https://gitea.example.com/me/garden'

// Everything the server would have to ask Gitea for. Imported issues are remembered like the server does it.
async function fakeGitea(page: Page) {
	const issues = Array.from({length: 31}, (_, i) => ({
		id: `gitea.example.com#${i + 1}`,
		repository: GARDEN,
		number: i + 1,
		title: `Issue number ${i + 1}`,
		url: `${GARDEN}/issues/${i + 1}`,
		updated: '2026-01-01T12:00:00Z',
		imported: false,
	}))
	const searches: URLSearchParams[] = []
	const imports: {project_id: number, issues: {repository: string, number: number}[]}[] = []

	await page.route('**/api/v2/user/integration-accounts/*/repositories', route =>
		route.fulfill({json: {repositories: [GARDEN]}}))
	await page.route('**/api/v2/user/integration-accounts/*/issues?*', route => {
		const query = new URL(route.request().url()).searchParams
		searches.push(query)
		const found = issues.filter(({title}) => title.includes(query.get('q') ?? ''))
		const current = Number(query.get('page'))
		return route.fulfill({
			json: {
				items: found.slice((current - 1) * 30, current * 30),
				page: current,
				per_page: 30,
				total: found.length,
				total_pages: Math.ceil(found.length / 30),
			},
		})
	})
	await page.route('**/api/v2/user/integration-accounts/*/import', route => {
		const body = route.request().postDataJSON()
		imports.push(body)
		for (const {number} of body.issues) {
			issues[number - 1].imported = true
		}
		return route.fulfill({
			json: {
				imported: body.issues.length,
				skipped: 0,
			},
		})
	})
	return {
		searches,
		imports,
	}
}

const CALENDARS = 'https://cloud.example.com/remote.php/dav/calendars/alice/'

// Everything the server would have to ask the calendar server for. Adding the calendars is real.
async function fakeCalendars(page: Page) {
	await page.route('**/api/v2/user/integration-accounts/*/calendars', route => route.fulfill({
		json: {
			calendars: [
				{
					url: `${CALENDARS}personal/`,
					title: 'Personal',
					supports_events: true,
					supports_tasks: true,
				},
				{
					url: `${CALENDARS}birthdays/`,
					title: 'Birthdays',
					supports_events: true,
					supports_tasks: false,
				},
				{
					url: `${CALENDARS}chores/`,
					title: 'Chores',
					supports_events: false,
					supports_tasks: true,
				},
			],
		},
	}))
}

async function chooseProject(page: Page, title: string) {
	const input = page.getByRole('combobox', {name: 'Import to project'})
	await input.click()
	// The search only listens to key presses.
	await input.pressSequentially(title)
	await page.getByRole('option', {name: title}).click()
}

test.describe('Integration accounts', () => {
	test('saves an account and imports issues from it', async ({authenticatedPage: page, currentUser}) => {
		await ProjectFactory.create(1, {
			id: 1,
			title: 'Garden work',
			owner_id: currentUser.id,
		}, false)
		const gitea = await fakeGitea(page)
		await gotoUserSettings(page, 'integrations')

		await page.getByRole('button', {name: 'Add Gitea account'}).click()
		await page.getByLabel('Server').fill('ftp://gitea.example.com')
		await page.getByLabel('Personal access token').fill('e2e-token')
		await page.getByRole('button', {name: 'Save and choose issues'}).click()
		await expect(page.getByText('Enter the full URL of the server')).toBeVisible()
		await page.getByLabel('Server').fill('gitea.example.com')
		await page.getByRole('button', {name: 'Save and choose issues'}).click()

		await expect(page.getByText('the open issues of gitea.example.com')).toBeVisible()
		await page.getByLabel('Issue number 1', {exact: true}).check()
		await page.getByRole('button', {name: 'Next'}).click()
		await page.getByLabel('Issue number 31').check()
		await page.getByRole('button', {name: 'Import 2 issues'}).click()
		await expect(page.getByText('Choose a project first')).toBeVisible()
		await chooseProject(page, 'Garden work')
		await page.getByRole('button', {name: 'Import 2 issues'}).click()

		await expect(page.getByText('2 tasks were created.')).toBeVisible()
		await expect(page.getByLabel('Issue number 31')).toBeDisabled()
		await expect(page.getByText('Already imported')).toBeVisible()
		expect(gitea.imports).toEqual([{
			project_id: 1,
			issues: [
				{
					repository: GARDEN,
					number: 1,
				},
				{
					repository: GARDEN,
					number: 31,
				},
			],
		}])
	})

	test('filters by repository and text', async ({authenticatedPage: page, currentUser}) => {
		await IntegrationAccountFactory.create(1, {user_id: currentUser.id})
		const gitea = await fakeGitea(page)
		await page.goto('/user/settings/integrations/1/issues')
		await expect(page.getByLabel('Issue number 1', {exact: true})).toBeVisible()
		await page.getByRole('button', {name: 'Next'}).click()
		await expect(page.getByLabel('Issue number 31')).toBeVisible()

		await page.getByRole('searchbox', {name: 'Search'}).fill('number 12')
		await expect(page.locator('.issues li')).toHaveCount(1)
		await page.getByLabel('Repository').fill('me/garden')
		await expect.poll(() => Object.fromEntries(gitea.searches.at(-1) ?? [])).toEqual({
			page: '1',
			q: 'number 12',
			repository: GARDEN,
		})
		await page.getByLabel('Repository').fill('me')
		await expect.poll(() => Object.fromEntries(gitea.searches.at(-1) ?? [])).toEqual({
			page: '1',
			q: 'number 12',
			owner: 'me',
		})
	})

	test('saves a CalDAV account and adds its calendars to projects', async ({authenticatedPage: page, currentUser, apiContext, userToken}) => {
		await ProjectFactory.create(1, {
			id: 1,
			title: 'Garden work',
			owner_id: currentUser.id,
		}, false)
		await ProjectFactory.create(1, {
			id: 2,
			title: 'Household',
			owner_id: currentUser.id,
		}, false)
		const storedConfigs = async (projectId: number) => {
			const response = await apiContext.get(`/api/v2/projects/${projectId}/integrations`, {
				headers: {Authorization: `Bearer ${userToken}`},
			})
			return (await response.json()).items.map(({account_id, config, has_credential}) => ({
				account_id,
				config,
				has_credential,
			}))
		}
		await fakeCalendars(page)
		await gotoUserSettings(page, 'integrations')

		await page.getByRole('button', {name: 'Add CalDAV account'}).click()
		await page.getByLabel('Server').fill('http://cloud.example.com')
		await page.getByLabel('Username').fill('ali:ce')
		await page.getByLabel('Password').fill('e2e-password')
		await page.getByRole('button', {name: 'Save and choose calendars'}).click()
		await expect(page.getByText('starting with https://')).toBeVisible()
		await page.getByLabel('Server').fill('cloud.example.com')
		await page.getByRole('button', {name: 'Save and choose calendars'}).click()
		await expect(page.getByLabel('Username')).toHaveAttribute('aria-invalid', 'true')
		await page.getByLabel('Username').fill('alice')
		await page.getByRole('button', {name: 'Save and choose calendars'}).click()

		await expect(page.getByText('task lists of alice (cloud.example.com)')).toBeVisible()
		const {id: accountId} = (await (await apiContext.get('/api/v2/user/integration-accounts', {
			headers: {Authorization: `Bearer ${userToken}`},
		})).json()).items[0]
		await page.getByLabel('Personal').check()
		await page.getByRole('button', {name: 'Add 1 calendar'}).click()
		await expect(page.getByText('Choose a project first')).toBeVisible()
		await chooseProject(page, 'Garden work')
		await page.getByLabel('Select all').check()
		await page.getByRole('button', {name: 'Add 3 calendars'}).click()

		await expect(page.getByText('3 calendars were added.')).toBeVisible()
		await expect(page.getByLabel('Personal')).toBeDisabled()
		await expect(page.getByText('Already in this project')).toHaveCount(3)
		const config = (name: string, importEvents = true) => ({
			account_id: accountId,
			config: {
				url: `${CALENDARS}${name}/`,
				username: 'alice',
				import_events: importEvents,
				import_tasks: true,
				...(importEvents ? {days_ahead: 30} : {}),
			},
			has_credential: true,
		})
		expect(await storedConfigs(1)).toEqual([config('personal'), config('birthdays'), config('chores')])

		await page.getByRole('combobox', {name: 'Import to project'}).fill('')
		await chooseProject(page, 'Household')
		await expect(page.getByText('Already in this project')).toHaveCount(0)
		await page.getByLabel('Birthdays').check()
		await page.getByLabel('Upcoming events').uncheck()
		await expect(page.getByLabel('Birthdays')).toBeDisabled()
		await page.getByLabel('Chores').check()
		await page.getByRole('button', {name: 'Add 1 calendar'}).click()
		await expect(page.getByText('1 calendar was added.')).toBeVisible()
		const [chores, ...others] = await storedConfigs(2)
		expect(others).toEqual([])
		expect(chores.config).toMatchObject({
			url: `${CALENDARS}chores/`,
			import_events: false,
			import_tasks: true,
		})

		await page.reload()
		await chooseProject(page, 'Garden work')
		await expect(page.getByText('Already in this project')).toHaveCount(3)
	})

	test('shows why the calendars can\'t be read', async ({authenticatedPage: page}) => {
		await gotoUserSettings(page, 'integrations')
		await page.getByRole('button', {name: 'Add CalDAV account'}).click()
		// Refused by the real server without connecting.
		await page.getByLabel('Server').fill('https://127.0.0.1:1')
		await page.getByLabel('Username').fill('alice')
		await page.getByLabel('Password').fill('e2e-password')
		await page.getByRole('button', {name: 'Save and choose calendars'}).click()

		await expect(page.getByText('private or local address')).toBeVisible()
		await expect(page.getByRole('button', {name: 'Add selected calendars'})).toHaveCount(0)
	})

	test('shows why the issues can\'t be read', async ({authenticatedPage: page}) => {
		await gotoUserSettings(page, 'integrations')
		await page.getByRole('button', {name: 'Add Gitea account'}).click()
		// Refused by the real server without connecting.
		await page.getByLabel('Server').fill('http://127.0.0.1:1')
		await page.getByLabel('Personal access token').fill('e2e-token')
		await page.getByRole('button', {name: 'Save and choose issues'}).click()

		await expect(page.getByText('private or local address')).toBeVisible()
	})

	test('renames and deletes an account', async ({authenticatedPage: page, currentUser, apiContext, userToken}) => {
		await IntegrationAccountFactory.create(1, {user_id: currentUser.id})
		await gotoUserSettings(page, 'integrations')
		const row = page.locator('table.table tbody tr')

		await row.getByRole('button', {name: 'Edit'}).click()
		await expect(page.getByLabel('Server')).toHaveCount(0)
		await page.getByLabel('Name').fill('Work')
		await page.getByRole('button', {name: 'Save'}).click()
		await expect(row).toContainText('Work (gitea.example.com)')

		await row.getByRole('button', {name: 'Delete'}).click()
		await page.locator('dialog[open]').filter({hasText: 'Delete this account'})
			.getByRole('button', {name: 'Do it!'}).click()
		await expect(row).toHaveCount(0)
		const response = await apiContext.get('/api/v2/user/integration-accounts', {
			headers: {Authorization: `Bearer ${userToken}`},
		})
		expect((await response.json()).items).toEqual([])
	})

	test('uses an account for a whole repository', async ({authenticatedPage: page, currentUser, apiContext, userToken}) => {
		await ProjectFactory.create(1, {
			id: 1,
			owner_id: currentUser.id,
		}, false)
		await IntegrationAccountFactory.create(1, {
			user_id: currentUser.id,
			title: 'Home',
		})
		await page.goto('/projects/1/settings/integrations')
		await page.getByRole('button', {name: 'Add Gitea repository'}).click()

		await expect(page.getByLabel('Access', {exact: true})).toHaveValue('1')
		await expect(page.getByLabel('Personal access token')).toHaveCount(0)
		await page.getByLabel('Repository').fill('https://other.example.com/me/garden')
		await page.getByLabel('Sync automatically').uncheck()
		await page.getByRole('button', {name: 'Save'}).click()
		await expect(page.getByText('This account is on another server')).toBeVisible()
		await page.getByLabel('Repository').fill(GARDEN)
		await page.getByRole('button', {name: 'Save'}).click()

		await expect(page.locator('table.table tbody tr')).toContainText(GARDEN)
		const response = await apiContext.get('/api/v2/projects/1/integrations', {
			headers: {Authorization: `Bearer ${userToken}`},
		})
		expect((await response.json()).items).toEqual([
			expect.objectContaining({
				account_id: 1,
				config: {repository: GARDEN},
				has_credential: true,
				only_selected: false,
			}),
		])
	})

	test('uses an account for a single calendar', async ({authenticatedPage: page, currentUser, apiContext, userToken}) => {
		await ProjectFactory.create(1, {
			id: 1,
			owner_id: currentUser.id,
		}, false)
		await IntegrationAccountFactory.create(1, {
			user_id: currentUser.id,
			provider: 'caldav',
			server: 'https://cloud.example.com/',
			username: 'alice',
		})
		await page.goto('/projects/1/settings/integrations')
		await page.getByRole('button', {name: 'Add CalDAV calendar'}).click()

		await expect(page.getByLabel('Access', {exact: true})).toHaveValue('1')
		await expect(page.getByLabel('Username')).toHaveCount(0)
		await expect(page.getByLabel('Password')).toHaveCount(0)
		await page.getByLabel('Calendar address').fill('https://other.example.org/alice/work')
		await page.getByLabel('Sync automatically').uncheck()
		await page.getByRole('button', {name: 'Save'}).click()
		await expect(page.getByText('This account is on another server than the calendar')).toBeVisible()
		await page.getByLabel('Calendar address').fill(`${CALENDARS}personal`)
		await page.getByRole('button', {name: 'Save'}).click()

		await expect(page.locator('table.table tbody tr')).toContainText('calendars/alice/personal')
		const response = await apiContext.get('/api/v2/projects/1/integrations', {
			headers: {Authorization: `Bearer ${userToken}`},
		})
		expect((await response.json()).items).toEqual([
			expect.objectContaining({
				account_id: 1,
				config: expect.objectContaining({
					url: `${CALENDARS}personal/`,
					username: 'alice',
				}),
				has_credential: true,
			}),
		])
	})

	test('asks for an own token to change an integration with the account of someone else', async ({authenticatedPage: page, currentUser}) => {
		await UserFactory.create(1, {
			id: 100,
			username: 'anna',
			name: '',
		}, false)
		await ProjectFactory.create(1, {
			id: 1,
			owner_id: currentUser.id,
		}, false)
		await IntegrationAccountFactory.create(1, {user_id: 100})
		await ProjectIntegrationFactory.create(1, {
			owner_id: 100,
			provider: 'gitea',
			config: JSON.stringify({repository: GARDEN}),
			encrypted_credential: '',
			account_id: 1,
		})
		await page.goto('/projects/1/settings/integrations')
		await page.locator('table.table tbody tr').getByRole('button', {name: 'Edit'}).click()
		await expect(page.getByLabel('Access', {exact: true}).locator('option:checked')).toHaveText('Account of anna')

		await page.getByLabel('Labels').fill('bug')
		await page.getByRole('button', {name: 'Save'}).click()

		await expect(page.getByLabel('Personal access token')).toHaveAttribute('aria-invalid', 'true')
		await expect(page.getByText('Enter your personal access token')).toBeVisible()
	})

	test('finds more issues from the settings of a project', async ({authenticatedPage: page, currentUser}) => {
		await ProjectFactory.create(1, {
			id: 1,
			title: 'Garden work',
			owner_id: currentUser.id,
		}, false)
		await IntegrationAccountFactory.create(1, {user_id: currentUser.id})
		await ProjectIntegrationFactory.create(1, {
			owner_id: currentUser.id,
			provider: 'gitea',
			config: JSON.stringify({repository: GARDEN}),
			encrypted_credential: '',
			account_id: 1,
			only_selected: true,
		})
		await fakeGitea(page)
		await page.goto('/projects/1/settings/integrations')
		const row = page.locator('table.table tbody tr')
		await expect(row).toContainText('Only selected issues')

		await row.getByRole('button', {name: 'Edit'}).click()
		await expect(page.getByLabel('Minutes between syncs')).toBeVisible()
		await expect(page.getByLabel('Repository')).toHaveCount(0)
		await expect(page.getByLabel('Labels')).toHaveCount(0)

		await row.getByRole('link', {name: 'Choose more'}).click()
		await expect(page).toHaveURL(/\/user\/settings\/integrations\/1\/issues\?project=1/)
		await expect(page.getByRole('combobox', {name: 'Import to project'})).toHaveValue('Garden work')
	})
})
