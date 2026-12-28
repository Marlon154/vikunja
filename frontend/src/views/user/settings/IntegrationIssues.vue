<script setup lang="ts">
import {computed, onBeforeUnmount, ref, watch} from 'vue'
import {useQuery} from '@tanstack/vue-query'
import {watchDebounced} from '@vueuse/core'
import {useI18n} from 'vue-i18n'
import {useRoute, useRouter} from 'vue-router'

import type {IntegrationIssue} from '@/client/generated'
import {
	allIntegrationAccountsQuery,
	integrationIssuesQuery,
	integrationRepositoriesQuery,
	useImportIntegrationIssuesMutation,
	type IntegrationIssueFilter,
} from '@/client/queries/integrationAccounts'
import type {ProjectResponse} from '@/client/queries/projects'
import {isRequestContextAbort} from '@/client/requestContext'
import BaseButton from '@/components/base/BaseButton.vue'
import FormCheckbox from '@/components/input/FormCheckbox.vue'
import FormField from '@/components/input/FormField.vue'
import Message from '@/components/misc/Message.vue'
import PaginationEmit from '@/components/misc/PaginationEmit.vue'
import TimeDisplay from '@/components/misc/TimeDisplay.vue'
import ProjectSearch from '@/components/tasks/partials/ProjectSearch.vue'
import {useClampedPage} from '@/composables/useClampedPage'
import {useDelayedLoading} from '@/composables/useDelayedLoading'
import {useProjects} from '@/composables/useProjects'
import {useTitle} from '@/composables/useTitle'
import {PERMISSIONS} from '@/constants/permissions'
import {integrationErrorText} from '@/helpers/integrationErrorText'
import {
	integrationAccountName,
	repositoryFilter,
	shortRepositoryName,
} from '@/helpers/integrationRepository'
import {
	parseValidationErrors,
	type ValidationError,
} from '@/helpers/parseValidationErrors'
import {error, getErrorText, success} from '@/message'

const props = defineProps<{accountId: number}>()

defineOptions({name: 'UserSettingsIntegrationIssues'})

// The API refuses more.
const MAX_IMPORT = 100
const INVALID_DATA = 2002
const REQUEST_FAILED = 20006

const {t} = useI18n({useScope: 'global'})
useTitle(() => `${t('user.settings.integrations.chooseIssues')} - ${t('user.settings.title')}`)

const route = useRoute()
const router = useRouter()
const projects = useProjects()

const accountsQuery = useQuery({
	...allIntegrationAccountsQuery(),
	meta: {handlesError: true},
})
const account = computed(() => accountsQuery.data.value?.find(({id}) => id === props.accountId))
// A new account is missing until the list was loaded again.
const isMissing = computed(() =>
	accountsQuery.isSuccess.value && !accountsQuery.isFetching.value && account.value === undefined)

const project = ref<ProjectResponse | null>(null)
watch(() => projects.projects[Number(route.query.project)], preset => {
	project.value ??= preset ?? null
}, {immediate: true})
const canImportTo = (candidate: ProjectResponse) => candidate.max_permission !== PERMISSIONS.READ

const repositoryText = ref('')
const searchText = ref('')
const filter = ref<Omit<IntegrationIssueFilter, 'page' | 'project'>>({})
// Every change asks GitHub, which only allows 30 searches per minute.
watchDebounced([repositoryText, searchText], () => {
	filter.value = {
		...(account.value ? repositoryFilter(account.value, repositoryText.value) : {}),
		q: searchText.value.trim() || undefined,
	}
}, {debounce: 600})
const currentPage = ref(1)
watch(() => JSON.stringify(filter.value), () => {
	currentPage.value = 1
})

const issuesQuery = useQuery(computed(() => ({
	...integrationIssuesQuery(props.accountId, {
		...filter.value,
		page: currentPage.value,
		project: project.value?.id,
	}),
	enabled: account.value !== undefined,
})))
const {data, isPlaceholderData} = issuesQuery
useClampedPage(currentPage, {
	data,
	isPlaceholderData,
})
const loading = useDelayedLoading(() =>
	accountsQuery.isPending.value || issuesQuery.isLoading.value || isPlaceholderData.value)
const issues = computed(() => issuesQuery.isError.value ? [] : data.value?.items ?? [])

// Only to suggest something, so it doesn't matter if this fails.
const repositoriesQuery = useQuery(computed(() => ({
	...integrationRepositoriesQuery(props.accountId),
	enabled: account.value !== undefined,
})))
const repositoryNames = computed(() => (repositoriesQuery.data.value ?? []).map(shortName))

function shortName(repository: string): string {
	return account.value ? shortRepositoryName(account.value, repository) : repository
}

function requestErrorText(cause: unknown): string {
	const {code, details} = cause as {code?: number, details?: {reason?: string}}
	if (code === INVALID_DATA) {
		return 'repository' in parseValidationErrors(cause as ValidationError)
			? t('project.integrations.accountInvalid')
			: t('user.settings.integrations.notFound')
	}
	if (code !== REQUEST_FAILED) {
		return getErrorText(cause)
	}
	// GitHub calls it an invalid search when it does not find the repository.
	return ['not_found', 'invalid_config'].includes(details?.reason ?? '')
		? t('user.settings.integrations.notFound')
		: integrationErrorText(account.value?.provider, details?.reason)
}

// Keeps the selection while going through pages and filters.
const selected = ref(new Map<string, IntegrationIssue>())
const selectable = computed(() => issues.value.filter(issue => !issue.imported))
const isPageSelected = computed(() =>
	selectable.value.length > 0 && selectable.value.every(({id = ''}) => selected.value.has(id)))

function select(changed: IntegrationIssue[], isSelected: boolean) {
	importError.value = ''
	for (const issue of changed) {
		if (isSelected) {
			selected.value.set(issue.id ?? '', issue)
		} else {
			selected.value.delete(issue.id ?? '')
		}
	}
}

const importMutation = useImportIntegrationIssuesMutation()
const importError = ref('')

// The router keeps this component when only the account changes.
watch(() => props.accountId, () => {
	selected.value.clear()
	repositoryText.value = ''
	searchText.value = ''
	filter.value = {}
	currentPage.value = 1
	importError.value = ''
})

let unmounted = false
onBeforeUnmount(() => {
	unmounted = true
})

async function importSelected() {
	if (importMutation.isPending.value) {
		return
	}
	importError.value = ''
	// The select changes its object in place, so only the id stays the same.
	const projectId = project.value?.id
	if (!projectId) {
		importError.value = t('user.settings.integrations.projectMissing')
		return
	}
	if (selected.value.size === 0) {
		importError.value = t('user.settings.integrations.selectionMissing')
		return
	}
	if (selected.value.size > MAX_IMPORT) {
		importError.value = t('user.settings.integrations.tooMany', {max: MAX_IMPORT})
		return
	}

	// More issues can be selected while these are imported.
	const chosen = [...selected.value.values()]
	try {
		const {imported = 0, skipped = 0} = await importMutation.mutateAsync({
			accountId: props.accountId,
			projectId,
			issues: chosen,
		})
		chosen.forEach(({id = ''}) => selected.value.delete(id))
		const messages = [t('user.settings.integrations.imported', {count: imported}, imported)]
		if (skipped > 0) {
			messages.push(t('user.settings.integrations.skipped', {count: skipped}, skipped))
		}
		success({message: messages.join(' ')}, [{
			title: t('user.settings.integrations.openProject'),
			callback: () => router.push({
				name: 'project.index',
				params: {projectId},
			}),
		}])
	} catch (e) {
		if (isRequestContextAbort(e)) {
			return
		}
		if (unmounted) {
			error({message: requestErrorText(e)})
			return
		}
		importError.value = requestErrorText(e)
	}
}
</script>

<template>
	<Card
		:title="$t('user.settings.integrations.chooseIssues')"
		:has-content="false"
	>
		<p class="mbe-4">
			<BaseButton :to="{name: 'user.settings.integrations', query: route.query}">
				{{ $t('user.settings.integrations.back') }}
			</BaseButton>
		</p>

		<Message
			v-if="accountsQuery.isError.value || isMissing"
			variant="danger"
		>
			{{ accountsQuery.isError.value ? getErrorText(accountsQuery.error.value) : $t('error.20005') }}
		</Message>
		<template v-else-if="account">
			<p class="mbe-4">
				{{ $t('user.settings.integrations.issuesDescription', {account: integrationAccountName(account)}) }}
			</p>

			<FormField
				id="integration-issues-project"
				:label="$t('user.settings.integrations.project')"
			>
				<template #default="{id}">
					<ProjectSearch
						:id="id"
						v-model="project"
						:aria-label="$t('user.settings.integrations.project')"
						:filter="canImportTo"
					/>
				</template>
			</FormField>
			<p class="help">
				{{ $t('project.integrations.visibilityHint') }}
			</p>
			<div class="filters">
				<div>
					<FormField
						id="integration-issues-repository"
						v-model="repositoryText"
						:label="$t('project.integrations.repository')"
						:placeholder="$t('project.integrations.repositoryPlaceholder')"
						aria-describedby="integration-issues-repository-help"
						list="integration-issues-repositories"
						type="text"
						autocomplete="off"
					/>
					<datalist id="integration-issues-repositories">
						<option
							v-for="name in repositoryNames"
							:key="name"
							:value="name"
						/>
					</datalist>
					<p
						id="integration-issues-repository-help"
						class="help"
					>
						{{ $t(account.provider === 'gitea'
							? 'user.settings.integrations.gitea.repositoryHint'
							: 'user.settings.integrations.repositoryHint') }}
					</p>
				</div>
				<div>
					<FormField
						id="integration-issues-search"
						v-model="searchText"
						:label="$t('user.settings.integrations.search')"
						aria-describedby="integration-issues-search-help"
						type="search"
						autocomplete="off"
					/>
					<p
						id="integration-issues-search-help"
						class="help"
					>
						{{ $t('user.settings.integrations.searchHint') }}
					</p>
				</div>
			</div>

			<Message
				v-if="issuesQuery.isError.value"
				variant="danger"
				class="mbe-4"
			>
				{{ requestErrorText(issuesQuery.error.value) }}
			</Message>
			<div
				v-else
				class="loader-container"
				:class="{'is-loading': loading}"
			>
				<p v-if="data && issues.length === 0">
					{{ $t('user.settings.integrations.noIssues') }}
				</p>
				<template v-if="issues.length > 0">
					<FormCheckbox
						v-if="selectable.length > 0"
						:model-value="isPageSelected"
						:label="$t('task.bulkEdit.selectAll')"
						@update:modelValue="select(selectable, $event)"
					/>
					<ul class="issues">
						<li
							v-for="issue in issues"
							:key="issue.id"
						>
							<FormCheckbox
								:model-value="issue.imported || selected.has(issue.id ?? '')"
								:disabled="issue.imported"
								:label="issue.title"
								class="issue-title"
								@update:modelValue="select([issue], $event)"
							/>
							<p class="help">
								<BaseButton :href="issue.url">
									{{ shortName(issue.repository) }}#{{ issue.number }}
								</BaseButton>
								·
								<TimeDisplay
									:date="issue.updated"
									mode="relative"
								/>
								<template v-if="issue.imported">
									· {{ $t('user.settings.integrations.alreadyImported') }}
								</template>
							</p>
						</li>
					</ul>
				</template>
			</div>
			<PaginationEmit
				v-if="!issuesQuery.isError.value"
				:total-pages="data?.total_pages ?? 0"
				:current-page="currentPage"
				@pageChanged="currentPage = $event"
			/>

			<div class="import">
				<Message
					v-if="importError"
					variant="danger"
				>
					{{ importError }}
				</Message>
				<XButton
					:loading="importMutation.isPending.value"
					@click="importSelected"
				>
					{{ $t('user.settings.integrations.import', {count: selected.size}, selected.size) }}
				</XButton>
			</div>
		</template>
	</Card>
</template>

<style lang="scss" scoped>
.filters {
	display: grid;
	grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr));
	column-gap: 1rem;
}

.help {
	margin-block: -.5rem 1rem;
}

.issues {
	border-block-start: 1px solid var(--grey-200);

	li {
		padding-block: .5rem;
		border-block-end: 1px solid var(--grey-200);
	}

	.help {
		margin-block: 0;
		margin-inline-start: 1.5rem;
	}
}

.issue-title {
	margin-block-end: 0;
	overflow-wrap: anywhere;
}

.import {
	position: sticky;
	inset-block-end: 0;
	display: flex;
	flex-direction: column;
	align-items: flex-start;
	gap: .5rem;
	padding-block: 1rem;
	background: var(--white);
}
</style>
