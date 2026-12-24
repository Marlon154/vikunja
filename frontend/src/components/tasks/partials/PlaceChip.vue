<template>
	<span class="tag place-chip">
		<Icon
			icon="location-dot"
			class="place-chip__icon"
		/>
		<span>{{ title }}</span>
		<slot />
	</span>
</template>

<script setup lang="ts">
defineProps<{
	title: string
}>()
</script>

<style lang="scss" scoped>
.tag.place-chip {
	max-inline-size: 100%;
	block-size: auto;
	min-block-size: 2em;
	padding-block: .25em;
	background: var(--grey-200);
	color: var(--grey-800);
	white-space: normal;
	overflow-wrap: anywhere;
}

.place-chip__icon {
	flex-shrink: 0;
	margin-inline-end: .35em;
}
</style>
