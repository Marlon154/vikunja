<template>
	<fieldset class="spot">
		<legend class="label spot__legend">
			{{ $t('place.spots.spot', {number}) }}
		</legend>
		<BaseButton
			class="spot__remove"
			:aria-label="$t('place.spots.remove', {number})"
			@click="emit('remove')"
		>
			<Icon icon="trash-alt" />
		</BaseButton>

		<FormField
			v-slot="{id}"
			:label="$t('place.spots.address')"
		>
			<div class="spot__row">
				<input
					:id="id"
					ref="addressInput"
					:value="modelValue.address"
					class="input"
					type="text"
					autocomplete="off"
					:maxlength="MAX_SPOT_ADDRESS_LENGTH"
					:aria-describedby="canSearch ? searchHintId : undefined"
					@input="update({address: inputValue($event)})"
					@keydown.enter="searchOnEnter"
				>
				<XButton
					v-if="canSearch"
					variant="secondary"
					icon="search"
					:loading="isSearching"
					:aria-disabled="isSearching || !isSearchable || undefined"
					@click="search"
				>
					{{ $t('place.spots.search') }}
				</XButton>
			</div>
		</FormField>
		<template v-if="canSearch">
			<p
				:id="searchHintId"
				class="help spot__hint"
			>
				{{ $t('place.spots.searchHint') }}
			</p>
			<div role="status">
				<p
					v-if="results"
					class="help"
				>
					{{ $t('place.spots.searchResults', results.length) }}
				</p>
			</div>
			<ul
				v-if="results?.length"
				class="spot__results"
			>
				<li
					v-for="(result, index) in results"
					:key="index"
				>
					<BaseButton
						class="spot__result"
						@click="choose(result)"
					>
						{{ result.address }}
					</BaseButton>
				</li>
			</ul>
			<p
				v-if="searchError"
				class="help is-danger"
				role="alert"
			>
				{{ searchError }}
			</p>
		</template>

		<FormField
			v-slot="{id, errorId}"
			:label="$t('place.spots.position')"
			:error="positionError"
		>
			<div class="spot__row">
				<input
					:id="id"
					:value="modelValue.positionText"
					class="input"
					type="text"
					dir="auto"
					autocomplete="off"
					:placeholder="$t('place.spots.positionPlaceholder')"
					:aria-invalid="positionError ? true : undefined"
					:aria-describedby="[positionHintId, errorId].filter(Boolean).join(' ')"
					@input="onPositionInput"
					@change="tidyPosition"
				>
				<XButton
					variant="secondary"
					icon="location-crosshairs"
					:loading="isLocating"
					:aria-disabled="isLocating || undefined"
					@click="useMyPosition"
				>
					{{ $t('place.spots.useMyPosition') }}
				</XButton>
			</div>
		</FormField>
		<p
			:id="positionHintId"
			class="help spot__hint"
		>
			{{ $t('place.spots.positionHint') }}
		</p>
		<p
			v-if="locateError"
			class="help is-danger"
			role="alert"
		>
			{{ $t(`place.position.${locateError}`) }}
		</p>
		<div role="status">
			<p
				v-if="accuracy !== null && accuracy > IMPRECISE_FROM"
				class="help spot__hint"
			>
				{{ $t('place.spots.accuracy', {meters: Math.round(accuracy)}) }}
			</p>
		</div>

		<FormField
			:model-value="modelValue.radius"
			:label="$t('place.spots.radius')"
			type="number"
			inputmode="numeric"
			step="1"
			:min="MIN_SPOT_RADIUS"
			:max="MAX_SPOT_RADIUS"
			:placeholder="String(DEFAULT_SPOT_RADIUS)"
			:aria-describedby="radiusHintId"
			:error="errors?.radius
				? $t('place.spots.radiusInvalid', {min: MIN_SPOT_RADIUS, max: MAX_SPOT_RADIUS})
				: null"
			@update:modelValue="value => update({radius: value === '' ? '' : Number(value)})"
		/>
		<p
			:id="radiusHintId"
			class="help spot__hint"
		>
			{{ $t('place.spots.radiusHint') }}
		</p>
	</fieldset>
</template>

<script setup lang="ts">
import {computed, onScopeDispose, ref, useId, watch} from 'vue'
import {useI18n} from 'vue-i18n'

import type {PlaceSearchResult} from '@/client/generated'
import {useSearchAddressMutation} from '@/client/queries/places'
import {isRequestContextAbort} from '@/client/requestContext'
import BaseButton from '@/components/base/BaseButton.vue'
import FormField from '@/components/input/FormField.vue'
import {getCurrentPosition, PositionError, type PositionErrorKind} from '@/composables/usePosition'
import {formatCoordinates, parseCoordinates, type CoordinatesProblem} from '@/helpers/geo'
import {
	DEFAULT_SPOT_RADIUS,
	MAX_SPOT_ADDRESS_LENGTH,
	MAX_SPOT_RADIUS,
	MIN_SPOT_RADIUS,
} from '@/helpers/places'
import {getErrorText} from '@/message'

import type {SpotDraft, SpotErrors} from './placeDraft'

const props = defineProps<{
	modelValue: SpotDraft
	number: number
	/** Whether the server can look up addresses */
	canSearch: boolean
	/** What is wrong, once the user tried to save */
	errors?: SpotErrors
}>()

const emit = defineEmits<{
	'update:modelValue': [value: SpotDraft]
	remove: []
}>()

defineOptions({name: 'PlaceSpotFields'})

const {t} = useI18n({useScope: 'global'})

const MIN_SEARCH_LENGTH = 3
const MAX_SEARCH_LENGTH = 200
const IMPRECISE_FROM = 100
const POSITION_ERRORS: Record<CoordinatesProblem, string> = {
	empty: 'place.spots.positionMissing',
	invalid: 'place.spots.positionInvalid',
	'out-of-range': 'place.spots.positionOutOfRange',
	'short-link': 'place.spots.positionShortLink',
}

const searchHintId = useId()
const positionHintId = useId()
const radiusHintId = useId()
const addressInput = ref<HTMLInputElement | null>(null)

const inputValue = (event: Event) => (event.target as HTMLInputElement).value

function update(change: Partial<SpotDraft>) {
	emit('update:modelValue', {
		...props.modelValue,
		...change,
	})
}

const typedProblem = ref<CoordinatesProblem | null>(null)
const positionError = computed(() => {
	const problem = props.errors?.position ?? typedProblem.value
	return problem ? t(POSITION_ERRORS[problem]) : null
})

/** Shows a link as the coordinates in it. */
function tidyPosition(event: Event) {
	const {coordinates, problem} = parseCoordinates(inputValue(event))
	// An empty field is only wrong when saving.
	typedProblem.value = problem === 'empty' ? null : problem
	if (coordinates) update({positionText: formatCoordinates(coordinates)})
}

function onPositionInput(event: Event) {
	update({positionText: inputValue(event)})
	if ((event as InputEvent).inputType?.startsWith('insertFrom')) tidyPosition(event)
}

// Every request gets a number, so an answer the user no longer waits for is dropped.
let locateId = 0
const isLocating = ref(false)
const locateError = ref<PositionErrorKind | null>(null)
const accuracy = ref<number | null>(null)
let locatedText: string | null = null

async function useMyPosition() {
	if (isLocating.value) return
	const id = ++locateId
	isLocating.value = true
	locateError.value = null
	accuracy.value = null
	try {
		const position = await getCurrentPosition()
		if (id !== locateId) return
		locatedText = formatCoordinates(position)
		accuracy.value = position.accuracy
		typedProblem.value = null
		update({positionText: locatedText})
	} catch (e) {
		if (id !== locateId) return
		locateError.value = e instanceof PositionError ? e.kind : 'unavailable'
	}
	isLocating.value = false
}

watch(() => props.modelValue.positionText, text => {
	if (parseCoordinates(text).coordinates) typedProblem.value = null
	if (text === locatedText) return
	// Typed or picked on the map meanwhile, which wins over the device.
	locateId++
	isLocating.value = false
	locateError.value = null
	accuracy.value = null
})

const searchMutation = useSearchAddressMutation()
let searchId = 0
const isSearching = ref(false)
const results = ref<Required<PlaceSearchResult>[] | null>(null)
const searchError = ref<string | null>(null)
const searchText = computed(() => props.modelValue.address.trim())
const isSearchable = computed(() =>
	searchText.value.length >= MIN_SEARCH_LENGTH && searchText.value.length <= MAX_SEARCH_LENGTH)

function forgetSearch() {
	searchId++
	isSearching.value = false
	results.value = null
	searchError.value = null
}

async function search() {
	if (isSearching.value || !isSearchable.value) return
	forgetSearch()
	const id = searchId
	isSearching.value = true
	try {
		const found = await searchMutation.mutateAsync(searchText.value)
		if (id !== searchId) return
		results.value = found
	} catch (e) {
		if (id !== searchId || isRequestContextAbort(e)) return
		searchError.value = getErrorText(e)
	}
	isSearching.value = false
}

function searchOnEnter(event: KeyboardEvent) {
	if (!props.canSearch || event.isComposing) return
	event.preventDefault()
	search()
}

function choose({address, latitude, longitude}: Required<PlaceSearchResult>) {
	update({
		address: address.slice(0, MAX_SPOT_ADDRESS_LENGTH),
		positionText: formatCoordinates({
			latitude,
			longitude,
		}),
	})
	forgetSearch()
	// The clicked button is gone.
	addressInput.value?.focus()
}

watch(() => props.modelValue.address, forgetSearch)

onScopeDispose(() => {
	locateId++
	searchId++
})

defineExpose({
	focus: () => addressInput.value?.focus(),
})
</script>

<style lang="scss" scoped>
.spot {
	position: relative;
	min-inline-size: 0;
	margin: 0 0 1rem;
	padding: .75rem 1rem 1rem;
	border: 1px solid var(--grey-200);
	border-radius: $radius;
}

.spot__legend {
	margin-block-end: 0;
	padding-inline: .25rem;
}

.spot__remove {
	position: absolute;
	inset-block-start: 0;
	inset-inline-end: .5rem;
	padding: .25rem .5rem;
	color: var(--grey-500);

	&:hover,
	&:focus-visible {
		color: var(--danger);
	}
}

.spot__row {
	display: flex;
	flex-wrap: wrap;
	gap: .5rem;

	.input {
		flex: 1 1 14rem;
		inline-size: auto;
	}
}

.spot__hint {
	color: var(--grey-500);
}

.spot > .field:not(:first-of-type) {
	margin-block-start: 1rem;
}

.spot > .field {
	margin-block-end: 0;
}

.spot__results {
	margin: .25rem 0 0;
	padding: 0;
	border: 1px solid var(--grey-200);
	border-radius: $radius;
	list-style: none;

	li + li {
		margin: 0;
		border-block-start: 1px solid var(--grey-200);
	}
}

.spot__result {
	inline-size: 100%;
	padding: .5rem .75rem;
	color: var(--text);
	text-align: start;

	&:hover,
	&:focus-visible {
		background: var(--grey-100);
	}
}
</style>
