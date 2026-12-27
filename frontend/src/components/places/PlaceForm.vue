<template>
	<form
		ref="formElement"
		class="place-form"
		novalidate
		@submit.prevent="submit"
	>
		<!-- Not v-focus: opening the dialog would move the focus on to its close button. -->
		<FormField
			v-model="title"
			:autofocus="!isMobile"
			:label="$t('label.attributes.title')"
			:placeholder="$t('place.titlePlaceholder')"
			:maxlength="MAX_PLACE_TITLE_LENGTH"
			:aria-describedby="visibilityId"
			:error="showErrors && validation.isTitleMissing ? $t('label.create.titleRequired') : null"
			type="text"
		/>
		<p
			:id="visibilityId"
			class="help place-form__hint"
		>
			{{ $t('place.visibility') }}
		</p>

		<h2 class="place-form__heading">
			{{ $t('place.spots.title') }}
		</h2>
		<p>{{ $t('place.spots.description') }}</p>

		<PlaceSpotFields
			v-for="(spot, index) in spots"
			:key="spot.key"
			ref="spotFields"
			:model-value="spot"
			:number="index + 1"
			:can-search="configStore.places.search_enabled"
			:errors="showErrors ? validation.spotErrors.get(spot.key) : undefined"
			@update:modelValue="replaceSpot"
			@focusin="activeKey = spot.key"
			@remove="removeSpot(spot.key)"
		/>

		<XButton
			ref="addButton"
			variant="secondary"
			icon="plus"
			:aria-disabled="isFull || undefined"
			@click="addSpot"
		>
			{{ $t('place.spots.add') }}
		</XButton>

		<div
			v-if="configStore.places.map_tile_url"
			class="place-form__map"
		>
			<!-- Loading the map tells its host where the spots are, so only the user may start it. -->
			<XButton
				variant="secondary"
				icon="location-dot"
				:aria-describedby="mapHost ? mapSourceId : undefined"
				@click="isMapShown = !isMapShown"
			>
				{{ isMapShown ? $t('place.map.hide') : $t('place.map.show') }}
			</XButton>
			<p
				v-if="mapHost"
				:id="mapSourceId"
				class="help place-form__hint"
			>
				{{ $t('place.map.source', {host: mapHost}) }}
			</p>
			<p
				v-if="isMapShown"
				class="place-form__map-hint"
			>
				{{ $t('place.map.hint', {number: activeNumber}) }}
			</p>
			<PlaceMap
				v-if="isMapShown"
				:spots="mapSpots"
				:active-key="activeSpot?.key"
				:tile-url="configStore.places.map_tile_url"
				:attribution="configStore.places.map_attribution"
				editable
				@pick="pickOnMap"
				@move="moveSpot"
				@select="key => activeKey = key"
			/>
		</div>

		<!-- Leaving the position field can show an error, which would move the button away from under the click. -->
		<div
			class="place-form__actions"
			@mousedown.prevent
		>
			<XButton
				variant="secondary"
				@click="emit('cancel')"
			>
				{{ $t('misc.cancel') }}
			</XButton>
			<XButton
				type="submit"
				:loading="saving"
			>
				{{ place ? $t('misc.save') : $t('misc.create') }}
			</XButton>
		</div>
	</form>
</template>

<script setup lang="ts">
import {computed, nextTick, ref, useId, type ComponentPublicInstance} from 'vue'

import type {PlaceInput, PlaceResponse} from '@/client/queries/places'
import FormField from '@/components/input/FormField.vue'
import {useIsMobile} from '@/composables/useIsMobile'
import {formatCoordinates, parseCoordinates, type Coordinates} from '@/helpers/geo'
import {
	DEFAULT_SPOT_RADIUS,
	MAX_PLACE_TITLE_LENGTH,
	MAX_SPOTS_PER_PLACE,
} from '@/helpers/places'
import {useConfigStore} from '@/stores/config'

import PlaceMap from './AsyncPlaceMap'
import PlaceSpotFields from './PlaceSpotFields.vue'
import {createSpotDraft, createSpotDrafts, validatePlaceDraft, type SpotDraft} from './placeDraft'

// Seeds its draft once, so key it by the place.
const props = defineProps<{
	/** The place to edit, none to create one */
	place?: PlaceResponse | null
	initialTitle?: string
	saving?: boolean
}>()

const emit = defineEmits<{
	submit: [input: PlaceInput]
	cancel: []
}>()

defineOptions({name: 'PlaceForm'})

const configStore = useConfigStore()
const isMobile = useIsMobile()

const visibilityId = useId()
const mapSourceId = useId()
const formElement = ref<HTMLFormElement | null>(null)
const spotFields = ref<InstanceType<typeof PlaceSpotFields>[]>([])
const addButton = ref<ComponentPublicInstance | null>(null)

function createDraft() {
	return {
		title: props.place?.title ?? props.initialTitle ?? '',
		spots: createSpotDrafts(props.place),
	}
}
const draft = createDraft()
const title = ref(draft.title)
const spots = ref<SpotDraft[]>(draft.spots)
const showErrors = ref(false)
const validation = computed(() => validatePlaceDraft(title.value, spots.value))

const isFull = computed(() => spots.value.length >= MAX_SPOTS_PER_PLACE)

function replaceSpot(spot: SpotDraft) {
	spots.value = spots.value.map(existing => existing.key === spot.key ? spot : existing)
}

async function addSpot() {
	if (isFull.value) return
	const spot = createSpotDraft()
	spots.value = [...spots.value, spot]
	activeKey.value = spot.key
	await nextTick()
	spotFields.value.at(-1)?.focus()
}

async function removeSpot(key: number) {
	spots.value = spots.value.filter(spot => spot.key !== key)
	await nextTick()
	// The clicked button is gone.
	;(addButton.value?.$el as HTMLElement | undefined)?.focus()
}

// The spot a click on the map is for.
const activeKey = ref<number | null>(null)
const activeSpot = computed(() => spots.value.find(spot => spot.key === activeKey.value) ?? spots.value[0])
const activeNumber = computed(() => Math.max(1, spots.value.indexOf(activeSpot.value) + 1))

const mapSpots = computed(() => spots.value.flatMap(({key, positionText, radius}, index) => {
	const {coordinates} = parseCoordinates(positionText)
	return coordinates
		? [{
			...coordinates,
			key,
			number: index + 1,
			radius: radius || DEFAULT_SPOT_RADIUS,
		}]
		: []
}))

const isMapShown = ref(false)
const mapHost = computed(() => {
	try {
		// {s} is one of several servers with the same content.
		return new URL(configStore.places.map_tile_url.replace('//{s}.', '//').replace('{s}', 'a')).hostname
	} catch {
		return ''
	}
})

function moveSpot(key: number, coordinates: Coordinates) {
	const spot = spots.value.find(candidate => candidate.key === key)
	if (!spot) return
	replaceSpot({
		...spot,
		positionText: formatCoordinates(coordinates),
	})
}

function pickOnMap(coordinates: Coordinates) {
	if (activeSpot.value) {
		moveSpot(activeSpot.value.key, coordinates)
		return
	}
	spots.value = [{
		...createSpotDraft(),
		positionText: formatCoordinates(coordinates),
	}]
}

async function submit() {
	if (props.saving) return
	if (validation.value.input) {
		emit('submit', validation.value.input)
		return
	}
	showErrors.value = true
	await nextTick()
	formElement.value?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
}
</script>

<style lang="scss" scoped>
.place-form__heading {
	margin-block: 1.5rem .5rem;
	font-size: 1.25rem;
}

.place-form__hint {
	color: var(--grey-500);
}

.place-form__map {
	margin-block-start: 1.5rem;
}

.place-form__map-hint {
	margin-block: 1rem .5rem;
}

.place-form__actions {
	display: flex;
	flex-wrap: wrap;
	justify-content: flex-end;
	gap: .5rem;
	margin-block-start: 1.5rem;
}
</style>
