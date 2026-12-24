<template>
	<div
		ref="root"
		class="edit-places"
		tabindex="-1"
	>
		<Multiselect
			ref="multiselect"
			:model-value="shownPlaces"
			:loading="loading"
			:placeholder="$t('task.place.placeholder')"
			multiple
			:search-results="foundPlaces"
			show-empty
			label="title"
			creatable
			confirm-create-on-enter
			:create-placeholder="$t('task.place.create')"
			select-placeholder=""
			:search-delay="10"
			:close-after-select="false"
			:autocomplete-enabled="false"
			@search="newQuery => query = newQuery"
			@select="selectPlace"
			@create="openForm"
		>
			<template #tag="{item: place}">
				<PlaceChip
					:title="place.title"
					class="edit-places__chip"
				>
					<BaseButton
						v-cy="'taskDetail.removePlace'"
						:aria-label="$t('task.place.remove', {place: place.title})"
						:aria-disabled="isChanging(place.id) || undefined"
						class="delete is-small"
						@click="removePlace(place)"
					/>
				</PlaceChip>
			</template>
			<template #searchResult="{option: place}">
				<PlaceChip :title="place.title" />
				<span class="edit-places__where">{{ whereIs(place) }}</span>
			</template>
			<template #createOption="{query: newTitle}">
				<PlaceChip :title="newTitle" />
			</template>
		</Multiselect>

		<PlaceFormModal
			v-if="newPlace"
			:initial-title="newPlace.title"
			@saved="addCreatedPlace"
			@close="newPlace = null"
		/>
	</div>
</template>

<script setup lang="ts">
import {computed, ref, shallowRef, useTemplateRef, watch} from 'vue'
import {useI18n} from 'vue-i18n'

import type {TaskPlaceReference} from '@/client/generated'
import type {PlaceResponse} from '@/client/queries/places'
import {useAddTaskPlaceMutation, useRemoveTaskPlaceMutation} from '@/client/queries/taskMutations'
import BaseButton from '@/components/base/BaseButton.vue'
import Multiselect from '@/components/input/Multiselect.vue'
import PlaceFormModal from '@/components/places/PlaceFormModal.vue'
import PlaceChip from '@/components/tasks/partials/PlaceChip.vue'
import {captureFocus} from '@/composables/useFocusAfterRemoval'
import {usePlaces} from '@/composables/usePlaces'
import {sortTaskPlaces} from '@/helpers/places'
import {success} from '@/message'

type TaskPlace = {
	id: number
	title: string
}

const props = defineProps<{
	modelValue: TaskPlaceReference[] | undefined
	taskId: number
}>()

const emit = defineEmits<{
	'update:modelValue': [places: TaskPlaceReference[]]
}>()

defineOptions({name: 'EditPlaces'})

const {t} = useI18n({useScope: 'global'})
const {
	filterPlacesByQuery,
	getPlaceById,
	getPlacesByExactTitle,
	isPending,
} = usePlaces()
const addMutation = useAddTaskPlaceMutation()
const removeMutation = useRemoveTaskPlaceMutation()

const root = ref<HTMLElement | null>(null)
const multiselect = useTemplateRef('multiselect')
const query = ref('')

type PlaceChange = {
	kind: 'add' | 'remove'
	taskId: number
	place: TaskPlace
}
// Shown before the server has answered.
const pendingChanges = shallowRef<PlaceChange[]>([])
const currentChanges = computed(() => pendingChanges.value.filter(({taskId}) => taskId === props.taskId))

function isChanging(id: number): boolean {
	return currentChanges.value.some(({place}) => place.id === id)
}

// Never pass a whole place on: its spots hold the coordinates.
function toTaskPlace({id, title}: TaskPlaceReference): TaskPlace[] {
	return id === undefined
		? []
		: [{
			id,
			title: title ?? '',
		}]
}

function changePlaces(places: readonly TaskPlaceReference[], {kind, place}: PlaceChange): TaskPlace[] {
	const others = places.flatMap(toTaskPlace).filter(({id}) => id !== place.id)
	return kind === 'add' ? sortTaskPlaces([...others, place]) : others
}

function isSameList(a: readonly TaskPlace[], b: readonly TaskPlace[]): boolean {
	return a.length === b.length
		&& a.every(({id, title}, index) => id === b[index].id && title === b[index].title)
}

// Multiselect pushes into the array it gets, so it must always be our own copy.
// A new array clears the text being typed, so keep the old one while nothing changed.
const shownPlaces = computed<TaskPlace[]>(previous => {
	const next = currentChanges.value.reduce(changePlaces, (props.modelValue ?? []).flatMap(toTaskPlace))
	return previous && isSameList(previous, next) ? previous : next
})
watch(shownPlaces, () => query.value = '')

const foundPlaces = computed(() => filterPlacesByQuery([
	...shownPlaces.value,
	...currentChanges.value.map(({place}) => place),
], query.value).flatMap(toTaskPlace))

/** Tells places with the same title apart. */
function whereIs({id, title}: TaskPlace): string {
	if (getPlacesByExactTitle(title).length < 2) return ''
	return getPlaceById(id)?.spots.map(({address}) => address).filter(Boolean).join(' · ') || `#${id}`
}

const loading = computed(() => isPending.value || currentChanges.value.length > 0)

/** Resolves to whether the server accepted the change. The mutation shows the error. */
async function applyChange(change: PlaceChange): Promise<boolean> {
	const {kind, taskId, place} = change
	pendingChanges.value = [...pendingChanges.value, change]
	try {
		if (kind === 'add') {
			await addMutation.mutateAsync({
				taskId,
				place,
			})
		} else {
			await removeMutation.mutateAsync({
				taskId,
				placeId: place.id,
			})
		}
		// The view may show another task by now.
		if (taskId === props.taskId) {
			emit('update:modelValue', changePlaces(props.modelValue ?? [], change))
		}
		return true
	} catch {
		return false
	} finally {
		pendingChanges.value = pendingChanges.value.filter(pending => pending !== change)
	}
}

async function selectPlace(place: TaskPlace) {
	query.value = ''
	const isAdded = await applyChange({
		kind: 'add',
		taskId: props.taskId,
		place,
	})
	if (isAdded) {
		success({message: t('task.place.addSuccess')})
	}
}

async function removePlace(place: TaskPlace) {
	if (isChanging(place.id)) return
	const index = shownPlaces.value.findIndex(({id}) => id === place.id)
	const restoreFocus = captureFocus()
	// The focus moves off the input, where Escape could not close the list anymore.
	multiselect.value?.closeSearchResults()
	const change = applyChange({
		kind: 'remove',
		taskId: props.taskId,
		place,
	})
	restoreFocus(
		() => {
			const buttons = root.value?.querySelectorAll<HTMLElement>('.edit-places__chip .delete') ?? []
			return buttons[Math.min(index, buttons.length - 1)]
		},
		// Not the input: that would open the list, and the keyboard on a phone.
		() => root.value,
	)
	if (await change) {
		success({message: t('task.place.removeSuccess')})
	}
}

const newPlace = ref<{taskId: number, title: string} | null>(null)

function openForm(title: string) {
	query.value = ''
	newPlace.value = {
		taskId: props.taskId,
		title: title.trim(),
	}
}

function addCreatedPlace({id, title}: PlaceResponse) {
	const taskId = newPlace.value?.taskId ?? props.taskId
	newPlace.value = null
	return applyChange({
		kind: 'add',
		taskId,
		place: {
			id,
			title,
		},
	})
}
</script>

<style lang="scss" scoped>
.edit-places {
	inline-size: 100%;
}

.edit-places__chip {
	margin: .25rem;

	// Bulma sets these as left and right.
	&:not(body) .delete {
		margin-inline: .25rem -.375rem;
		// Bulma's transparent black disappears on the chip in dark mode.
		background: var(--grey-500);

		&:hover,
		&:focus-visible {
			background: var(--grey-700);
		}
	}
}

.edit-places__where {
	margin-inline-start: .5rem;
	color: var(--grey-500);
	font-size: .85rem;
	overflow-wrap: anywhere;
}

:deep(.input-wrapper) {
	padding: .25rem !important;
}

:deep(input.input) {
	padding: 0 .5rem;
}
</style>
