<script setup lang="ts">
import {ref} from 'vue'
import {useI18n} from 'vue-i18n'

import type {IntegrationAccount} from '@/client/generated'
import {
	useSaveIntegrationAccountMutation,
	type AccountProvider,
} from '@/client/queries/integrationAccounts'
import BaseButton from '@/components/base/BaseButton.vue'
import FormField from '@/components/input/FormField.vue'
import {
	parseValidationErrors,
	type ValidationError,
} from '@/helpers/parseValidationErrors'

const props = defineProps<{
	provider: AccountProvider,
	account?: IntegrationAccount,
}>()
const emit = defineEmits<{
	saved: [account: IntegrationAccount],
	cancel: [],
}>()

defineOptions({name: 'IntegrationAccountForm'})

// Fills in everything except the repositories, which have to be chosen there.
const GITHUB_TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new?name=Vikunja&issues=read&metadata=read'

const {t} = useI18n({useScope: 'global'})
const saveMutation = useSaveIntegrationAccountMutation()

// Seeded once, so a refetch keeps the draft. The parent mounts a fresh form for every account.
/* eslint-disable vue/no-setup-props-reactivity-loss */
const server = ref(props.account?.server ?? '')
const title = ref(props.account?.title ?? '')
/* eslint-enable vue/no-setup-props-reactivity-loss */
const token = ref('')

const errors = ref<{server?: string, credential?: string}>({})

async function save() {
	if (saveMutation.isPending.value) {
		return
	}
	errors.value = {}
	let saved: IntegrationAccount
	try {
		saved = await saveMutation.mutateAsync({
			id: props.account?.id,
			body: {
				provider: props.provider,
				server: server.value,
				title: title.value,
				credential: token.value,
			},
		})
	} catch (e) {
		const invalid = parseValidationErrors(e as ValidationError)
		errors.value = {
			server: 'server' in invalid ? t(`user.settings.integrations.${props.provider}.serverInvalid`) : undefined,
			credential: 'credential' in invalid ? t('project.integrations.tokenRequired') : undefined,
		}
		return
	}
	emit('saved', saved)
}
</script>

<template>
	<form @submit.prevent="save">
		<template v-if="account === undefined">
			<FormField
				id="integration-account-server"
				v-model="server"
				:label="$t('user.settings.integrations.server')"
				:placeholder="$t(`user.settings.integrations.${provider}.serverPlaceholder`)"
				:error="errors.server"
				aria-describedby="integration-account-server-help"
				type="text"
				inputmode="url"
				autocomplete="off"
				:required="provider === 'gitea'"
			/>
			<p
				id="integration-account-server-help"
				class="help"
			>
				{{ $t(`user.settings.integrations.${provider}.serverHint`) }}
			</p>
		</template>
		<FormField
			id="integration-account-token"
			v-model="token"
			:label="$t('project.integrations.token')"
			:placeholder="account ? $t('project.integrations.tokenKeep') : undefined"
			:error="errors.credential"
			aria-describedby="integration-account-token-help"
			type="password"
			autocomplete="off"
			:required="account === undefined"
		/>
		<p
			id="integration-account-token-help"
			class="help"
		>
			{{ $t(`user.settings.integrations.${provider}.tokenHint`) }}
			<BaseButton
				v-if="provider === 'github'"
				:href="GITHUB_TOKEN_URL"
			>
				{{ $t('project.integrations.tokenCreate') }}
			</BaseButton>
		</p>
		<FormField
			id="integration-account-title"
			v-model="title"
			:label="$t('admin.users.nameLabel')"
			aria-describedby="integration-account-title-help"
			type="text"
			autocomplete="off"
			maxlength="250"
		/>
		<p
			id="integration-account-title-help"
			class="help"
		>
			{{ $t('user.settings.integrations.nameHint') }}
		</p>
		<div class="form-actions">
			<XButton
				type="submit"
				:loading="saveMutation.isPending.value"
			>
				{{ account ? $t('misc.save') : $t('user.settings.integrations.saveAndChoose') }}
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
