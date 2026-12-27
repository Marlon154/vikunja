<template>
	<Modal
		overflow
		:aria-label="heading"
		@close="emit('close')"
	>
		<Card
			:title="heading"
			:shadow="false"
			class="has-text-start"
			show-close
			@close="emit('close')"
		>
			<PlaceForm
				:key="place?.id"
				:place="place"
				:initial-title="initialTitle"
				:saving="saving"
				@submit="save"
				@cancel="emit('close')"
			/>
		</Card>
	</Modal>
</template>

<script setup lang="ts">
import {computed} from 'vue'
import {useI18n} from 'vue-i18n'

import {
	useCreatePlaceMutation,
	useUpdatePlaceMutation,
	type PlaceInput,
	type PlaceResponse,
} from '@/client/queries/places'

import PlaceForm from './PlaceForm.vue'

const props = defineProps<{
	/** The place to edit, none to create one */
	place?: PlaceResponse | null
	initialTitle?: string
}>()

const emit = defineEmits<{
	/** The place is stored on the server and in the cached list */
	saved: [place: PlaceResponse]
	close: []
}>()

defineOptions({name: 'PlaceFormModal'})

const {t} = useI18n({useScope: 'global'})

const createPlace = useCreatePlaceMutation()
const updatePlace = useUpdatePlaceMutation()
const saving = computed(() => createPlace.isPending.value || updatePlace.isPending.value)
const heading = computed(() => props.place ? t('place.edit.title') : t('place.create.title'))

async function save(input: PlaceInput) {
	if (saving.value) return
	let saved: PlaceResponse
	try {
		saved = props.place
			? await updatePlace.mutateAsync({
				...input,
				id: props.place.id,
			})
			: await createPlace.mutateAsync(input)
	} catch {
		// The mutation shows the error, the form keeps what was entered.
		return
	}
	emit('saved', saved)
}
</script>
