<template>
	<div class="place-map">
		<div
			ref="mapElement"
			class="place-map__map"
			dir="ltr"
			role="region"
			:aria-label="$t('place.map.label')"
		/>
		<div
			class="place-map__status"
			role="status"
		>
			<p v-if="isUnavailable">
				{{ $t('place.map.unavailable') }}
			</p>
		</div>
		<p class="place-map__attribution">
			<a
				v-if="attribution.includes('OpenStreetMap')"
				href="https://www.openstreetmap.org/copyright"
				target="_blank"
				rel="noopener"
			><bdi>{{ attribution }}</bdi></a>
			<bdi v-else>{{ attribution }}</bdi>
		</p>
	</div>
</template>

<script setup lang="ts">
import {nextTick, onBeforeUnmount, onMounted, ref, watch} from 'vue'
import {useI18n} from 'vue-i18n'
import * as L from 'leaflet'
import 'leaflet/dist/leaflet.css'

import {isValidCoordinates, type Coordinates} from '@/helpers/geo'

export type MapSpot = Coordinates & {
	key: number
	/** Shown on the marker */
	number: number
	radius: number
}

const props = withDefaults(defineProps<{
	spots: MapSpot[]
	tileUrl: string
	attribution: string
	activeKey?: number | null
	editable?: boolean
}>(), {
	activeKey: null,
	editable: false,
})

const emit = defineEmits<{
	/** A click on the map */
	pick: [coordinates: Coordinates]
	/** A marker was dragged */
	move: [key: number, coordinates: Coordinates]
	select: [key: number]
}>()

defineOptions({name: 'PlaceMap'})

const {t} = useI18n({useScope: 'global'})

const MAX_ZOOM = 19
const SPOT_ZOOM = 16
// Further out one can't tell where a spot is.
const MIN_SPOT_ZOOM = 11

const mapElement = ref<HTMLElement | null>(null)
const isUnavailable = ref(false)

type Layers = {
	marker: L.Marker
	circle: L.Circle
}

// Leaflet objects break when Vue makes them reactive.
let map: L.Map | null = null
let resizeObserver: ResizeObserver | null = null
const layers = new Map<number, Layers>()
let isOwnChange = false

// The map repeats itself, so a click can land on a longitude beyond 180.
function toCoordinates(position: L.LatLng): Coordinates {
	const {lat, lng} = position.wrap()
	return {
		latitude: lat,
		longitude: lng,
	}
}

function emitOwnChange(change: () => void) {
	isOwnChange = true
	change()
	nextTick(() => {
		isOwnChange = false
	})
}

function addLayers(target: L.Map, {key, number, latitude, longitude, radius}: MapSpot): Layers {
	const position = L.latLng(latitude, longitude)
	const circle = L.circle(position, {
		radius,
		className: 'place-map__radius',
		interactive: false,
	}).addTo(target)
	const marker = L.marker(position, {
		icon: createIcon(number),
		draggable: props.editable,
		autoPan: true,
	}).addTo(target)
	marker.on('drag', () => circle.setLatLng(marker.getLatLng()))
	marker.on('dragend', () => emitOwnChange(() => emit('move', key, toCoordinates(marker.getLatLng()))))
	marker.on('click dragstart', () => emit('select', key))
	// Leaflet makes the marker a button, but only a pointer clicks it.
	marker.on('keypress', ({originalEvent}: L.LeafletKeyboardEvent) => {
		if (originalEvent.key !== 'Enter' && originalEvent.key !== ' ') return
		// The space bar would scroll the page.
		originalEvent.preventDefault()
		emit('select', key)
	})
	return {
		marker,
		circle,
	}
}

// Leaflet's own icon is an image whose url it guesses from its stylesheet, which a bundler breaks.
function createIcon(number: number) {
	return L.divIcon({
		className: 'place-map__marker',
		html: String(Number(number)),
		iconSize: [28, 28],
	})
}

function draw(): L.LatLng[] {
	if (!map) return []
	const spots = props.spots.filter(isValidCoordinates)
	const keys = new Set(spots.map(({key}) => key))
	for (const [key, {marker, circle}] of layers) {
		if (keys.has(key)) continue
		marker.remove()
		circle.remove()
		layers.delete(key)
	}

	const moved: L.LatLng[] = []
	for (const spot of spots) {
		const position = L.latLng(spot.latitude, spot.longitude)
		const existing = layers.get(spot.key)
		if (!existing?.marker.getLatLng().equals(position)) moved.push(position)

		const {marker, circle} = existing ?? addLayers(map, spot)
		layers.set(spot.key, {
			marker,
			circle,
		})
		marker.setLatLng(position)
		circle.setLatLng(position)
		circle.setRadius(spot.radius)
		const element = marker.getElement()
		if (element) {
			element.textContent = String(spot.number)
			element.setAttribute('aria-label', t('place.spots.spot', {number: spot.number}))
			element.classList.toggle('is-active', spot.key === props.activeKey)
		}
	}
	return moved
}

function showAll(target: L.Map) {
	const bounds = L.latLngBounds([])
	for (const spot of props.spots.filter(isValidCoordinates)) {
		bounds.extend(L.latLng(spot.latitude, spot.longitude).toBounds(spot.radius * 2))
	}
	if (bounds.isValid()) {
		target.fitBounds(bounds, {
			animate: false,
			maxZoom: SPOT_ZOOM,
			padding: [20, 20],
		})
	} else {
		target.setView([20, 0], 1)
	}
}

function reveal(target: L.Map, position: L.LatLng) {
	if (target.getZoom() >= MIN_SPOT_ZOOM && target.getBounds().contains(position)) return
	target.setView(position, Math.max(target.getZoom(), SPOT_ZOOM), {animate: false})
}

function addTiles(target: L.Map, element: HTMLElement) {
	let hasFailed = false
	L.tileLayer(props.tileUrl, {maxZoom: MAX_ZOOM})
		// After zooming, the old tiles stay until all new ones have loaded or failed.
		.on('tileload tileerror tileunload', ({type}) => {
			if (type !== 'tileunload') hasFailed = type === 'tileerror'
			// A map of one region has no tiles around it, which is fine as long as some of it is visible.
			isUnavailable.value = hasFailed && !element.querySelector('.leaflet-tile-loaded')
		})
		.addTo(target)
}

onMounted(() => {
	const element = mapElement.value
	if (!element) return
	const created = L.map(element, {
		// Shown below as text: Leaflet would put the setting of the server into the page as HTML.
		attributionControl: false,
		zoomControl: false,
		scrollWheelZoom: false,
	})
	map = created
	L.control.zoom({
		zoomInTitle: t('misc.zoomIn'),
		zoomOutTitle: t('misc.zoomOut'),
	}).addTo(created)
	addTiles(created, element)

	// Otherwise scrolling the page gets stuck on the map.
	created.on('focus', () => created.scrollWheelZoom.enable())
	created.on('blur', () => created.scrollWheelZoom.disable())
	if (props.editable) {
		created.on('click', ({latlng}) => emitOwnChange(() => emit('pick', toCoordinates(latlng))))
	}

	showAll(created)
	draw()

	// Dialogs and columns change size after the map has measured itself.
	resizeObserver = new ResizeObserver(() => created.invalidateSize({animate: false}))
	resizeObserver.observe(element)
})

watch(() => [props.spots, props.activeKey] as const, () => {
	const moved = draw()
	const last = moved.at(-1)
	if (map && last && !isOwnChange) reveal(map, last)
}, {deep: true})

onBeforeUnmount(() => {
	resizeObserver?.disconnect()
	map?.remove()
	map = null
	layers.clear()
})
</script>

<style lang="scss" scoped>
.place-map {
	position: relative;
	// Leaflet's layers go up to a z-index of 1000.
	isolation: isolate;
	overflow: hidden;
	border: 1px solid var(--grey-200);
	border-radius: $radius;
}

.place-map__map {
	block-size: 18rem;
	background: var(--grey-100);
}

.place-map__status {
	position: absolute;
	// Next to the zoom buttons
	inset-block-start: 10px;
	inset-inline: 54px;
	z-index: 1001;
	display: flex;
	justify-content: center;
	pointer-events: none;

	p {
		padding: .35rem .75rem;
		border-radius: $radius;
		background: var(--white);
		box-shadow: var(--shadow-sm);
		color: var(--text);
		font-size: .9rem;
		text-align: center;
	}
}

.place-map__attribution {
	position: absolute;
	inset-block-end: 0;
	inset-inline-end: 0;
	// Above Leaflet's controls
	z-index: 1001;
	margin: 0;
	padding-inline: .35rem;
	border-start-start-radius: $radius;
	background: var(--white);
	color: var(--text);
	font-size: .75rem;
}

.place-map :deep(.place-map__marker) {
	display: flex;
	align-items: center;
	justify-content: center;
	border: 2px solid #ffffff;
	border-radius: 100%;
	// Fixed colours, because the map is just as bright in dark mode.
	background: hsl(215, 13.8%, 34.1%);
	box-shadow: var(--shadow-md);
	color: #ffffff;
	font-size: .85rem;
	font-weight: 700;

	&.is-active {
		background: var(--primary);
	}
}

.place-map :deep(.place-map__radius) {
	stroke: var(--primary);
	stroke-width: 2;
	fill: var(--primary);
	fill-opacity: .15;
}

:global(.dark .place-map .leaflet-tile-pane) {
	filter: brightness(.75);
}
</style>
