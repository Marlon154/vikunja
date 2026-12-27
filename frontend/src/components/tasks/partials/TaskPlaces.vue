<template>
	<span
		v-if="places.length > 0"
		class="place-wrapper"
	>
		<span class="is-sr-only">{{ $t('place.title') }}</span>
		<PlaceChip
			v-for="place in places"
			:key="place.id"
			:title="place.title ?? ''"
		/>
	</span>
</template>

<script setup lang="ts">
import type {TaskPlaceReference} from '@/client/generated'
import PlaceChip from '@/components/tasks/partials/PlaceChip.vue'

defineProps<{
	places: TaskPlaceReference[]
}>()
</script>

<style lang="scss" scoped>
.place-wrapper {
	display: inline-flex;
	flex-wrap: wrap;
	gap: .25rem;
	align-items: flex-start;
}
</style>
