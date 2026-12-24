import {test, expect} from '../../support/fixtures'
import {LinkShareFactory} from '../../factories/link_sharing'
import {ProjectViewFactory} from '../../factories/project_view'
import {updateUserSettings} from '../../support/updateUserSettings'

const DEFAULT_VIEWS = ['Liste', 'Gantt', 'Tabelle', 'Kanban', 'Planer']

test('names a project\'s default views in the language of the user', async ({authenticatedPage: page, apiContext, userToken}) => {
	await updateUserSettings(apiContext, userToken, {language: 'de-DE'})
	// Not seeded: the api picks the titles of the default views.
	const created = await apiContext.post('/api/v2/projects', {
		headers: {Authorization: `Bearer ${userToken}`},
		data: {title: 'Zuhause'},
	})
	expect(created.ok()).toBe(true)
	const project = await created.json()
	await ProjectViewFactory.create(1, {id: 100, project_id: project.id, title: 'Meine Woche', view_kind: 100, position: 600}, false)
	await LinkShareFactory.create(1, {project_id: project.id})

	await page.goto(`/projects/${project.id}/settings/views`)
	const rows = page.locator('table tbody tr')
	await expect(rows.locator('td:nth-child(1)')).toHaveText([...DEFAULT_VIEWS, 'Meine Woche'])
	await expect(rows.locator('td:nth-child(2)')).toHaveText([...DEFAULT_VIEWS, 'Planer'])

	await page.goto(`/projects/${project.id}/settings/share`)
	await expect(page.getByRole('combobox', {name: 'Ansicht'}).locator('option')).toHaveText([...DEFAULT_VIEWS, 'Meine Woche'])
})
