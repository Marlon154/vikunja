import {beforeEach, describe, expect, it, vi} from 'vitest'
import {createPinia, setActivePinia} from 'pinia'

import type {ProjectIntegration} from '@/client/generated'
import type {ProjectResponse} from '@/client/queries/projects'
import {PERMISSIONS} from '@/constants/permissions'
import {PRO_FEATURE} from '@/constants/proFeatures'
import {useConfigStore} from '@/stores/config'
import {useIntegrationPermissions} from './useIntegrationPermissions'

const auth = vi.hoisted(() => ({info: null as {id: number, is_admin?: boolean} | null}))
vi.mock('@/stores/auth', () => ({useAuthStore: () => auth}))

const ME = 1
const SOMEONE_ELSE = 2

function project(overrides: Partial<ProjectResponse>): ProjectResponse {
	return {
		id: 1,
		title: 'Garden',
		description: '',
		hex_color: '',
		identifier: '',
		is_archived: false,
		is_favorite: false,
		parent_project_id: 0,
		position: 0,
		views: [],
		owner: {id: SOMEONE_ELSE},
		max_permission: PERMISSIONS.READ_WRITE,
		allow_member_integrations: false,
		...overrides,
	} as ProjectResponse
}

const integrationOf = (id: number) => ({owner: {id}}) as ProjectIntegration

describe('useIntegrationPermissions', () => {
	beforeEach(() => {
		setActivePinia(createPinia())
		auth.info = {id: ME}
	})

	it.each([
		['the owner', {owner: {id: ME}, max_permission: PERMISSIONS.ADMIN}, true],
		['a project admin', {max_permission: PERMISSIONS.ADMIN}, false],
		['a member', {}, false],
		['a member if allowed', {allow_member_integrations: true}, true],
		['a reader if members are allowed', {
			allow_member_integrations: true,
			max_permission: PERMISSIONS.READ,
		}, false],
		['someone with an unknown owner', {owner: undefined}, false],
	])('tells whether %s can add integrations', (_who, overrides, expected) => {
		expect(useIntegrationPermissions().canAddIntegrations(project(overrides as Partial<ProjectResponse>))).toBe(expected)
	})

	it('leaves integrations of others to the owner of the project', () => {
		const {canChangeIntegration} = useIntegrationPermissions()
		const allowed = project({allow_member_integrations: true})

		expect(canChangeIntegration(allowed, integrationOf(ME))).toBe(true)
		expect(canChangeIntegration(allowed, integrationOf(SOMEONE_ELSE))).toBe(false)
		expect(canChangeIntegration(project({owner: {id: ME}} as Partial<ProjectResponse>), integrationOf(SOMEONE_ELSE))).toBe(true)
	})

	it('knows nobody before the user is loaded', () => {
		auth.info = null
		const {isProjectOwner} = useIntegrationPermissions()

		expect(isProjectOwner(project({owner: undefined}))).toBe(false)
	})

	it('treats instance admins as owners', () => {
		auth.info = {
			id: ME,
			is_admin: true,
		}
		const {canAddIntegrations} = useIntegrationPermissions()
		expect(canAddIntegrations(project({max_permission: PERMISSIONS.ADMIN}))).toBe(false)

		useConfigStore().enabled_pro_features = [PRO_FEATURE.ADMIN_PANEL]
		expect(canAddIntegrations(project({max_permission: PERMISSIONS.ADMIN}))).toBe(true)
	})
})
