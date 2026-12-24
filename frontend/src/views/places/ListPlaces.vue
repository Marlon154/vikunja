<template>
	<div
		class="loader-container is-max-width-desktop"
		:class="{'is-loading': showLoading}"
	>
		<XButton
			ref="newButton"
			:to="{name: 'places.create'}"
			class="is-pulled-end"
			icon="plus"
		>
			{{ $t('place.create.title') }}
		</XButton>

		<div class="content">
			<h1>{{ $t('place.title') }}</h1>
			<p>{{ $t('place.description') }}</p>
			<p>
				{{ $t('place.visibility') }}
				{{ $t('place.hintsWhileOpen') }}
			</p>
			<p>
				<RouterLink :to="{name: 'nearby.index'}">
					{{ $t('place.nearby.description') }}
				</RouterLink>
			</p>

			<Card
				v-if="places.length > 0"
				:padding="false"
				:has-content="false"
			>
				<ul class="places">
					<li
						v-for="place in places"
						:key="place.id"
						v-cy="'place'"
						class="place"
					>
						<div class="place__text">
							<p class="place__title">
								{{ place.title }}
							</p>
							<p class="place__spots">
								{{ describeSpots(place) }}
							</p>
						</div>
						<BaseButton
							class="place__action"
							:aria-label="`${$t('place.edit.title')}: ${place.title}`"
							@click="placeToEdit = place"
						>
							<Icon icon="pen" />
						</BaseButton>
						<BaseButton
							class="place__action is-danger"
							:aria-label="`${$t('place.delete.title')}: ${place.title}`"
							:aria-disabled="deletePlace.isPending.value || undefined"
							@click="placeToDelete = place"
						>
							<Icon icon="trash-alt" />
						</BaseButton>
					</li>
				</ul>
			</Card>
			<p
				v-else-if="isLoaded"
				class="has-text-centered has-text-grey is-italic"
			>
				{{ $t('place.none') }}
			</p>
		</div>

		<PlaceFormModal
			v-if="placeToEdit"
			:key="placeToEdit.id"
			:place="placeToEdit"
			@saved="placeToEdit = null"
			@close="placeToEdit = null"
		/>

		<Modal
			:enabled="placeToDelete !== null"
			@close="placeToDelete = null"
			@submit="confirmDelete()"
		>
			<template #header>
				<span>{{ $t('place.delete.title') }}</span>
			</template>
			<template #text>
				<p>{{ $t('place.delete.text', {place: placeToDelete?.title}) }}</p>
			</template>
		</Modal>
	</div>
</template>

<script setup lang="ts">
import {ref, type ComponentPublicInstance} from 'vue'
import {useI18n} from 'vue-i18n'

import {useDeletePlaceMutation, type PlaceResponse} from '@/client/queries/places'
import BaseButton from '@/components/base/BaseButton.vue'
import PlaceFormModal from '@/components/places/PlaceFormModal.vue'
import {useDelayedLoading} from '@/composables/useDelayedLoading'
import {captureFocus} from '@/composables/useFocusAfterRemoval'
import {usePlaces} from '@/composables/usePlaces'
import {useTitle} from '@/composables/useTitle'

defineOptions({name: 'ListPlaces'})

const {t} = useI18n({useScope: 'global'})
useTitle(() => t('place.title'))

const {places, isPending, isLoaded} = usePlaces()
const showLoading = useDelayedLoading(isPending)

const placeToEdit = ref<PlaceResponse | null>(null)
const placeToDelete = ref<PlaceResponse | null>(null)
const deletePlace = useDeletePlaceMutation()
const newButton = ref<ComponentPublicInstance | null>(null)

function describeSpots({spots}: PlaceResponse): string {
	const addresses = spots.map(({address}) => address).filter(Boolean)
	return addresses.length === spots.length && spots.length > 0
		? addresses.join(' · ')
		: t('place.spotCount', spots.length)
}

async function confirmDelete() {
	const place = placeToDelete.value
	if (!place || deletePlace.isPending.value) return
	placeToDelete.value = null
	const restoreFocus = captureFocus()
	try {
		await deletePlace.mutateAsync(place.id)
	} catch {
		return
	}
	await restoreFocus(() => newButton.value?.$el as HTMLElement | undefined)
}
</script>

<style lang="scss" scoped>
.places {
	margin: 0;
	padding: 0;
	list-style: none;
}

.place {
	display: flex;
	align-items: center;
	gap: .25rem;
	margin: 0;
	padding: .5rem 1rem;

	+ .place {
		border-block-start: 1px solid var(--grey-200);
	}
}

.place__text {
	flex: 1;
	min-inline-size: 0;
}

.place__text p {
	margin: 0;
	overflow-wrap: anywhere;
}

.place__title {
	font-weight: 600;
}

.place__spots {
	color: var(--grey-500);
	font-size: .85rem;
}

.place__action {
	padding: .5rem;
	color: var(--grey-500);

	&:hover,
	&:focus-visible {
		color: var(--primary);
	}

	&.is-danger:hover,
	&.is-danger:focus-visible {
		color: var(--danger);
	}
}
</style>
