<template>
	<ProjectWrapper
		class="project-planner"
		:is-loading-project="isLoadingProject"
		:project-id
		:view-id
	>
		<template #default>
			<PlannerBoard :scope="scope" />
		</template>
	</ProjectWrapper>
</template>

<script setup lang="ts">
import {computed} from 'vue'

import ProjectWrapper from '@/components/project/ProjectWrapper.vue'
import PlannerBoard from '@/views/planner/PlannerBoard.vue'
import type {PlannerScope} from '@/views/planner/helpers/plannerAccess'
import type {ProjectView} from '@/client/generated'

const props = defineProps<{
	isLoadingProject: boolean,
	projectId: number,
	viewId: number,
	view: ProjectView,
}>()

// The planner shows this view's tasks only, and creates new ones in its project.
const scope = computed<PlannerScope>(() => ({
	projectId: props.projectId,
	viewId: props.viewId,
	view: props.view,
}))
</script>
