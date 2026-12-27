<script setup lang="ts">
import {onMounted, ref} from 'vue'
import {useRouter} from 'vue-router'
import {useI18n} from 'vue-i18n'

import {useFinishIntegrationConnectMutation} from '@/client/queries/projectIntegrations'
import {isRequestContextAbort} from '@/client/requestContext'
import Message from '@/components/misc/Message.vue'
import {useTitle} from '@/composables/useTitle'
import {getErrorText} from '@/message'

const props = defineProps<{
	code?: string,
	state?: string,
}>()

defineOptions({name: 'OutlookCallback'})

const {t} = useI18n({useScope: 'global'})
const router = useRouter()
const finishMutation = useFinishIntegrationConnectMutation()
const errorMessage = ref('')

useTitle(() => t('project.integrations.outlook.name'))

onMounted(async () => {
	const {code, state} = props
	if (!code || !state) {
		errorMessage.value = t('project.integrations.outlook.accessDenied')
		return
	}
	try {
		const {project_id} = await finishMutation.mutateAsync({
			code,
			state,
		})
		await router.replace({
			name: 'project.settings.integrations',
			params: {projectId: project_id},
		})
	} catch (e) {
		if (!isRequestContextAbort(e)) {
			errorMessage.value = getErrorText(e)
		}
	}
})
</script>

<template>
	<div class="content">
		<template v-if="errorMessage">
			<h1>{{ $t('project.integrations.outlook.connectFailed') }}</h1>
			<Message
				variant="danger"
				class="mbe-4"
			>
				{{ errorMessage }}
			</Message>
			<p>{{ $t('project.integrations.outlook.retry') }}</p>
			<XButton :to="{name: 'projects.index'}">
				{{ $t('project.projects') }}
			</XButton>
		</template>
		<p v-else>
			{{ $t('project.integrations.outlook.connecting') }}
		</p>
	</div>
</template>
