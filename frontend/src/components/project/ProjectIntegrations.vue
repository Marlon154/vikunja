<script setup lang="ts">
import {computed, ref, watch} from 'vue'
import {useQuery} from '@tanstack/vue-query'

import type {ProjectIntegration} from '@/client/generated'
import {
	isSyncPending,
	projectIntegrationsQuery,
	useDeleteProjectIntegrationMutation,
	useProjectIntegrationSyncedMutation,
	useSyncProjectIntegrationMutation,
	type CaldavConfig,
	type IntegrationProvider,
	type IssuesConfig,
} from '@/client/queries/projectIntegrations'
import BaseButton from '@/components/base/BaseButton.vue'
import PaginationEmit from '@/components/misc/PaginationEmit.vue'
import TimeDisplay from '@/components/misc/TimeDisplay.vue'
import User from '@/components/misc/User.vue'
import ProjectIntegrationForm from '@/components/project/ProjectIntegrationForm.vue'
import {useClampedPage} from '@/composables/useClampedPage'
import {useDelayedLoading} from '@/composables/useDelayedLoading'
import {integrationErrorText} from '@/helpers/integrationErrorText'
import {useAuthStore} from '@/stores/auth'
import {useConfigStore} from '@/stores/config'

const props = defineProps<{projectId: number}>()

defineOptions({name: 'ProjectIntegrations'})

const configStore = useConfigStore()
const authStore = useAuthStore()

const CREATE_BUTTONS: {provider: IntegrationProvider, label: string}[] = [
	{
		provider: 'github',
		label: 'project.integrations.create',
	},
	{
		provider: 'gitea',
		label: 'project.integrations.gitea.create',
	},
	{
		provider: 'outlook',
		label: 'project.integrations.outlook.create',
	},
	{
		provider: 'caldav',
		label: 'project.integrations.caldav.create',
	},
]
const createButtons = computed(() => CREATE_BUTTONS.filter(({provider}) =>
	configStore.integration_providers?.includes(provider)))
const hasIssueProviders = computed(() => createButtons.value.some(({provider}) => ['github', 'gitea'].includes(provider)))
const hasCaldav = computed(() => createButtons.value.some(({provider}) => provider === 'caldav'))

const currentPage = ref(1)
const {data, isPending, isPlaceholderData} = useQuery(computed(() =>
	projectIntegrationsQuery(props.projectId, currentPage.value)))
useClampedPage(currentPage, {
	data,
	isPlaceholderData,
})
const loading = useDelayedLoading(() => isPending.value || isPlaceholderData.value)
const integrations = computed(() => data.value?.items ?? [])

const syncMutation = useSyncProjectIntegrationMutation()
const deleteMutation = useDeleteProjectIntegrationMutation()
const syncedMutation = useProjectIntegrationSyncedMutation()

// Shows the imported tasks in the project behind this dialog.
watch(integrations, (current, previous) => {
	const lastSuccess = new Map(previous.map(integration => [integration.id, integration.last_success_at]))
	if (current.some(({id, last_success_at}) => lastSuccess.has(id) && lastSuccess.get(id) !== last_success_at)) {
		syncedMutation.mutate(undefined)
	}
})

const editing = ref<{provider: IntegrationProvider, integration?: ProjectIntegration}>()
const integrationToDelete = ref<ProjectIntegration>()

function repositoryOf(integration: ProjectIntegration): string {
	return (integration.config as IssuesConfig).repository
}

function repositoryUrl(integration: ProjectIntegration): string {
	const repository = repositoryOf(integration)
	return repository.includes('://') ? repository : `https://github.com/${repository}`
}

function calendarOf(integration: ProjectIntegration): string {
	return (integration.config as CaldavConfig).url.replace(/^https?:\/\//, '')
}

// Only the owner has access to the account.
function canChooseIssues({only_selected, account_id, owner}: ProjectIntegration): boolean {
	return Boolean(only_selected && account_id) && owner?.id === authStore.info?.id
}

function sync(integration: ProjectIntegration) {
	if (integration.id === undefined || syncMutation.isPending.value) {
		return
	}
	syncMutation.mutate({
		projectId: props.projectId,
		id: integration.id,
	})
}

function doDelete() {
	const id = integrationToDelete.value?.id
	if (id !== undefined) {
		deleteMutation.mutate({
			projectId: props.projectId,
			id,
		})
	}
	integrationToDelete.value = undefined
}
</script>

<template>
	<div
		class="loader-container"
		:class="{'is-loading': loading}"
	>
		<p class="mbe-4">
			{{ $t('project.integrations.description') }}
		</p>
		<p
			v-if="hasIssueProviders"
			class="mbe-4"
		>
			<BaseButton
				:to="{
					name: 'user.settings.integrations',
					query: {project: projectId},
				}"
			>
				{{ $t('project.integrations.chooseIssues') }}
			</BaseButton>
		</p>
		<p
			v-if="hasCaldav"
			class="mbe-4"
		>
			<BaseButton
				:to="{
					name: 'user.settings.integrations',
					query: {project: projectId},
				}"
			>
				{{ $t('project.integrations.caldav.chooseCalendars') }}
			</BaseButton>
		</p>

		<ProjectIntegrationForm
			v-if="editing"
			:key="editing.integration?.id ?? editing.provider"
			:project-id="projectId"
			:provider="editing.provider"
			:integration="editing.integration"
			class="mbe-4"
			@saved="editing = undefined"
			@cancel="editing = undefined"
		/>
		<div
			v-else-if="!isPending"
			class="create-buttons mbe-4"
		>
			<XButton
				v-for="{provider, label} in createButtons"
				:key="provider"
				icon="plus"
				@click="editing = {provider}"
			>
				{{ $t(label) }}
			</XButton>
		</div>

		<div
			v-if="integrations.length > 0"
			class="has-horizontal-overflow"
		>
			<table class="table has-actions is-striped is-fullwidth">
				<thead>
					<tr>
						<th>{{ $t('project.integrations.source') }}</th>
						<th>{{ $t('admin.users.status') }}</th>
						<th>{{ $t('admin.projects.ownerLabel') }}</th>
						<th />
					</tr>
				</thead>
				<tbody>
					<tr
						v-for="integration in integrations"
						:key="integration.id"
					>
						<td class="source">
							<template v-if="integration.provider === 'outlook'">
								{{ $t('project.integrations.outlook.name') }}
							</template>
							<template v-else-if="integration.provider === 'caldav'">
								{{ calendarOf(integration) }}
							</template>
							<BaseButton
								v-else
								:href="repositoryUrl(integration)"
							>
								{{ repositoryOf(integration) }}
							</BaseButton>
							<p
								v-if="integration.only_selected"
								class="help"
							>
								{{ $t('project.integrations.onlySelected') }}
								<BaseButton
									v-if="canChooseIssues(integration)"
									:to="{
										name: 'user.settings.integrations.issues',
										params: {accountId: integration.account_id},
										query: {project: projectId},
									}"
								>
									{{ $t('project.integrations.chooseMore') }}
								</BaseButton>
							</p>
						</td>
						<td>
							<template v-if="integration.disabled">
								{{ $t('project.integrations.status.disabled') }}
							</template>
							<template v-else-if="isSyncPending(integration)">
								{{ $t('project.integrations.status.syncing') }}
							</template>
							<template v-else-if="integration.last_error">
								<span class="has-text-danger">{{ integrationErrorText(integration.provider, integration.last_error) }}</span>
								<i18n-t
									v-if="integration.next_sync_at"
									keypath="project.integrations.status.nextTry"
									tag="p"
									class="help"
									scope="global"
								>
									<TimeDisplay
										:date="integration.next_sync_at"
										mode="relative"
									/>
								</i18n-t>
							</template>
							<i18n-t
								v-else-if="integration.last_success_at"
								keypath="project.integrations.status.synced"
								tag="span"
								scope="global"
							>
								<TimeDisplay
									:date="integration.last_success_at"
									mode="relative"
								/>
							</i18n-t>
						</td>
						<td>
							<User
								:avatar-size="25"
								:user="integration.owner ?? {}"
							/>
						</td>
						<td class="actions">
							<XButton
								v-if="!integration.disabled"
								v-tooltip="$t('project.integrations.syncNow')"
								variant="secondary"
								icon="redo"
								:aria-label="$t('project.integrations.syncNow')"
								@click="sync(integration)"
							/>
							<XButton
								v-tooltip="$t('menu.edit')"
								variant="secondary"
								icon="pen"
								:aria-label="$t('menu.edit')"
								@click="editing = {
									provider: integration.provider as IntegrationProvider,
									integration,
								}"
							/>
							<XButton
								v-tooltip="$t('misc.delete')"
								danger
								icon="trash-alt"
								:aria-label="$t('misc.delete')"
								@click="integrationToDelete = integration"
							/>
						</td>
					</tr>
				</tbody>
			</table>
		</div>
		<PaginationEmit
			:total-pages="data?.total_pages ?? 0"
			:current-page="currentPage"
			@pageChanged="currentPage = $event"
		/>

		<Modal
			:enabled="integrationToDelete !== undefined"
			@close="integrationToDelete = undefined"
			@submit="doDelete()"
		>
			<template #header>
				<span>{{ $t('project.integrations.delete') }}</span>
			</template>

			<template #text>
				<p>{{ $t('project.integrations.deleteText') }}</p>
			</template>
		</Modal>
	</div>
</template>

<style lang="scss" scoped>
.create-buttons {
	display: flex;
	flex-wrap: wrap;
	gap: .5rem;
}

.source {
	min-inline-size: 10rem;
	overflow-wrap: anywhere;
}

.actions {
	white-space: nowrap;

	:deep(.button + .button) {
		margin-inline-start: .5rem;
	}
}
</style>
