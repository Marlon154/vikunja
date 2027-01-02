<script setup lang="ts">
import {computed, ref} from 'vue'
import {useQuery} from '@tanstack/vue-query'
import {useI18n} from 'vue-i18n'

import type {ProjectIntegration} from '@/client/generated'
import {allIntegrationAccountsQuery} from '@/client/queries/integrationAccounts'
import {
	useConnectProjectIntegrationMutation,
	useSaveProjectIntegrationMutation,
	type CaldavConfig,
	type IntegrationProvider,
	type IssuesConfig,
	type OutlookConfig,
} from '@/client/queries/projectIntegrations'
import BaseButton from '@/components/base/BaseButton.vue'
import FormCheckbox from '@/components/input/FormCheckbox.vue'
import FormField from '@/components/input/FormField.vue'
import FormSelect from '@/components/input/FormSelect.vue'
import Message from '@/components/misc/Message.vue'
import {integrationAccountName} from '@/helpers/integrationRepository'
import {
	parseValidationErrors,
	type ValidationError,
} from '@/helpers/parseValidationErrors'
import {useAuthStore} from '@/stores/auth'

const props = defineProps<{
	projectId: number,
	provider: IntegrationProvider,
	integration?: ProjectIntegration,
	onlyTurnOff?: boolean,
}>()
const emit = defineEmits<{
	saved: [],
	cancel: [],
}>()

defineOptions({name: 'ProjectIntegrationForm'})

const {t} = useI18n({useScope: 'global'})
const authStore = useAuthStore()
const saveMutation = useSaveProjectIntegrationMutation()
const connectMutation = useConnectProjectIntegrationMutation()
const isLeaving = ref(false)
const isSaving = computed(() =>
	saveMutation.isPending.value || connectMutation.isPending.value || isLeaving.value)

function createDraft() {
	const config = props.integration?.config as (IssuesConfig & OutlookConfig) | undefined
	const calendar: CaldavConfig = {
		url: '',
		username: '',
		import_events: true,
		import_tasks: true,
		...props.integration?.config,
	}
	return {
		repository: config?.repository ?? '',
		token: '',
		labels: config?.labels?.join(', ') ?? '',
		assignee: config?.assignee ?? '',
		includePullRequests: config?.include_pull_requests ?? false,
		daysAhead: config?.days_ahead ?? 30,
		includePrivate: config?.include_private ?? false,
		url: calendar.url,
		username: calendar.username,
		importEvents: calendar.import_events,
		importTasks: calendar.import_tasks,
		pollInterval: props.integration?.poll_interval_minutes ?? 10,
		enabled: !props.integration?.disabled,
	}
}
const draft = ref(createDraft())

const ownerName = computed(() => props.integration?.owner?.name || props.integration?.owner?.username)
const isOwnedBySomeoneElse = computed(() =>
	props.integration !== undefined && props.integration.owner?.id !== authStore.info?.id)

const {data: accounts} = useQuery(computed(() => ({
	...allIntegrationAccountsQuery(),
	enabled: props.provider !== 'outlook',
})))
const savedAccountId = props.integration?.account_id ?? 0
const accountOptions = computed(() => {
	const options = (accounts.value ?? [])
		.filter(({provider}) => provider === props.provider)
		.map(account => ({
			value: account.id ?? 0,
			label: integrationAccountName(account),
		}))
	if (savedAccountId !== 0 && !options.some(({value}) => value === savedAccountId)) {
		options.unshift({
			value: savedAccountId,
			label: t('project.integrations.accountOf', {
				owner: ownerName.value,
			}),
		})
	}
	return options.length === 0 ? [] : [
		...options,
		{
			value: 0,
			label: props.provider === 'caldav'
				? t('project.integrations.caldav.ownAccess')
				: t('project.integrations.ownToken'),
		},
	]
})
const chosenAccountId = ref<number>()
const accountId = computed({
	// New integrations use the first account, once it is loaded.
	get: () => chosenAccountId.value ??
		(props.integration === undefined ? accountOptions.value[0]?.value ?? 0 : savedAccountId),
	set: id => {
		chosenAccountId.value = id
	},
})
// The account only signs in as its own user.
const calendarUsername = computed(() => accountId.value === 0
	? draft.value.username
	: accounts.value?.find(({id}) => id === accountId.value)?.username ?? draft.value.username)
const hasSavedToken = computed(() => Boolean(props.integration?.has_credential) && savedAccountId === 0)

// Without changes by someone else, the saved one is only refused for another server.
const needsCredentialAgain = computed(() => hasSavedToken.value && !isOwnedBySomeoneElse.value)

const canSignIn = computed(() => props.provider === 'outlook' && !props.onlyTurnOff)
const needsSignIn = computed(() => canSignIn.value && (
	!props.integration?.has_credential ||
	['auth_failed', 'credential_unreadable'].includes(props.integration.last_error ?? '')
))

const PROVIDER_TEXTS = {
	github: {
		repositoryPlaceholder: 'project.integrations.repositoryPlaceholder',
		repositoryInvalid: 'project.integrations.repositoryInvalid',
		tokenHint: 'project.integrations.tokenHint',
		assigneeHint: 'project.integrations.assigneeHint',
	},
	gitea: {
		repositoryPlaceholder: 'project.integrations.gitea.repositoryPlaceholder',
		repositoryInvalid: 'project.integrations.gitea.repositoryInvalid',
		tokenHint: 'project.integrations.gitea.tokenHint',
		assigneeHint: 'project.integrations.gitea.assigneeHint',
	},
} satisfies Partial<Record<IntegrationProvider, Record<string, string>>>
const texts = computed(() => PROVIDER_TEXTS[props.provider === 'gitea' ? 'gitea' : 'github'])

const fieldErrors = computed<Record<string, string>>(() => ({
	'config.days_ahead': props.provider === 'caldav'
		? 'project.integrations.caldav.daysAheadInvalid'
		: 'project.integrations.outlook.daysAheadInvalid',
	'config.import_events': 'project.integrations.caldav.nothingToImport',
	'config.repository': texts.value.repositoryInvalid,
	'config.url': 'project.integrations.caldav.urlInvalid',
	'config.username': 'project.integrations.caldav.usernameInvalid',
	account_id: props.provider === 'caldav'
		? 'project.integrations.caldav.accountInvalid'
		: 'project.integrations.accountInvalid',
	credential: props.provider === 'caldav'
		? needsCredentialAgain.value
			? 'project.integrations.caldav.passwordAgain'
			: 'project.integrations.caldav.passwordRequired'
		: needsCredentialAgain.value
			? 'project.integrations.tokenAgain'
			: 'project.integrations.tokenRequired',
	disabled: 'project.integrations.turnOnOwner',
	poll_interval_minutes: 'project.integrations.pollIntervalInvalid',
}))
const errors = ref<Record<string, string>>({})

const OWNER_HINTS: Partial<Record<IntegrationProvider, string>> = {
	outlook: 'project.integrations.outlook.ownerHint',
	caldav: 'project.integrations.caldav.ownerHint',
}

function buildConfig(): IssuesConfig | OutlookConfig | CaldavConfig {
	if (props.integration && (props.integration.only_selected || props.onlyTurnOff)) {
		// Can't be changed.
		return props.integration.config as IssuesConfig
	}
	if (props.provider === 'outlook') {
		return {
			days_ahead: Number(draft.value.daysAhead),
			include_private: draft.value.includePrivate,
		}
	}
	if (props.provider === 'caldav') {
		return {
			url: draft.value.url,
			username: calendarUsername.value,
			import_events: draft.value.importEvents,
			import_tasks: draft.value.importTasks,
			// The field is hidden otherwise, so nobody could see an error of it.
			days_ahead: draft.value.importEvents ? Number(draft.value.daysAhead) : undefined,
			include_private: draft.value.includePrivate,
		}
	}
	return {
		repository: draft.value.repository,
		labels: draft.value.labels.split(','),
		assignee: draft.value.assignee,
		include_pull_requests: draft.value.includePullRequests,
	}
}

async function signIn(id: number) {
	try {
		const {url} = await connectMutation.mutateAsync({
			projectId: props.projectId,
			id,
		})
		if (url) {
			isLeaving.value = true
			window.location.href = url
			return
		}
	} catch {
		// Already shown. The settings are saved, so the sign-in can be repeated from the list.
	}
	emit('saved')
}

async function save() {
	if (isSaving.value) {
		return
	}
	errors.value = {}
	let saved: ProjectIntegration
	try {
		saved = await saveMutation.mutateAsync({
			projectId: props.projectId,
			id: props.integration?.id,
			body: {
				provider: props.provider,
				config: buildConfig(),
				account_id: accountId.value,
				credential: accountId.value === 0 ? draft.value.token : '',
				disabled: !draft.value.enabled,
				poll_interval_minutes: Number(draft.value.pollInterval),
			},
		})
	} catch (e) {
		errors.value = Object.fromEntries(
			Object.keys(parseValidationErrors(e as ValidationError))
				.filter(field => field in fieldErrors.value)
				.map(field => [field, t(fieldErrors.value[field], {owner: ownerName.value})]),
		)
		if ('credential' in errors.value) {
			// The account of someone else can't be used for other settings. This shows the field with the error.
			accountId.value = 0
		}
		return
	}
	// Changing the settings of someone else also drops their access.
	if (saved.id !== undefined && (needsSignIn.value || canSignIn.value && !saved.has_credential)) {
		await signIn(saved.id)
		return
	}
	emit('saved')
}
</script>

<template>
	<form @submit.prevent="save">
		<Message
			v-if="isOwnedBySomeoneElse"
			variant="warning"
			class="mbe-4"
		>
			{{ $t(
				OWNER_HINTS[provider] ?? 'project.integrations.ownerHint',
				{owner: ownerName},
			) }}
		</Message>
		<Message
			v-if="onlyTurnOff"
			class="mbe-4"
		>
			{{ $t('project.integrations.onlyTurnOff') }}
		</Message>
		<template v-else-if="provider === 'outlook'">
			<p class="mbe-4">
				{{ $t('project.integrations.outlook.description') }}
				{{ $t('project.integrations.outlook.visibilityHint') }}
			</p>
			<FormField
				id="integration-days-ahead"
				v-model="draft.daysAhead"
				:label="$t('project.integrations.outlook.daysAhead')"
				:error="errors['config.days_ahead']"
				aria-describedby="integration-days-ahead-help"
				type="number"
				min="1"
				max="90"
				required
			/>
			<p
				id="integration-days-ahead-help"
				class="help"
			>
				{{ $t('project.integrations.outlook.daysAheadHint') }}
			</p>
		</template>
		<template v-else-if="provider === 'caldav'">
			<FormField
				id="integration-url"
				v-model="draft.url"
				:label="$t('project.integrations.caldav.url')"
				placeholder="https://"
				:error="errors['config.url']"
				aria-describedby="integration-url-help"
				type="url"
				autocomplete="off"
				required
			/>
			<p
				id="integration-url-help"
				class="help"
			>
				{{ $t('project.integrations.caldav.urlHint') }}
				{{ $t('project.integrations.caldav.visibilityHint') }}
			</p>
			<FormField
				v-if="accountOptions.length > 0"
				id="integration-account"
				:label="$t('project.integrations.access')"
			>
				<template #default="{id}">
					<FormSelect
						:id="id"
						v-model="accountId"
						:options="accountOptions"
						:error="errors.account_id"
					/>
				</template>
			</FormField>
			<FormField
				v-if="accountId === 0"
				id="integration-username"
				v-model="draft.username"
				:label="$t('user.auth.username')"
				:error="errors['config.username']"
				type="text"
				autocomplete="off"
				required
			/>
			<FormField
				v-if="accountId === 0"
				id="integration-password"
				v-model="draft.token"
				:label="$t('user.auth.password')"
				:placeholder="hasSavedToken ? $t('project.integrations.caldav.passwordKeep') : undefined"
				:error="errors.credential"
				aria-describedby="integration-password-help"
				type="password"
				autocomplete="new-password"
				:required="!hasSavedToken"
			/>
			<p
				v-if="accountId === 0"
				id="integration-password-help"
				class="help"
			>
				{{ $t('project.integrations.caldav.passwordHint') }}
			</p>
			<fieldset
				class="what-to-import"
				:aria-describedby="errors['config.import_events'] ? 'integration-import-error' : undefined"
			>
				<legend class="label">
					{{ $t('project.integrations.caldav.whatToImport') }}
				</legend>
				<FormCheckbox
					v-model="draft.importTasks"
					:label="$t('project.integrations.caldav.importTasks')"
				/>
				<FormCheckbox
					v-model="draft.importEvents"
					:label="$t('project.integrations.caldav.importEvents')"
				/>
				<p
					v-if="errors['config.import_events']"
					id="integration-import-error"
					class="help is-danger"
					role="alert"
				>
					{{ errors['config.import_events'] }}
				</p>
			</fieldset>
			<FormField
				v-if="draft.importEvents"
				id="integration-days-ahead"
				v-model="draft.daysAhead"
				:label="$t('project.integrations.caldav.daysAhead')"
				:error="errors['config.days_ahead']"
				type="number"
				min="1"
				max="90"
				required
			/>
		</template>
		<template v-else>
			<p
				v-if="integration?.only_selected"
				class="mbe-4"
			>
				{{ $t('project.integrations.onlySelectedHint', {repository: draft.repository}) }}
			</p>
			<FormField
				v-if="!integration?.only_selected"
				id="integration-repository"
				v-model="draft.repository"
				:label="$t('project.integrations.repository')"
				:placeholder="$t(texts.repositoryPlaceholder)"
				:error="errors['config.repository']"
				aria-describedby="integration-repository-help"
				type="text"
				autocomplete="off"
				required
			/>
			<p
				v-if="!integration?.only_selected"
				id="integration-repository-help"
				class="help"
			>
				{{ $t('project.integrations.visibilityHint') }}
			</p>
			<FormField
				v-if="accountOptions.length > 0"
				id="integration-account"
				:label="$t('project.integrations.access')"
			>
				<template #default="{id}">
					<FormSelect
						:id="id"
						v-model="accountId"
						:options="accountOptions"
						:error="errors.account_id"
					/>
				</template>
			</FormField>
			<FormField
				v-if="accountId === 0"
				id="integration-token"
				v-model="draft.token"
				:label="$t('project.integrations.token')"
				:placeholder="hasSavedToken ? $t('project.integrations.tokenKeep') : undefined"
				:error="errors.credential"
				aria-describedby="integration-token-help"
				type="password"
				autocomplete="off"
				:required="!hasSavedToken"
			/>
			<p
				v-if="accountId === 0"
				id="integration-token-help"
				class="help"
			>
				{{ $t(texts.tokenHint) }}
				<BaseButton
					v-if="provider === 'github'"
					href="https://github.com/settings/personal-access-tokens/new"
				>
					{{ $t('project.integrations.tokenCreate') }}
				</BaseButton>
			</p>
			<template v-if="!integration?.only_selected">
				<FormField
					id="integration-labels"
					v-model="draft.labels"
					:label="$t('task.attributes.labels')"
					aria-describedby="integration-labels-help"
					type="text"
					autocomplete="off"
				/>
				<p
					id="integration-labels-help"
					class="help"
				>
					{{ $t('project.integrations.labelsHint') }}
				</p>
				<FormField
					id="integration-assignee"
					v-model="draft.assignee"
					:label="$t('project.integrations.assignee')"
					aria-describedby="integration-assignee-help"
					type="text"
					autocomplete="off"
				/>
				<p
					id="integration-assignee-help"
					class="help"
				>
					{{ $t(texts.assigneeHint) }}
				</p>
			</template>
		</template>
		<FormField
			v-if="!onlyTurnOff"
			id="integration-poll-interval"
			v-model="draft.pollInterval"
			:label="$t('project.integrations.pollInterval')"
			:error="errors.poll_interval_minutes"
			type="number"
			min="5"
			max="10080"
			required
		/>
		<template v-if="!onlyTurnOff">
			<FormCheckbox
				v-if="provider === 'outlook'"
				v-model="draft.includePrivate"
				:label="$t('project.integrations.outlook.includePrivate')"
			/>
			<FormCheckbox
				v-else-if="provider === 'caldav'"
				v-model="draft.includePrivate"
				:label="$t('project.integrations.caldav.includePrivate')"
			/>
			<FormCheckbox
				v-else-if="!integration?.only_selected"
				v-model="draft.includePullRequests"
				:label="$t('project.integrations.includePullRequests')"
			/>
		</template>
		<FormCheckbox
			v-model="draft.enabled"
			:label="$t('project.integrations.enabled')"
		/>
		<p
			v-if="errors.disabled"
			class="help is-danger"
			role="alert"
		>
			{{ errors.disabled }}
		</p>
		<div class="form-actions">
			<XButton
				type="submit"
				:loading="isSaving"
			>
				{{ needsSignIn ? $t('project.integrations.outlook.connect') : $t('misc.save') }}
			</XButton>
			<XButton
				variant="tertiary"
				@click="emit('cancel')"
			>
				{{ $t('misc.cancel') }}
			</XButton>
		</div>
	</form>
</template>

<style lang="scss" scoped>
.help {
	margin-block: -.5rem 1rem;
}

.what-to-import {
	margin-block-end: 1rem;

	.help {
		margin-block: 0;
	}

	@media (pointer: coarse) {
		:deep(.checkbox) {
			min-block-size: 44px;
			margin-block-end: 0;
		}
	}
}

.form-actions {
	display: flex;
	gap: .5rem;
	margin-block-start: 1rem;
}
</style>
