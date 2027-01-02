<script setup lang="ts">
import {computed, ref, watch} from 'vue'
import {useQuery} from '@tanstack/vue-query'
import {useI18n} from 'vue-i18n'
import {useRoute, useRouter} from 'vue-router'

import type {IntegrationCalendar} from '@/client/generated'
import {integrationCalendarsQuery} from '@/client/queries/integrationAccounts'
import {
	allProjectIntegrationsQuery,
	useAddCalendarsMutation,
	type CaldavConfig,
} from '@/client/queries/projectIntegrations'
import {isRequestContextAbort} from '@/client/requestContext'
import BaseButton from '@/components/base/BaseButton.vue'
import FormCheckbox from '@/components/input/FormCheckbox.vue'
import FormField from '@/components/input/FormField.vue'
import Message from '@/components/misc/Message.vue'
import ProjectSearch from '@/components/tasks/partials/ProjectSearch.vue'
import {useDelayedLoading} from '@/composables/useDelayedLoading'
import {useIntegrationImport} from '@/composables/useIntegrationImport'
import {useTitle} from '@/composables/useTitle'
import {integrationErrorText} from '@/helpers/integrationErrorText'
import {integrationAccountName} from '@/helpers/integrationRepository'
import {getErrorText, success} from '@/message'

const props = defineProps<{accountId: number}>()

defineOptions({name: 'UserSettingsIntegrationCalendars'})

const REQUEST_FAILED = 20006

const {t} = useI18n({useScope: 'global'})
useTitle(() => `${t('user.settings.integrations.caldav.choose')} - ${t('user.settings.title')}`)

const route = useRoute()
const router = useRouter()
const {
	accountsQuery,
	account,
	isMissing,
	project,
	canImportTo,
} = useIntegrationImport(() => props.accountId)

const calendarsQuery = useQuery(computed(() => ({
	...integrationCalendarsQuery(props.accountId),
	enabled: account.value !== undefined,
})))
const calendars = computed(() => calendarsQuery.data.value ?? [])

const projectIntegrationsQuery = useQuery(computed(() => ({
	...allProjectIntegrationsQuery(project.value?.id ?? 0),
	enabled: Boolean(project.value?.id),
})))
const isProjectLoading = computed(() => Boolean(project.value?.id) && projectIntegrationsQuery.isPending.value)
const addedUrls = computed(() => new Set((projectIntegrationsQuery.data.value ?? [])
	.filter(({provider}) => provider === 'caldav')
	.map(({config}) => (config as CaldavConfig).url)))

const loading = useDelayedLoading(() =>
	accountsQuery.isPending.value || calendarsQuery.isLoading.value || isProjectLoading.value)

const importTasks = ref(true)
const importEvents = ref(true)
const includePrivate = ref(false)

function isAdded({url = ''}: IntegrationCalendar): boolean {
	return addedUrls.value.has(url)
}

const selectable = computed(() => calendars.value.filter(calendar => !isAdded(calendar) && (
	importTasks.value && calendar.supports_tasks ||
	importEvents.value && calendar.supports_events
)))
const selectedUrls = ref(new Set<string>())
// Leaves out what was added in the meantime or does not fit to the settings anymore.
const selected = computed(() => selectable.value.filter(({url = ''}) => selectedUrls.value.has(url)))

function select(changed: IntegrationCalendar[], isSelected: boolean) {
	addError.value = ''
	for (const {url = ''} of changed) {
		if (isSelected) {
			selectedUrls.value.add(url)
		} else {
			selectedUrls.value.delete(url)
		}
	}
}

function contentText({supports_events, supports_tasks}: IntegrationCalendar): string {
	if (supports_events && supports_tasks) {
		return t('user.settings.integrations.caldav.eventsAndTasks')
	}
	return supports_events
		? t('user.settings.integrations.caldav.onlyEvents')
		: t('user.settings.integrations.caldav.onlyTasks')
}

function requestErrorText(cause: unknown): string {
	const {code, details} = cause as {code?: number, details?: {reason?: string}}
	if (code !== REQUEST_FAILED) {
		return getErrorText(cause)
	}
	return details?.reason === 'not_found'
		? t('user.settings.integrations.caldav.notFound')
		: integrationErrorText('caldav', details?.reason)
}

const addMutation = useAddCalendarsMutation()
const addError = ref('')

// The router keeps this component when only the account changes.
watch(() => props.accountId, () => {
	selectedUrls.value.clear()
	addError.value = ''
})

async function addSelected() {
	if (addMutation.isPending.value || isProjectLoading.value) {
		return
	}
	addError.value = ''
	const projectId = project.value?.id
	if (!projectId) {
		addError.value = t('user.settings.integrations.projectMissing')
		return
	}
	if (selected.value.length === 0) {
		addError.value = t('user.settings.integrations.caldav.selectionMissing')
		return
	}

	// More calendars can be selected while these are added.
	const urls = selected.value.map(({url = ''}) => url)
	try {
		await addMutation.mutateAsync({
			projectId,
			accountId: props.accountId,
			configs: urls.map(url => ({
				url,
				username: account.value?.username ?? '',
				import_events: importEvents.value,
				import_tasks: importTasks.value,
				include_private: includePrivate.value,
			})),
		})
	} catch (e) {
		if (!isRequestContextAbort(e)) {
			addError.value = getErrorText(e)
		}
		return
	}
	urls.forEach(url => selectedUrls.value.delete(url))
	success({message: t('user.settings.integrations.caldav.added', {count: urls.length}, urls.length)}, [{
		title: t('user.settings.integrations.openProject'),
		callback: () => router.push({
			name: 'project.index',
			params: {projectId},
		}),
	}])
}
</script>

<template>
	<Card
		:title="$t('user.settings.integrations.caldav.choose')"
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
				{{ $t('user.settings.integrations.caldav.description', {account: integrationAccountName(account)}) }}
			</p>

			<FormField
				id="integration-calendars-project"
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
				{{ $t('user.settings.integrations.caldav.visibilityHint') }}
			</p>
			<fieldset class="what-to-import">
				<legend class="label">
					{{ $t('project.integrations.caldav.whatToImport') }}
				</legend>
				<FormCheckbox
					v-model="importTasks"
					:label="$t('project.integrations.caldav.importTasks')"
				/>
				<FormCheckbox
					v-model="importEvents"
					:label="$t('project.integrations.caldav.importEvents')"
				/>
				<FormCheckbox
					v-model="includePrivate"
					:label="$t('project.integrations.caldav.includePrivate')"
				/>
			</fieldset>

			<Message
				v-if="calendarsQuery.isError.value"
				variant="danger"
			>
				{{ requestErrorText(calendarsQuery.error.value) }}
			</Message>
			<template v-else>
				<div
					class="loader-container"
					:class="{'is-loading': loading}"
				>
					<p v-if="calendarsQuery.isSuccess.value && calendars.length === 0">
						{{ $t('user.settings.integrations.caldav.noCalendars') }}
					</p>
					<FormCheckbox
						v-if="selectable.length > 0"
						:model-value="selected.length === selectable.length"
						:label="$t('project.webhooks.selectAllEvents')"
						@update:modelValue="select(selectable, $event)"
					/>
					<ul
						v-if="calendars.length > 0"
						class="calendars"
					>
						<li
							v-for="calendar in calendars"
							:key="calendar.url"
						>
							<FormCheckbox
								:model-value="isAdded(calendar) || selected.includes(calendar)"
								:disabled="!selectable.includes(calendar)"
								:label="calendar.title"
								class="calendar-title"
								@update:modelValue="select([calendar], $event)"
							/>
							<p class="help">
								{{ contentText(calendar) }}
								<template v-if="isAdded(calendar)">
									· {{ $t('user.settings.integrations.caldav.alreadyAdded') }}
								</template>
							</p>
						</li>
					</ul>
				</div>

				<div class="add">
					<Message
						v-if="addError"
						variant="danger"
					>
						{{ addError }}
					</Message>
					<XButton
						:loading="addMutation.isPending.value"
						@click="addSelected"
					>
						{{ $t('user.settings.integrations.caldav.add', {count: selected.length}, selected.length) }}
					</XButton>
				</div>
			</template>
		</template>
	</Card>
</template>

<style lang="scss" scoped>
.help {
	margin-block: -.5rem 1rem;
}

.what-to-import {
	margin-block-end: 1rem;
}

.calendars {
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

.calendar-title {
	margin-block-end: 0;
	overflow-wrap: anywhere;
}

@media (pointer: coarse) {
	.what-to-import :deep(.checkbox),
	.calendar-title {
		min-block-size: 44px;
		margin-block-end: 0;
	}
}

.add {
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
