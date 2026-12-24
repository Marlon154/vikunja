<template>
	<div
		ref="root"
		class="content is-max-width-desktop"
	>
		<h1>{{ $t('place.nearby.title') }}</h1>

		<template v-if="!isEnabled">
			<p>{{ $t('place.nearby.description') }}</p>
			<p>{{ $t('place.nearby.privacy') }}</p>
			<p>{{ $t('place.nearby.hint') }}</p>
			<XButton
				icon="location-crosshairs"
				@click="setEnabled(true)"
			>
				{{ $t('place.spots.useMyPosition') }}
			</XButton>
		</template>

		<!-- Always there, so a screen reader announces what changes in it. -->
		<div role="status">
			<p
				v-if="isLocating"
				class="nearby__loading"
			>
				<span class="loader" />
				{{ $t('place.nearby.locating') }}
			</p>
			<Message
				v-else-if="shownError"
				variant="warning"
				class="mbe-4"
			>
				{{ $t(`place.position.${shownError}`) }}
			</Message>
			<p
				v-else-if="position && isLoadingPlaces"
				class="nearby__loading"
			>
				<span class="loader" />
				{{ $t('misc.loading') }}
			</p>
			<Message
				v-else-if="position && arePlacesUnavailable"
				variant="danger"
				class="mbe-4"
			>
				{{ placesError ? getErrorText(placesError) : $t('place.nearby.placesUnavailable') }}
			</Message>
			<p v-else-if="position && hasPlacesWithPosition && nearbyPlaces.length === 0">
				{{ $t('place.nearby.nothingNear') }}
			</p>
		</div>
		<XButton
			v-if="shownError && shownError !== 'insecure'"
			class="mbe-4"
			@click="retry"
		>
			{{ $t('project.background.retry') }}
		</XButton>

		<XButton
			v-if="position && arePlacesUnavailable"
			class="mbe-4"
			@click="refreshPlaces"
		>
			{{ $t('project.background.retry') }}
		</XButton>

		<p v-if="hasPlacesWithPosition === false">
			{{ $t('place.nearby.noPosition') }}
			<RouterLink :to="{name: 'places.index'}">
				{{ $t('place.title') }}
			</RouterLink>
		</p>

		<template v-if="nearbyPlaces.length > 0">
			<div
				v-if="areTasksUnavailable"
				class="mbe-4"
			>
				<Message
					variant="danger"
					class="mbe-2"
				>
					{{ tasksError ? getErrorText(tasksError) : $t('place.nearby.tasksUnavailable') }}
				</Message>
				<XButton @click="refreshTasks">
					{{ $t('project.background.retry') }}
				</XButton>
			</div>
			<section
				v-for="{place, distance, tasks} in nearbyPlaces"
				:key="place.id"
				v-cy="'nearbyPlace'"
				class="nearby__place"
				:aria-labelledby="`nearby-place-${place.id}`"
			>
				<h2
					:id="`nearby-place-${place.id}`"
					class="nearby__title"
				>
					<Icon icon="location-dot" />
					<span>{{ place.title }}</span>
				</h2>
				<p class="nearby__distance">
					{{ $t('place.nearby.away', {distance: formatDistance(distance)}) }}
				</p>
				<Card
					v-if="tasks.length > 0"
					:padding="false"
					:has-content="false"
				>
					<ul class="p-2 tasks nearby__tasks">
						<li
							v-for="task in tasks"
							:key="task.id"
						>
							<SingleTaskInProject
								:the-task="task"
								show-project
								:can-mark-as-done="canMarkAsDone(task)"
							/>
						</li>
					</ul>
				</Card>
				<p
					v-else-if="isLoadingTasks"
					class="nearby__loading"
				>
					<span class="loader" />
					{{ $t('misc.loading') }}
				</p>
				<p v-else-if="!areTasksUnavailable">
					{{ $t('place.nearby.noTasks') }}
				</p>
			</section>
		</template>
		<template v-else-if="closestPlaces.length > 0">
			<h2 class="nearby__title">
				{{ $t('place.nearby.closest') }}
			</h2>
			<Card
				:padding="false"
				:has-content="false"
			>
				<ul class="nearby__closest">
					<li
						v-for="{place, distance} in closestPlaces"
						:key="place.id"
						v-cy="'closestPlace'"
					>
						<span class="nearby__closest-title">{{ place.title }}</span>
						<span class="nearby__distance">{{ formatDistance(distance) }}</span>
					</li>
				</ul>
			</Card>
		</template>

		<div
			v-if="isEnabled"
			class="nearby__footer"
		>
			<p>{{ $t('place.nearby.privacy') }}</p>
			<p>{{ $t('place.nearby.hint') }}</p>
			<XButton
				variant="secondary"
				@click="setEnabled(false)"
			>
				{{ $t('place.nearby.turnOff') }}
			</XButton>
		</div>
	</div>
</template>

<script setup lang="ts">
import {computed, onBeforeUpdate, onMounted, onUpdated, ref} from 'vue'
import {useI18n} from 'vue-i18n'

import type {TaskResponse} from '@/client/queries/tasks'
import Card from '@/components/misc/Card.vue'
import Message from '@/components/misc/Message.vue'
import SingleTaskInProject from '@/components/tasks/partials/SingleTaskInProject.vue'
import {focusIsLost} from '@/composables/useFocusAfterRemoval'
import {useNearby} from '@/composables/useNearby'
import {usePosition} from '@/composables/usePosition'
import {useProjects} from '@/composables/useProjects'
import {useTitle} from '@/composables/useTitle'
import {PERMISSIONS} from '@/constants/permissions'
import {formatDistance} from '@/helpers/formatDistance'
import {getErrorText} from '@/message'

defineOptions({name: 'NearbyPlaces'})

const MAX_CLOSEST = 5

const {t} = useI18n({useScope: 'global'})
useTitle(() => t('place.nearby.title'))

const {isEnabled, setEnabled, position, error, isLocating, retry} = usePosition()
const {
	hasPlacesWithPosition,
	isLoadingPlaces,
	arePlacesUnavailable,
	placesError,
	refreshPlaces,
	placesByDistance,
	nearbyPlaces,
	isLoadingTasks,
	areTasksUnavailable,
	tasksError,
	refreshTasks,
} = useNearby()

// The last position still counts while a new one takes too long.
const shownError = computed(() => position.value ? null : error.value)
const closestPlaces = computed(() => placesByDistance.value.slice(0, MAX_CLOSEST))

const projectList = useProjects()
const canMarkAsDone = (task: TaskResponse) =>
	(projectList.projects[task.project_id]?.max_permission ?? 0) > PERMISSIONS.READ

onMounted(refreshTasks)

// Every state has other buttons, so the one just clicked may be gone.
const root = ref<HTMLElement | null>(null)
let hadFocus = false
onBeforeUpdate(() => {
	hadFocus = root.value?.contains(document.activeElement) ?? false
})
onUpdated(() => {
	if (hadFocus && focusIsLost(null)) document.getElementById('main-content')?.focus({preventScroll: true})
})
</script>

<style lang="scss" scoped>
.nearby__loading {
	display: flex;
	align-items: center;
	gap: .5rem;
}

.nearby__place {
	margin-block-end: 2rem;
}

.nearby__title {
	display: flex;
	align-items: baseline;
	gap: .5rem;
	margin-block-end: .25rem;
	font-size: 1.25rem;
	overflow-wrap: anywhere;
}

.nearby__distance {
	color: var(--text-muted);
	font-size: .85rem;
}

.nearby__place .nearby__distance {
	margin-block-end: .5rem;
}

.nearby__tasks,
.nearby__closest {
	margin: 0;
	list-style: none;
}

.nearby__closest li {
	display: flex;
	align-items: baseline;
	justify-content: space-between;
	gap: 1rem;
	margin: 0;
	padding: .5rem 1rem;

	+ li {
		border-block-start: 1px solid var(--grey-200);
	}
}

.nearby__closest-title {
	overflow-wrap: anywhere;
}

.nearby__closest .nearby__distance {
	white-space: nowrap;
}

.nearby__footer {
	margin-block-start: 2rem;
	color: var(--text-muted);
	font-size: .85rem;
}
</style>
