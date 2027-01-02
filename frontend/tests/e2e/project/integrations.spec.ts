import type {APIRequestContext} from '@playwright/test'
import {test, expect} from '../../support/fixtures'
import {ProjectFactory} from '../../factories/project'
import {ProjectIntegrationFactory} from '../../factories/projectIntegration'
import {UserFactory} from '../../factories/user'
import {UserProjectFactory} from '../../factories/users_project'

async function storedIntegrations(apiContext: APIRequestContext, userToken: string) {
	const response = await apiContext.get('/api/v2/projects/1/integrations', {
		headers: {Authorization: `Bearer ${userToken}`},
	})
	return (await response.json()).items
}

test.describe('Project integrations', () => {
	test.beforeEach(async ({currentUser}) => {
		await ProjectFactory.create(1, {
			id: 1,
			owner_id: currentUser.id,
		}, false)
	})

	test('creates, edits and deletes an integration', async ({authenticatedPage: page, apiContext, userToken}) => {
		await page.goto('/projects/1/settings/integrations')
		await page.getByRole('button', {name: 'Add GitHub repository'}).click()

		await page.getByLabel('Repository').fill('https://gitlab.com/owner/repo')
		await page.getByLabel('Personal access token').fill('e2e-token')
		await page.getByLabel('Labels').fill('bug, help wanted')
		// Keeps the server from contacting GitHub.
		await page.getByLabel('Sync automatically').uncheck()
		await page.getByRole('button', {name: 'Save'}).click()
		await expect(page.getByText('Enter a GitHub repository like owner/name')).toBeVisible()

		await page.getByLabel('Repository').fill('https://github.com/owner/repo/issues')
		await page.getByRole('button', {name: 'Save'}).click()

		const row = page.locator('table.table tbody tr')
		await expect(row).toContainText('owner/repo')
		await expect(row).toContainText('Turned off')
		expect(await storedIntegrations(apiContext, userToken)).toEqual([
			expect.objectContaining({
				config: {
					repository: 'owner/repo',
					labels: ['bug', 'help wanted'],
				},
				disabled: true,
				has_credential: true,
			}),
		])

		await page.reload()
		await row.getByRole('button', {name: 'Edit'}).click()
		await expect(page.getByLabel('Labels')).toHaveValue('bug, help wanted')
		await expect(page.getByLabel('Personal access token')).toHaveValue('')
		await page.getByLabel('Labels').fill('')
		await page.getByLabel('Minutes between syncs').fill('30')
		await page.getByRole('button', {name: 'Save'}).click()
		await expect(page.getByLabel('Labels')).toHaveCount(0)
		expect(await storedIntegrations(apiContext, userToken)).toEqual([
			expect.objectContaining({
				config: {repository: 'owner/repo'},
				poll_interval_minutes: 30,
				has_credential: true,
			}),
		])

		await row.getByRole('button', {name: 'Delete'}).click()
		await page.locator('dialog[open]').filter({hasText: 'Delete this integration'})
			.getByRole('button', {name: 'Do it!'}).click()
		await expect(row).toHaveCount(0)
		await page.reload()
		await expect(page.getByRole('button', {name: 'Add GitHub repository'})).toBeVisible()
		await expect(row).toHaveCount(0)
	})

	test('creates and edits a Gitea integration', async ({authenticatedPage: page, apiContext, userToken}) => {
		await page.goto('/projects/1/settings/integrations')
		await page.getByRole('button', {name: 'Add Gitea repository'}).click()

		await page.getByLabel('Repository').fill('owner/repo')
		await page.getByLabel('Personal access token').fill('e2e-token')
		// Keeps the server from contacting the host.
		await page.getByLabel('Sync automatically').uncheck()
		await page.getByRole('button', {name: 'Save'}).click()
		await expect(page.getByText('Enter the full URL of the repository')).toBeVisible()

		await page.getByLabel('Repository').fill('http://gitea.example.com:3000/owner/repo/issues')
		await page.getByRole('button', {name: 'Save'}).click()

		const row = page.locator('table.table tbody tr')
		await expect(row.getByRole('link', {name: 'owner/repo'}))
			.toHaveAttribute('href', 'http://gitea.example.com:3000/owner/repo')

		await row.getByRole('button', {name: 'Edit'}).click()
		await expect(page.getByText('Create one in Gitea')).toBeVisible()
		await page.getByLabel('Labels').fill('bug')
		await page.getByRole('button', {name: 'Save'}).click()
		await expect(page.getByLabel('Labels')).toHaveCount(0)
		expect(await storedIntegrations(apiContext, userToken)).toEqual([
			expect.objectContaining({
				provider: 'gitea',
				config: {
					repository: 'http://gitea.example.com:3000/owner/repo',
					labels: ['bug'],
				},
				has_credential: true,
			}),
		])
	})

	test('explains that a private Gitea server is blocked', async ({authenticatedPage: page, currentUser}) => {
		await ProjectIntegrationFactory.create(1, {
			owner_id: currentUser.id,
			provider: 'gitea',
			config: JSON.stringify({repository: 'http://gitea:3000/owner/repo'}),
			last_error: 'host_not_allowed',
		})

		await page.goto('/projects/1/settings/integrations')

		await expect(page.locator('table.table tbody tr')).toContainText('private or local address')
	})

	test('shows why a sync failed and starts a new one', async ({authenticatedPage: page, currentUser, apiContext, userToken}) => {
		await ProjectIntegrationFactory.create(1, {
			owner_id: currentUser.id,
			last_error: 'auth_failed',
			next_sync_at: null,
		})

		await page.goto('/projects/1/settings/integrations')
		const row = page.locator('table.table tbody tr')
		await expect(row).toContainText('GitHub rejected the token')

		await row.getByRole('button', {name: 'Sync now'}).click()

		await expect(row).toContainText('Syncing')
		const [stored] = await storedIntegrations(apiContext, userToken)
		expect(new Date(stored.next_sync_at).getTime()).toBeLessThanOrEqual(Date.now())
	})

	test('adds an Outlook calendar by signing in to Microsoft', async ({authenticatedPage: page, apiContext, userToken}) => {
		// The sign-in page itself. Going there is all this test can check without a Microsoft account.
		await page.route('https://login.microsoftonline.com/**', route => route.fulfill({
			contentType: 'text/html',
			body: '<h1>Microsoft</h1>',
		}))
		await page.goto('/projects/1/settings/integrations')
		await page.getByRole('button', {name: 'Add Outlook calendar'}).click()
		await page.getByLabel('Days to import').fill('14')
		await page.getByRole('button', {name: 'Save and sign in to Microsoft'}).click()

		await expect(page.getByRole('heading', {name: 'Microsoft'})).toBeVisible()
		const signIn = new URL(page.url())
		expect(signIn.searchParams.get('scope')).toBe('offline_access Calendars.ReadBasic')
		expect(signIn.searchParams.get('redirect_uri')).toMatch(/\/integrations\/outlook\/callback$/)
		expect(signIn.searchParams.get('state')).toBeTruthy()
		expect(await storedIntegrations(apiContext, userToken)).toEqual([
			expect.objectContaining({
				provider: 'outlook',
				config: {days_ahead: 14},
				has_credential: false,
			}),
		])

		await page.goto('/projects/1/settings/integrations')
		await expect(page.locator('table.table tbody tr')).toContainText('Outlook calendar')
	})

	test('explains why an Outlook calendar was not connected', async ({authenticatedPage: page}) => {
		await page.goto('/integrations/outlook/callback?error=access_denied&state=unknown')
		await expect(page.getByText('Microsoft did not grant access')).toBeVisible()

		await page.goto('/integrations/outlook/callback?code=stolen&state=unknown')
		await expect(page.getByText('This sign-in expired or was started by someone else')).toBeVisible()
	})

	test('creates and edits a CalDAV integration', async ({authenticatedPage: page, apiContext, userToken}) => {
		await page.goto('/projects/1/settings/integrations')
		await page.getByRole('button', {name: 'Add CalDAV calendar'}).click()
		await page.getByLabel('Calendar address').fill('http://dav.example.com/alice/work')
		await page.getByLabel('Username').fill('alice')
		await page.getByLabel('Password').fill('e2e-password')
		await page.getByLabel('Open tasks').uncheck()
		await page.getByLabel('Days to import events for').fill('14')
		// Keeps the server from contacting the calendar.
		await page.getByLabel('Sync automatically').uncheck()
		await page.getByRole('button', {name: 'Save'}).click()
		await expect(page.getByText('Enter the full address, starting with https://')).toBeVisible()

		// Past the check of the browser, to see what the server says.
		await page.getByLabel('Days to import events for').fill('91')
		await page.getByLabel('Calendar address').fill('https://dav.example.com/alice/work')
		await page.getByLabel('Calendar address').evaluate((input: HTMLInputElement) => {
			input.form!.noValidate = true
		})
		await page.getByRole('button', {name: 'Save'}).click()
		await expect(page.getByText('Enter a number from 1 to 90.')).toBeVisible()
		await page.getByLabel('Days to import events for').fill('14')
		await page.getByRole('button', {name: 'Save'}).click()

		const row = page.locator('table.table tbody tr')
		await expect(row).toContainText('dav.example.com/alice/work/')
		expect(await storedIntegrations(apiContext, userToken)).toEqual([
			expect.objectContaining({
				provider: 'caldav',
				config: {
					url: 'https://dav.example.com/alice/work/',
					username: 'alice',
					import_events: true,
					import_tasks: false,
					days_ahead: 14,
				},
				has_credential: true,
			}),
		])

		await page.reload()
		await row.getByRole('button', {name: 'Edit'}).click()
		await expect(page.getByLabel('Open tasks')).not.toBeChecked()
		await expect(page.getByLabel('Password')).toHaveValue('')
		await page.getByLabel('Upcoming events').uncheck()
		await expect(page.getByLabel('Days to import events for')).toHaveCount(0)
		await page.getByRole('button', {name: 'Save'}).click()
		await expect(page.getByText('Choose tasks, events or both')).toBeVisible()

		await page.getByLabel('Open tasks').check()
		await page.getByRole('button', {name: 'Save'}).click()
		await expect(page.getByLabel('Calendar address')).toHaveCount(0)
		const [stored] = await storedIntegrations(apiContext, userToken)
		expect(stored.config).toEqual(expect.objectContaining({
			import_events: false,
			import_tasks: true,
		}))
		expect(stored.has_credential).toBe(true)
	})

	test('asks for the password again when the server changes', async ({authenticatedPage: page, currentUser, apiContext, userToken}) => {
		await ProjectIntegrationFactory.create(1, {
			owner_id: currentUser.id,
			provider: 'caldav',
			config: JSON.stringify({
				url: 'https://dav.example.com/alice/work/',
				username: 'alice',
				import_events: true,
				import_tasks: true,
				days_ahead: 30,
			}),
		})
		const url = async () => (await storedIntegrations(apiContext, userToken))[0].config.url
		await page.goto('/projects/1/settings/integrations')
		const row = page.locator('table.table tbody tr')
		await row.getByRole('button', {name: 'Edit'}).click()
		// Keeps the server from contacting the calendar.
		await page.getByLabel('Sync automatically').uncheck()

		await page.getByLabel('Calendar address').fill('https://dav.example.org/alice/work/')
		await page.getByRole('button', {name: 'Save'}).click()
		await expect(page.getByText('Enter the password for this server')).toBeVisible()
		expect(await url()).toBe('https://dav.example.com/alice/work/')

		await page.getByLabel('Calendar address').fill('https://dav.example.com/alice/home/')
		await page.getByRole('button', {name: 'Save'}).click()
		await expect(row).toContainText('dav.example.com/alice/home/')
		expect(await url()).toBe('https://dav.example.com/alice/home/')

		await row.getByRole('button', {name: 'Edit'}).click()
		await page.getByLabel('Calendar address').fill('https://dav.example.org/alice/work/')
		await page.getByLabel('Password').fill('e2e-password')
		await page.getByRole('button', {name: 'Save'}).click()
		await expect(row).toContainText('dav.example.org/alice/work/')
		expect(await url()).toBe('https://dav.example.org/alice/work/')
	})

	test('explains errors of a CalDAV server', async ({authenticatedPage: page, currentUser}) => {
		await ProjectIntegrationFactory.create(1, {
			owner_id: currentUser.id,
			provider: 'caldav',
			config: JSON.stringify({
				url: 'https://dav.example.com/alice/work/',
				username: 'alice',
				import_events: true,
				import_tasks: true,
				days_ahead: 30,
			}),
			last_error: 'auth_failed',
			next_sync_at: null,
		})

		await page.goto('/projects/1/settings/integrations')

		await expect(page.locator('table.table tbody tr'))
			.toContainText('The server rejected the username or password')
	})

	test('lets only the project owner manage integrations unless they allow others to', async ({authenticatedPage: page, currentUser, apiContext, userToken}) => {
		await UserFactory.create(1, {
			id: 100,
			username: 'anna',
			name: '',
		}, false)
		// Anna's project, shared with the user.
		await ProjectFactory.create(1, {
			id: 2,
			title: 'Garden of Anna',
			owner_id: 100,
		}, false)
		await UserProjectFactory.create(1, {
			project_id: 2,
			user_id: currentUser.id,
			permission: 2,
		})
		await ProjectIntegrationFactory.create(1, {
			id: 1,
			project_id: 2,
			owner_id: 100,
			config: JSON.stringify({repository: 'anna/garden'}),
		})
		await ProjectIntegrationFactory.create(1, {
			id: 2,
			project_id: 2,
			owner_id: currentUser.id,
			config: JSON.stringify({repository: 'me/garden'}),
		}, false)

		await page.goto('/projects/2/settings/integrations')
		const ofAnna = page.locator('table.table tbody tr', {hasText: 'anna/garden'})
		const own = page.locator('table.table tbody tr', {hasText: 'me/garden'})
		await expect(page.getByText('Only anna can add integrations to this project.')).toBeVisible()
		await expect(page.getByRole('button', {name: 'Add GitHub repository'})).toHaveCount(0)
		await expect(page.getByText('Everyone with write access can add')).toHaveCount(0)
		await expect(ofAnna).toBeVisible()
		await expect(ofAnna.getByRole('button')).toHaveCount(0)

		await own.getByRole('button', {name: 'Edit'}).click()
		await expect(page.getByText('You can only turn off or delete this integration')).toBeVisible()
		await expect(page.getByLabel('Repository')).toHaveCount(0)
		await page.getByLabel('Sync automatically').uncheck()
		await page.getByRole('button', {name: 'Save'}).click()
		await expect(own).toContainText('Turned off')
		await expect(own.getByRole('button', {name: 'Edit'})).toHaveCount(0)
		await expect(own.getByRole('button', {name: 'Delete'})).toBeVisible()

		const response = await apiContext.post('/api/v2/projects/2/integrations', {
			headers: {Authorization: `Bearer ${userToken}`},
			data: {
				provider: 'github',
				config: {repository: 'me/other'},
				credential: 'token',
			},
		})
		expect(response.status()).toBe(403)
	})

	test('lets the project owner allow others to add integrations', async ({authenticatedPage: page, apiContext, userToken}) => {
		await UserFactory.create(1, {
			id: 100,
			username: 'anna',
			name: '',
		}, false)
		await UserProjectFactory.create(1, {
			project_id: 1,
			user_id: 100,
			permission: 1,
		})
		await ProjectIntegrationFactory.create(1, {
			owner_id: 100,
			disabled: true,
		})
		await page.goto('/projects/1/settings/integrations')
		const allow = page.getByLabel('Everyone with write access can add their own integrations')
		await expect(allow).not.toBeChecked()
		await allow.check()
		const isAllowed = async () => {
			const response = await apiContext.get('/api/v2/projects/1', {
				headers: {Authorization: `Bearer ${userToken}`},
			})
			return (await response.json()).allow_member_integrations
		}
		await expect.poll(isAllowed).toBe(true)
		await page.reload()
		await expect(allow).toBeChecked()

		await page.locator('table.table tbody tr').getByRole('button', {name: 'Edit'}).click()
		await page.getByLabel('Sync automatically').check()
		await page.getByRole('button', {name: 'Save'}).click()
		await expect(page.getByText('This integration uses the access of anna, so only they can turn it on again.')).toBeVisible()
	})

	test('is linked in the project menu', async ({authenticatedPage: page}) => {
		await page.goto('/projects/1')
		await page.locator('.project-title-dropdown .project-title-button').click()
		await page.getByRole('link', {name: 'Integrations'}).click()

		await expect(page).toHaveURL(/\/projects\/1\/settings\/integrations/)
	})
})
