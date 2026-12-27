<script setup lang="ts">
import {computed, ref} from 'vue'
import {useI18n} from 'vue-i18n'

import type {ProjectIntegration} from '@/client/generated'
import {
	useConnectProjectIntegrationMutation,
	useSaveProjectIntegrationMutation,
	type IntegrationProvider,
	type IssuesConfig,
	type MealieConfig,
	type OutlookConfig,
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
const connectMutation = useConnectProjectIntegrationMutation()
const isLeaving = ref(false)
const isSaving = computed(() =>
	saveMutation.isPending.value || connectMutation.isPending.value || isLeaving.value)

function createDraft() {
	const config = props.integration?.config as Partial<IssuesConfig & MealieConfig & OutlookConfig> | undefined
	return {
		repository: config?.repository ?? '',
		shoppingList: config?.shopping_list ?? '',
		token: '',
		labels: config?.labels?.join(', ') ?? '',
		assignee: config?.assignee ?? '',
		includePullRequests: config?.include_pull_requests ?? false,
		daysAhead: config?.days_ahead ?? 30,
		includePrivate: config?.include_private ?? false,
		pollInterval: props.integration?.poll_interval_minutes ?? 10,
		enabled: !props.integration?.disabled,
	}
}
const draft = ref(createDraft())

const isOwnedBySomeoneElse = computed(() =>
	props.integration !== undefined && props.integration.owner?.id !== authStore.info?.id)

const needsSignIn = computed(() => props.provider === 'outlook' && (
	!props.integration?.has_credential ||
	['auth_failed', 'credential_unreadable'].includes(props.integration.last_error ?? '')
))

const TOKEN_TEXTS = {
	github: {
		ownerHint: 'project.integrations.ownerHint',
		label: 'project.integrations.token',
		required: 'project.integrations.tokenRequired',
		hint: 'project.integrations.tokenHint',
	},
	gitea: {
		ownerHint: 'project.integrations.ownerHint',
		label: 'project.integrations.token',
		required: 'project.integrations.tokenRequired',
		hint: 'project.integrations.gitea.tokenHint',
	},
	mealie: {
		ownerHint: 'project.integrations.mealie.ownerHint',
		label: 'project.integrations.mealie.token',
		required: 'project.integrations.mealie.tokenRequired',
		hint: 'project.integrations.mealie.tokenHint',
	},
}
// Outlook has no token, users sign in instead.
const tokenTexts = computed(() => props.provider === 'outlook' ? undefined : TOKEN_TEXTS[props.provider])

const ISSUE_TEXTS = {
	github: {
		repositoryPlaceholder: 'project.integrations.repositoryPlaceholder',
		repositoryInvalid: 'project.integrations.repositoryInvalid',
		assigneeHint: 'project.integrations.assigneeHint',
	},
	gitea: {
		repositoryPlaceholder: 'project.integrations.gitea.repositoryPlaceholder',
		repositoryInvalid: 'project.integrations.gitea.repositoryInvalid',
		assigneeHint: 'project.integrations.gitea.assigneeHint',
	},
}
// Only set for issue trackers.
const issueTexts = computed(() =>
	props.provider === 'github' || props.provider === 'gitea' ? ISSUE_TEXTS[props.provider] : undefined)

const fieldErrors = computed<Record<string, string>>(() => ({
	...(issueTexts.value ? {'config.repository': issueTexts.value.repositoryInvalid} : {}),
	...(tokenTexts.value ? {credential: tokenTexts.value.required} : {}),
	'config.days_ahead': 'project.integrations.outlook.daysAheadInvalid',
	'config.shopping_list': 'project.integrations.mealie.shoppingListInvalid',
	poll_interval_minutes: 'project.integrations.pollIntervalInvalid',
}))
const errors = ref<Record<string, string>>({})

function buildConfig(): IssuesConfig | MealieConfig | OutlookConfig {
	if (props.provider === 'mealie') {
		return {shopping_list: draft.value.shoppingList}
	}
	if (props.provider === 'outlook') {
		return {
			days_ahead: Number(draft.value.daysAhead),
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
				credential: draft.value.token,
				disabled: !draft.value.enabled,
				poll_interval_minutes: Number(draft.value.pollInterval),
			},
		})
	} catch (e) {
		errors.value = Object.fromEntries(
			Object.keys(parseValidationErrors(e as ValidationError))
				.filter(field => field in fieldErrors.value)
				.map(field => [field, t(fieldErrors.value[field])]),
		)
		return
	}
	// Changing the settings of someone else also drops their access.
	if (saved.id !== undefined && (needsSignIn.value || props.provider === 'outlook' && !saved.has_credential)) {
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
				tokenTexts?.ownerHint ?? 'project.integrations.outlook.ownerHint',
				{owner: integration?.owner?.name || integration?.owner?.username},
			) }}
		</Message>
		<template v-if="provider === 'outlook'">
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
		<template v-else-if="issueTexts">
			<FormField
				id="integration-repository"
				v-model="draft.repository"
				:label="$t('project.integrations.repository')"
				:placeholder="$t(issueTexts.repositoryPlaceholder)"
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
		</template>
		<template v-else>
			<p class="mbe-4">
				{{ $t('project.integrations.mealie.description') }}
			</p>
			<FormField
				id="integration-shopping-list"
				v-model="draft.shoppingList"
				:label="$t('project.integrations.mealie.shoppingList')"
				placeholder="https://mealie.example.com/shopping-lists/…"
				:error="errors['config.shopping_list']"
				aria-describedby="integration-shopping-list-help"
				type="text"
				autocomplete="off"
				required
			/>
			<p
				id="integration-shopping-list-help"
				class="help"
			>
				{{ $t('project.integrations.mealie.shoppingListHint') }}
			</p>
		</template>
		<template v-if="tokenTexts">
			<FormField
				id="integration-token"
				v-model="draft.token"
				:label="$t(tokenTexts.label)"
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
				{{ $t(tokenTexts.hint) }}
				<BaseButton
					v-if="provider === 'github'"
					href="https://github.com/settings/personal-access-tokens/new"
				>
					{{ $t('project.integrations.tokenCreate') }}
				</BaseButton>
			</p>
		</template>
		<template v-if="issueTexts">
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
				{{ $t(issueTexts.assigneeHint) }}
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
			v-if="provider === 'outlook'"
			v-model="draft.includePrivate"
			:label="$t('project.integrations.outlook.includePrivate')"
		/>
		<FormCheckbox
			v-else-if="issueTexts"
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

.form-actions {
	display: flex;
	gap: .5rem;
	margin-block-start: 1rem;
}
</style>
