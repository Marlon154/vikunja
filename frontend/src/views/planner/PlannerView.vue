<template>
	<PlannerBoard />
</template>

<script setup lang="ts">
import {onMounted, watchEffect} from 'vue'
import {useI18n} from 'vue-i18n'

import PlannerBoard from './PlannerBoard.vue'
import {setTitle} from '@/helpers/setTitle'
import {useBaseStore} from '@/stores/base'

const {t} = useI18n({useScope: 'global'})
const baseStore = useBaseStore()

// Standalone page: drop any stale project so the app header shows the planner
// title instead of the last visited project.
onMounted(() => baseStore.setCurrentProject(null))

watchEffect(() => setTitle(t('planner.title')))
</script>
