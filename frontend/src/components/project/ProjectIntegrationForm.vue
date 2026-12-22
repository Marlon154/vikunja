<script setup lang="ts">
import {computed, ref} from 'vue'
import {useI18n} from 'vue-i18n'

import type {ProjectIntegration} from '@/client/generated'
import {
	useSaveProjectIntegrationMutation,
	type GithubConfig,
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
	const config = props.integration?.config as GithubConfig | undefined
	return {
		repository: config?.repository ?? '',
		token: '',
		labels: config?.labels?.join(', ') ?? '',
		assignee: config?.assignee ?? '',
		includePullRequests: config?.include_pull_requests ?? false,
		pollInterval: props.integration?.poll_interval_minutes ?? 10,
		enabled: !props.integration?.disabled,
	}
}
const draft = ref(createDraft())

const isOwnedBySomeoneElse = computed(() =>
	props.integration !== undefined && props.integration.owner?.id !== authStore.info?.id)

const FIELD_ERRORS: Record<string, string> = {
	'config.repository': 'project.integrations.repositoryInvalid',
	credential: 'project.integrations.tokenRequired',
	poll_interval_minutes: 'project.integrations.pollIntervalInvalid',
}
const errors = ref<Record<string, string>>({})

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
				provider: 'github',
				config: {
					repository: draft.value.repository,
					labels: draft.value.labels.split(','),
					assignee: draft.value.assignee,
					include_pull_requests: draft.value.includePullRequests,
				} satisfies GithubConfig,
				credential: draft.value.token,
				disabled: !draft.value.enabled,
				poll_interval_minutes: Number(draft.value.pollInterval),
			},
		})
	} catch (e) {
		errors.value = Object.fromEntries(
			Object.keys(parseValidationErrors(e as ValidationError))
				.filter(field => field in FIELD_ERRORS)
				.map(field => [field, t(FIELD_ERRORS[field])]),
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
			{{ $t('project.integrations.ownerHint', {owner: integration?.owner?.name || integration?.owner?.username}) }}
		</Message>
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
			v-model="draft.token"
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

.form-actions {
	display: flex;
	gap: .5rem;
	margin-block-start: 1rem;
}
</style>
