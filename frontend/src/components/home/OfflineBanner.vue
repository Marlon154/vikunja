<template>
	<div
		v-if="visible"
		v-cy="'offline-banner'"
		class="offline-banner"
		role="status"
	>
		<p v-if="!online">
			{{ $t('offline.banner') }}
		</p>
		<p v-if="pendingChanges > 0">
			{{ $t('offline.pending', {count: pendingChanges}, pendingChanges) }}
		</p>
	</div>
</template>

<script lang="ts" setup>
import {computed} from 'vue'

import {useOnline} from '@/composables/useOnline'
import {outboxEntries} from '@/client/offline/outbox'
import {offlineOwner} from '@/client/offline/owner'
import {useAuthStore} from '@/stores/auth'

const online = useOnline()
const authStore = useAuthStore()

// Changes another account left on this device stay queued for it and are none of this user's.
const pendingChanges = computed(() => {
	const owner = offlineOwner(authStore.session)
	return outboxEntries.value.filter(entry => entry.owner === owner).length
})

const visible = computed(() => authStore.authenticated && (!online.value || pendingChanges.value > 0))
</script>

<style lang="scss" scoped>
.offline-banner {
	max-inline-size: calc(100% - 1.5rem);
	margin: 0 .75rem .75rem;
	padding: .5rem 1rem;
	background: var(--grey-800);
	border-radius: $radius;
	box-shadow: var(--shadow-md);
	font-size: .9rem;
	color: var(--grey-50);
	text-align: center;
}
</style>
