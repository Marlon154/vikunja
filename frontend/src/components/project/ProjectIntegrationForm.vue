<script setup lang="ts">
import {computed, ref} from 'vue'
import {useI18n} from 'vue-i18n'

import type {ProjectIntegration} from '@/client/generated'
import {
	useSaveProjectIntegrationMutation,
	type CaldavConfig,
	type GithubConfig,
	type IntegrationProvider,
} from '@/client/queries/projectIntegrations'
import BaseButton from '@/components/base/BaseButton.vue'
import FormCheckbox from '@/components/input/FormCheckbox.vue'
import FormField from '@/components/input/FormField.vue'
import Message from '@/components/misc/Message.vue'
import {
	parseValidationErrors,
	type ValidationError,
} from '@/helpers/parseValidationErrors'
import {useAuthStore} from '@/stores/auth'

const props = defineProps<{
	projectId: number,
	provider: IntegrationProvider,
	integration?: ProjectIntegration,
}>()
const emit = defineEmits<{
	saved: [],
	cancel: [],
}>()

defineOptions({name: 'ProjectIntegrationForm'})

const {t} = useI18n({useScope: 'global'})
const authStore = useAuthStore()
const saveMutation = useSaveProjectIntegrationMutation()

function createDraft() {
	const config = {
		repository: '',
		labels: [] as string[],
		assignee: '',
		include_pull_requests: false,
		url: '',
		username: '',
		import_events: true,
		import_tasks: true,
		days_ahead: 30,
		include_private: false,
		...props.integration?.config as Partial<GithubConfig & CaldavConfig> | undefined,
	}
	return {
		repository: config.repository,
		credential: '',
		labels: config.labels.join(', '),
		assignee: config.assignee,
		includePullRequests: config.include_pull_requests,
		url: config.url,
		username: config.username,
		importEvents: config.import_events,
		importTasks: config.import_tasks,
		daysAhead: config.days_ahead,
		includePrivate: config.include_private,
		pollInterval: props.integration?.poll_interval_minutes ?? 10,
		enabled: !props.integration?.disabled,
	}
}
const draft = ref(createDraft())

const isOwnedBySomeoneElse = computed(() =>
	props.integration !== undefined && props.integration.owner?.id !== authStore.info?.id)

const FIELD_ERRORS = computed<Record<string, string>>(() => ({
	'config.repository': 'project.integrations.repositoryInvalid',
	'config.url': 'project.integrations.caldav.urlInvalid',
	'config.username': 'project.integrations.caldav.usernameInvalid',
	'config.import_events': 'project.integrations.caldav.nothingToImport',
	'config.days_ahead': 'project.integrations.caldav.daysAheadInvalid',
	credential: props.provider === 'caldav'
		? 'project.integrations.caldav.passwordRequired'
		: 'project.integrations.tokenRequired',
	poll_interval_minutes: 'project.integrations.pollIntervalInvalid',
}))
const errors = ref<Record<string, string>>({})

function buildConfig(): GithubConfig | CaldavConfig {
	if (props.provider === 'caldav') {
		return {
			url: draft.value.url,
			username: draft.value.username,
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

async function save() {
	if (saveMutation.isPending.value) {
		return
	}
	errors.value = {}
	try {
		await saveMutation.mutateAsync({
			projectId: props.projectId,
			id: props.integration?.id,
			body: {
				provider: props.provider,
				config: buildConfig(),
				credential: draft.value.credential,
				disabled: !draft.value.enabled,
				poll_interval_minutes: Number(draft.value.pollInterval),
			},
		})
	} catch (e) {
		errors.value = Object.fromEntries(
			Object.keys(parseValidationErrors(e as ValidationError))
				.filter(field => field in FIELD_ERRORS.value)
				.map(field => [field, t(FIELD_ERRORS.value[field])]),
		)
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
				provider === 'caldav' ? 'project.integrations.caldav.ownerHint' : 'project.integrations.ownerHint',
				{owner: integration?.owner?.name || integration?.owner?.username},
			) }}
		</Message>
		<template v-if="provider === 'caldav'">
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
				id="integration-username"
				v-model="draft.username"
				:label="$t('user.auth.username')"
				:error="errors['config.username']"
				type="text"
				autocomplete="off"
				required
			/>
			<FormField
				id="integration-password"
				v-model="draft.credential"
				:label="$t('user.auth.password')"
				:placeholder="integration?.has_credential ? $t('project.integrations.caldav.passwordKeep') : undefined"
				:error="errors.credential"
				aria-describedby="integration-password-help"
				type="password"
				autocomplete="new-password"
				:required="!integration?.has_credential"
			/>
			<p
				id="integration-password-help"
				class="help"
			>
				{{ $t('project.integrations.caldav.passwordHint') }}
			</p>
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
				class="nothing-to-import"
				role="alert"
			>
				{{ errors['config.import_events'] }}
			</p>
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
			<FormField
				id="integration-repository"
				v-model="draft.repository"
				:label="$t('project.integrations.repository')"
				:placeholder="$t('project.integrations.repositoryPlaceholder')"
				:error="errors['config.repository']"
				aria-describedby="integration-repository-help"
				type="text"
				autocomplete="off"
				required
			/>
			<p
				id="integration-repository-help"
				class="help"
			>
				{{ $t('project.integrations.visibilityHint') }}
			</p>
			<FormField
				id="integration-token"
				v-model="draft.credential"
				:label="$t('project.integrations.token')"
				:placeholder="integration?.has_credential ? $t('project.integrations.tokenKeep') : undefined"
				:error="errors.credential"
				aria-describedby="integration-token-help"
				type="password"
				autocomplete="off"
				:required="!integration?.has_credential"
			/>
			<p
				id="integration-token-help"
				class="help"
			>
				{{ $t('project.integrations.tokenHint') }}
				<BaseButton href="https://github.com/settings/personal-access-tokens/new">
					{{ $t('project.integrations.tokenCreate') }}
				</BaseButton>
			</p>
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
				{{ $t('project.integrations.assigneeHint') }}
			</p>
		</template>
		<FormField
			id="integration-poll-interval"
			v-model="draft.pollInterval"
			:label="$t('project.integrations.pollInterval')"
			:error="errors.poll_interval_minutes"
			type="number"
			min="5"
			max="10080"
			required
		/>
		<FormCheckbox
			v-if="provider === 'caldav'"
			v-model="draft.includePrivate"
			:label="$t('project.integrations.caldav.includePrivate')"
		/>
		<FormCheckbox
			v-else
			v-model="draft.includePullRequests"
			:label="$t('project.integrations.includePullRequests')"
		/>
		<FormCheckbox
			v-model="draft.enabled"
			:label="$t('project.integrations.enabled')"
		/>
		<div class="form-actions">
			<XButton
				type="submit"
				:loading="saveMutation.isPending.value"
			>
				{{ $t('misc.save') }}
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

.nothing-to-import {
	color: var(--danger);
	margin-block-end: 1rem;
}

.form-actions {
	display: flex;
	gap: .5rem;
	margin-block-start: 1rem;
}
</style>
