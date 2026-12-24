<template>
	<div :class="{'nearby-banner': isShown}">
		<div class="nearby-banner__body">
			<!-- Always there, or a screen reader would miss the first hint. -->
			<div
				class="nearby-banner__text"
				role="status"
			>
				<template v-if="isShown">
					<p class="nearby-banner__places">
						{{ $t('place.nearby.banner', {places: placeTitles}) }}
					</p>
					<p class="nearby-banner__tasks">
						{{ taskTitles }}
					</p>
				</template>
			</div>
			<RouterLink
				v-if="isShown"
				:to="{name: 'nearby.index'}"
				class="nearby-banner__link"
			>
				{{ $t('place.nearby.openTasks', hintTasks.length) }}
			</RouterLink>
		</div>
		<BaseButton
			v-if="isShown"
			class="nearby-banner__close"
			:aria-label="$t('misc.closeBanner')"
			@click="close"
		>
			<Icon icon="times" />
		</BaseButton>
	</div>
</template>

<script setup lang="ts">
import {computed, watch} from 'vue'
import {useI18n} from 'vue-i18n'
import {useRoute} from 'vue-router'

import BaseButton from '@/components/base/BaseButton.vue'
import {captureFocus} from '@/composables/useFocusAfterRemoval'
import {useNearby} from '@/composables/useNearby'

defineOptions({name: 'NearbyBanner'})

const MAX_TASKS = 3

const {locale} = useI18n({useScope: 'global'})
const route = useRoute()

const {hintPlaces, hintTasks, dismissHint, refreshTasks} = useNearby()

// The page shows the same, only complete.
const isShown = computed(() => hintTasks.value.length > 0 && route.name !== 'nearby.index')

const placeTitles = computed(() =>
	new Intl.ListFormat(locale.value).format(hintPlaces.value.map(({place}) => place.title)))
const taskTitles = computed(() =>
	hintTasks.value.slice(0, MAX_TASKS).map(({title}) => title).join(' · '))

watch(() => route.path, refreshTasks)

function close() {
	const restoreFocus = captureFocus()
	dismissHint()
	void restoreFocus(() => document.getElementById('main-content'))
}
</script>

<style lang="scss" scoped>
.nearby-banner {
	display: flex;
	align-items: center;
	gap: 1rem;
	max-inline-size: calc(100% - 1.5rem);
	margin: 0 .75rem .75rem;
	padding-block: .5rem;
	padding-inline: 1rem .5rem;
	background: var(--grey-800);
	border-radius: $radius;
	box-shadow: var(--shadow-md);
	font-size: .9rem;
	color: var(--grey-50);

	@media screen and (min-width: $tablet) {
		max-inline-size: 36rem;
	}
}

.nearby-banner__body {
	display: flex;
	flex: 1;
	flex-wrap: wrap;
	align-items: center;
	column-gap: 1rem;
	min-inline-size: 0;
}

.nearby-banner__text {
	// Moves the link below the text when there is less room than this.
	flex: 1 1 16rem;
	min-inline-size: 0;
}

.nearby-banner__places {
	display: -webkit-box;
	overflow: hidden;
	overflow-wrap: anywhere;
	font-weight: 600;
	-webkit-box-orient: vertical;
	-webkit-line-clamp: 2;
}

.nearby-banner__tasks {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.nearby-banner__link {
	color: inherit;
	text-decoration: underline;

	&:hover {
		color: inherit;
		text-decoration: none;
	}
}

.nearby-banner__close {
	flex-shrink: 0;
	padding: .5rem;
	color: inherit;
}
</style>
