import type {ProjectIntegration} from '@/client/generated'
import type {ProjectResponse} from '@/client/queries/projects'
import {PERMISSIONS} from '@/constants/permissions'
import {PRO_FEATURE} from '@/constants/proFeatures'
import {useAuthStore} from '@/stores/auth'
import {useConfigStore} from '@/stores/config'

// Has to match project_integrations_permissions.go.
export function useIntegrationPermissions() {
	const authStore = useAuthStore()
	const configStore = useConfigStore()

	function isCurrentUser(id: number | undefined): boolean {
		return id !== undefined && id === authStore.info?.id
	}

	function isProjectOwner(project: ProjectResponse): boolean {
		return isCurrentUser(project.owner?.id) ||
			Boolean(authStore.info?.is_admin) && configStore.isProFeatureEnabled(PRO_FEATURE.ADMIN_PANEL)
	}

	function canAddIntegrations(project: ProjectResponse): boolean {
		return project.max_permission !== PERMISSIONS.READ &&
			(isProjectOwner(project) || Boolean(project.allow_member_integrations))
	}

	function canChangeIntegration(project: ProjectResponse, integration: ProjectIntegration): boolean {
		return isProjectOwner(project) || isCurrentUser(integration.owner?.id)
	}

	return {
		isProjectOwner,
		canAddIntegrations,
		canChangeIntegration,
	}
}
