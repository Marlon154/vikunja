<template>
	<PlaceFormModal
		@saved="router.push({name: 'places.index'})"
		@close="goBack()"
	/>
</template>

<script setup lang="ts">
import {useI18n} from 'vue-i18n'
import {useRouter} from 'vue-router'

import PlaceFormModal from '@/components/places/PlaceFormModal.vue'
import {useGoBack} from '@/composables/useGoBack'
import {useTitle} from '@/composables/useTitle'

defineOptions({name: 'NewPlace'})

const {t} = useI18n({useScope: 'global'})
useTitle(() => t('place.create.title'))

const router = useRouter()
const goBack = useGoBack()
</script>
