import {computed, ref, toValue, watch, type MaybeRefOrGetter} from 'vue'
import {useQuery} from '@tanstack/vue-query'
import {useRoute} from 'vue-router'

import {allIntegrationAccountsQuery} from '@/client/queries/integrationAccounts'
import type {ProjectResponse} from '@/client/queries/projects'
import {useIntegrationPermissions} from '@/composables/useIntegrationPermissions'
import {useProjects} from '@/composables/useProjects'

// The account of a page to choose what to import from, and the project to import to.
export function useIntegrationImport(accountId: MaybeRefOrGetter<number>) {
	const route = useRoute()
	const projects = useProjects()
	const {canAddIntegrations} = useIntegrationPermissions()

	const accountsQuery = useQuery({
		...allIntegrationAccountsQuery(),
		meta: {handlesError: true},
	})
	const account = computed(() => accountsQuery.data.value?.find(({id}) => id === toValue(accountId)))
	// A new account is missing until the list was loaded again.
	const isMissing = computed(() =>
		accountsQuery.isSuccess.value && !accountsQuery.isFetching.value && account.value === undefined)

	// Set when coming from the settings of a project.
	const project = ref<ProjectResponse | null>(null)
	watch(() => {
		const preset = projects.projects[Number(route.query.project)]
		return preset && canAddIntegrations(preset) ? preset : null
	}, preset => {
		project.value ??= preset
	}, {immediate: true})

	return {
		accountsQuery,
		account,
		isMissing,
		project,
		canImportTo: canAddIntegrations,
	}
}
