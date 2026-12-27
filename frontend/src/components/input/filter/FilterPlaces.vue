<template>
	<div>
		<Multiselect
			v-model="selected"
			multiple
			show-empty
			label="title"
			:close-after-select="false"
			:loading="isPending"
			:placeholder="$t('filters.simple.placePlaceholder')"
			:aria-label="$t('place.title')"
			:search-results="foundPlaces"
			:search-delay="10"
			@update:modelValue="emitIds"
			@search="query = $event"
		/>
		<XButton
			variant="secondary"
			icon="location-crosshairs"
			class="near-me"
			:loading="isLocating"
			:aria-disabled="!canLocate || undefined"
			@click="selectNearby"
		>
			{{ $t('filters.simple.nearMe') }}
		</XButton>
		<div role="status">
			<p
				v-if="notice"
				class="help"
			>
				{{ notice }}
			</p>
		</div>
		<p
			v-if="positionError"
			class="help is-danger"
			role="alert"
		>
			{{ $t(`place.position.${positionError}`) }}
		</p>
	</div>
</template>

<script setup lang="ts">
import {computed, onScopeDispose, ref, watch} from 'vue'
import {useI18n} from 'vue-i18n'

import XButton from '@/components/input/Button.vue'
import Multiselect from '@/components/input/Multiselect.vue'
import {usePlaces} from '@/composables/usePlaces'
import {getCurrentPosition, PositionError, type PositionErrorKind} from '@/composables/usePosition'
import {isNearSpot} from '@/helpers/geo'

type SelectedPlace = {
	id: number
	title: string
}

const props = defineProps<{
	modelValue: number[]
}>()

const emit = defineEmits<{
	'update:modelValue': [ids: number[]]
}>()

const {t} = useI18n({useScope: 'global'})
const {
	places,
	isPending,
	isLoaded,
	getPlaceById,
	filterPlacesByQuery,
} = usePlaces()

const query = ref('')
const foundPlaces = computed<SelectedPlace[]>(() => filterPlacesByQuery(selected.value, query.value)
	.map(({id, title}) => ({
		id,
		title,
	})))

// A copy, because the multiselect changes the array it gets.
const selected = ref<SelectedPlace[]>([])
watch([() => props.modelValue, places], ([ids]) => {
	selected.value = ids.map(id => ({
		id,
		title: getPlaceById(id)?.title ?? t('filters.simple.unknownPlace', {id}),
	}))
}, {immediate: true})

function emitIds() {
	emit('update:modelValue', selected.value.map(({id}) => id))
}

// Every request gets a number, so an answer the user no longer waits for is dropped.
let locateId = 0
const isLocating = ref(false)
const canLocate = computed(() => isLoaded.value && !isLocating.value)
const notice = ref('')
const positionError = ref<PositionErrorKind | null>(null)

function forgetSearch() {
	locateId++
	isLocating.value = false
	notice.value = ''
	positionError.value = null
}

async function selectNearby() {
	if (!canLocate.value) return
	forgetSearch()
	if (places.value.length === 0) {
		notice.value = t('place.none')
		return
	}

	const id = locateId
	isLocating.value = true
	try {
		const position = await getCurrentPosition()
		if (id !== locateId) return
		const near = places.value.filter(({spots}) => spots.some(spot => isNearSpot(position, spot)))
		if (near.length > 0) {
			emit('update:modelValue', near.map(place => place.id))
		} else {
			notice.value = t('filters.simple.noPlaceNear')
		}
	} catch (e) {
		if (id !== locateId) return
		positionError.value = e instanceof PositionError ? e.kind : 'unavailable'
	}
	isLocating.value = false
}

// Picked by hand meanwhile, which wins over the device.
watch(() => props.modelValue.join(), forgetSearch)
onScopeDispose(forgetSearch)
</script>

<style lang="scss" scoped>
.near-me {
	margin-block-start: .5rem;
}
</style>
