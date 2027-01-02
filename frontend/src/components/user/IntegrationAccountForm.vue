<script setup lang="ts">
import {computed, ref} from 'vue'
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
const username = ref(props.account?.username ?? '')
const title = ref(props.account?.title ?? '')
/* eslint-enable vue/no-setup-props-reactivity-loss */
const token = ref('')

const TOKEN_TEXTS = {
	label: 'project.integrations.token',
	keep: 'project.integrations.tokenKeep',
	required: 'project.integrations.tokenRequired',
	save: 'user.settings.integrations.saveAndChoose',
}
const PASSWORD_TEXTS: typeof TOKEN_TEXTS = {
	label: 'user.auth.password',
	keep: 'project.integrations.caldav.passwordKeep',
	required: 'project.integrations.caldav.passwordRequired',
	save: 'user.settings.integrations.caldav.saveAndChoose',
}
const isCaldav = computed(() => props.provider === 'caldav')
const texts = computed(() => isCaldav.value ? PASSWORD_TEXTS : TOKEN_TEXTS)

const errors = ref<{
	server?: string,
	username?: string,
	credential?: string,
}>({})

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
				username: username.value,
				title: title.value,
				credential: token.value,
			},
		})
	} catch (e) {
		const invalid = parseValidationErrors(e as ValidationError)
		errors.value = {
			server: 'server' in invalid ? t(`user.settings.integrations.${props.provider}.serverInvalid`) : undefined,
			username: 'username' in invalid ? t('project.integrations.caldav.usernameInvalid') : undefined,
			credential: 'credential' in invalid ? t(texts.value.required) : undefined,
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
				:required="provider !== 'github'"
			/>
			<p
				id="integration-account-server-help"
				class="help"
			>
				{{ $t(`user.settings.integrations.${provider}.serverHint`) }}
			</p>
			<FormField
				v-if="isCaldav"
				id="integration-account-username"
				v-model="username"
				:label="$t('user.auth.username')"
				:error="errors.username"
				type="text"
				autocomplete="off"
				maxlength="250"
				required
			/>
		</template>
		<FormField
			id="integration-account-token"
			v-model="token"
			:label="$t(texts.label)"
			:placeholder="account ? $t(texts.keep) : undefined"
			:error="errors.credential"
			aria-describedby="integration-account-token-help"
			type="password"
			:autocomplete="isCaldav ? 'new-password' : 'off'"
			:required="account === undefined"
		/>
		<p
			id="integration-account-token-help"
			class="help"
		>
			{{ $t(provider === 'caldav'
				? 'project.integrations.caldav.passwordHint'
				: `user.settings.integrations.${provider}.tokenHint`) }}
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
				{{ account ? $t('misc.save') : $t(texts.save) }}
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
