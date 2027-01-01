<script setup lang="ts">
import {computed, ref} from 'vue'
import {useQuery} from '@tanstack/vue-query'
import {useI18n} from 'vue-i18n'
import {
	useRoute,
	useRouter,
	type RouteLocationRaw,
} from 'vue-router'

import type {IntegrationAccount} from '@/client/generated'
import {
	integrationAccountsQuery,
	useDeleteIntegrationAccountMutation,
	type AccountProvider,
} from '@/client/queries/integrationAccounts'
import ErrorMessage from '@/components/misc/Error.vue'
import PaginationEmit from '@/components/misc/PaginationEmit.vue'
import IntegrationAccountForm from '@/components/user/IntegrationAccountForm.vue'
import {useClampedPage} from '@/composables/useClampedPage'
import {useTitle} from '@/composables/useTitle'
import {integrationAccountName} from '@/helpers/integrationRepository'
import {useConfigStore} from '@/stores/config'

defineOptions({name: 'UserSettingsIntegrations'})

const {t} = useI18n({useScope: 'global'})
useTitle(() => `${t('project.integrations.title')} - ${t('user.settings.title')}`)

const route = useRoute()
const router = useRouter()
const configStore = useConfigStore()

const PROVIDERS: AccountProvider[] = ['github', 'gitea', 'caldav']
const availableProviders = computed(() => PROVIDERS.filter(provider =>
	configStore.integration_providers?.includes(provider)))

const currentPage = ref(1)
const {data, isPending, isError, isPlaceholderData} = useQuery(computed(() => ({
	...integrationAccountsQuery(currentPage.value),
	meta: {handlesError: true},
})))
useClampedPage(currentPage, {
	data,
	isPlaceholderData,
})
const accounts = computed(() => data.value?.items ?? [])

const editing = ref<{provider: AccountProvider, account?: IntegrationAccount}>()
const accountToDelete = ref<IntegrationAccount>()
const deleteMutation = useDeleteIntegrationAccountMutation()

function chooseRoute(account: IntegrationAccount): RouteLocationRaw {
	return {
		name: account.provider === 'caldav'
			? 'user.settings.integrations.calendars'
			: 'user.settings.integrations.issues',
		params: {accountId: account.id},
		// Set when coming from the settings of a project.
		query: {project: route.query.project},
	}
}

function onSaved(account: IntegrationAccount) {
	const isNew = editing.value?.account === undefined
	editing.value = undefined
	if (isNew) {
		router.push(chooseRoute(account))
	}
}

function doDelete() {
	const id = accountToDelete.value?.id
	if (id !== undefined) {
		deleteMutation.mutate(id)
	}
	accountToDelete.value = undefined
}
</script>

<template>
	<Card
		:title="$t('project.integrations.title')"
		:loading="isPending || isPlaceholderData"
	>
		<p class="mbe-4">
			{{ $t('user.settings.integrations.description') }}
		</p>

		<ErrorMessage v-if="isError" />

		<IntegrationAccountForm
			v-if="editing"
			:key="editing.account?.id ?? editing.provider"
			:provider="editing.provider"
			:account="editing.account"
			class="mbe-4"
			@saved="onSaved"
			@cancel="editing = undefined"
		/>
		<div
			v-else-if="!isPending"
			class="create-buttons mbe-4"
		>
			<XButton
				v-for="provider in availableProviders"
				:key="provider"
				icon="plus"
				@click="editing = {provider}"
			>
				{{ $t(`user.settings.integrations.${provider}.create`) }}
			</XButton>
		</div>

		<div
			v-if="accounts.length > 0"
			class="has-horizontal-overflow"
		>
			<table class="table has-actions is-fullwidth">
				<thead>
					<tr>
						<th>{{ $t('user.settings.integrations.account') }}</th>
						<th />
					</tr>
				</thead>
				<tbody>
					<tr
						v-for="account in accounts"
						:key="account.id"
					>
						<td class="name">
							{{ integrationAccountName(account) }}
						</td>
						<td class="actions">
							<div class="buttons-wrapper">
								<XButton :to="chooseRoute(account)">
									{{ $t(account.provider === 'caldav'
										? 'user.settings.integrations.caldav.choose'
										: 'user.settings.integrations.chooseIssues') }}
								</XButton>
								<XButton
									v-tooltip="$t('menu.edit')"
									variant="secondary"
									icon="pen"
									:aria-label="$t('menu.edit')"
									@click="editing = {
										provider: account.provider as AccountProvider,
										account,
									}"
								/>
								<XButton
									v-tooltip="$t('misc.delete')"
									danger
									icon="trash-alt"
									:aria-label="$t('misc.delete')"
									@click="accountToDelete = account"
								/>
							</div>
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
			:enabled="accountToDelete !== undefined"
			@close="accountToDelete = undefined"
			@submit="doDelete()"
		>
			<template #header>
				<span>{{ $t('user.settings.integrations.delete') }}</span>
			</template>

			<template #text>
				<p>{{ $t('user.settings.integrations.deleteText') }}</p>
			</template>
		</Modal>
	</Card>
</template>

<style lang="scss" scoped>
.create-buttons {
	display: flex;
	flex-wrap: wrap;
	gap: .5rem;
}

.name {
	min-inline-size: 8rem;
	overflow-wrap: anywhere;
}

.buttons-wrapper {
	display: flex;
	flex-wrap: wrap;
	justify-content: flex-end;
	gap: .5rem;
}
</style>
