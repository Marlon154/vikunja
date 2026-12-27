import {createAsyncComponent} from '@/helpers/createAsyncComponent'

// Leaflet comes with it, so render it only if the server has a map (places.map_tile_url).
const PlaceMap = createAsyncComponent(() => import('@/components/places/PlaceMap.vue'))

export default PlaceMap
