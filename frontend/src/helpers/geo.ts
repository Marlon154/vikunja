export type Coordinates = {
	latitude: number
	longitude: number
}

export type DevicePosition = Coordinates & {
	/** Radius in metres the device is probably in. */
	accuracy: number
}

export type CoordinatesProblem = 'empty' | 'invalid' | 'out-of-range' | 'short-link'

export type ParsedCoordinates =
	| {coordinates: Coordinates, problem: null}
	| {coordinates: null, problem: CoordinatesProblem}

const EARTH_RADIUS = 6_371_008.8
// A position from the wifi can be off by kilometres, which would make everything near.
const MAX_ACCURACY_BONUS = 100
// 11 cm. Also keeps small numbers out of the exponent notation.
const COORDINATE_DECIMALS = 6
const MAX_TEXT_LENGTH = 5000

const toRadians = (degrees: number) => degrees * Math.PI / 180

export function distanceInMeters(a: Coordinates, b: Coordinates): number {
	const halfLatitude = Math.sin(toRadians(b.latitude - a.latitude) / 2)
	const halfLongitude = Math.sin(toRadians(b.longitude - a.longitude) / 2)
	const haversine = halfLatitude ** 2
		+ Math.cos(toRadians(a.latitude)) * Math.cos(toRadians(b.latitude)) * halfLongitude ** 2
	// Rounding can push the value for opposite points slightly over 1.
	return 2 * EARTH_RADIUS * Math.asin(Math.sqrt(Math.min(1, haversine)))
}

export function isNearSpot(position: DevicePosition, spot: Coordinates & {radius: number}): boolean {
	const bonus = Math.min(Math.max(position.accuracy || 0, 0), MAX_ACCURACY_BONUS)
	return distanceInMeters(position, spot) <= spot.radius + bonus
}

export function isValidCoordinates({latitude, longitude}: Coordinates): boolean {
	return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180
}

export function roundCoordinates({latitude, longitude}: Coordinates): Coordinates {
	const round = (degrees: number) => Number(degrees.toFixed(COORDINATE_DECIMALS)) || 0
	return {
		latitude: round(latitude),
		longitude: round(longitude),
	}
}

/** As text that parseCoordinates() reads back. */
export function formatCoordinates(coordinates: Coordinates): string {
	const {latitude, longitude} = roundCoordinates(coordinates)
	return `${latitude}, ${longitude}`
}

type Pair = [latitude: number, longitude: number]

const toNumber = (text: string) => Number(text.replace(',', '.'))

const POINT_PAIR = /^([+-]?\d+(?:\.\d+)?)(?:\s*[,;]\s*|\s+)([+-]?\d+(?:\.\d+)?)$/
// "52,5" alone is more likely an unfinished number than two whole degrees, so a pair needs a space or a semicolon.
const COMMA_PAIR = /^([+-]?\d+(?:,\d+)?)(?:\s*;\s*|\s*,\s+|\s+)([+-]?\d+(?:,\d+)?)$/
const COMMA_PAIR_WITHOUT_SPACES = /^([+-]?\d+,\d+),([+-]?\d+,\d+)$/

function parseDecimalPair(text: string): Pair | null {
	const match = (text.includes('.') ? POINT_PAIR.exec(text) : null)
		?? COMMA_PAIR.exec(text)
		?? COMMA_PAIR_WITHOUT_SPACES.exec(text)
	return match && [toNumber(match[1]), toNumber(match[2])]
}

const ANGLE_SIZE = [
	'([+-]?\\d+(?:[.,]\\d+)?)\\s*°?\\s*',
	'(?:(\\d+(?:[.,]\\d+)?)\\s*[\'′’]\\s*)?',
	'(?:(\\d+(?:[.,]\\d+)?)\\s*(?:["″”]|\'\')\\s*)?',
].join('')
// 52.52° N or 52°31'12.0"N
const ANGLE_THEN_DIRECTION = new RegExp(`${ANGLE_SIZE}(?<direction>[NSEW])`, 'gi')
// N 52.52°
const DIRECTION_THEN_ANGLE = new RegExp(`(?<direction>[NSEW])\\s*${ANGLE_SIZE}`, 'gi')

function parseAngles(text: string): Pair | null {
	const isDirectionFirst = /^[NSEW]/i.test(text)
	const pattern = isDirectionFirst ? DIRECTION_THEN_ANGLE : ANGLE_THEN_DIRECTION
	const angles = [...text.matchAll(pattern)]
	// Anything but separators between the angles means this is not a pair of coordinates.
	if (angles.length !== 2 || text.replace(pattern, '').replace(/[\s,;]/g, '') !== '') return null

	const [first, second] = angles.map(match => {
		const [degrees, minutes = '0', seconds = '0'] = isDirectionFirst ? match.slice(2) : match.slice(1)
		const direction = match.groups?.direction.toUpperCase() ?? ''
		const size = Math.abs(toNumber(degrees)) + toNumber(minutes) / 60 + toNumber(seconds) / 3600
		return {
			value: degrees.startsWith('-') || 'SW'.includes(direction) ? -size : size,
			isLongitude: 'EW'.includes(direction),
		}
	})
	if (first.isLongitude === second.isLongitude) return null
	return first.isLongitude
		? [second.value, first.value]
		: [first.value, second.value]
}

function parsePair(text: string | null | undefined): Pair | null {
	if (!text) return null
	const cleaned = text
		// Direction marks which maps and messengers put around numbers.
		.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
		.replace(/\u2212/g, '-')
		.trim()
		.replace(/^[([](.*)[)\]]$/, '$1')
		.trim()
	return parseDecimalPair(cleaned.replace(/\s*°/g, '')) ?? parseAngles(cleaned)
}

/** Like parsePair, but "7 11" in a link is what someone searched for, not a position. */
function parsePairInLink(text: string | null | undefined): Pair | null {
	return text && /^\s*\d+\s+\d+\s*$/.test(text) ? null : parsePair(text)
}

function firstPair(...texts: (string | null | undefined)[]): Pair | null {
	for (const text of texts) {
		const pair = parsePairInLink(text)
		if (pair) return pair
	}
	return null
}

function decode(text: string): string {
	try {
		return decodeURIComponent(text.replace(/\+/g, ' '))
	} catch {
		return text
	}
}

function parseGeoUri(uri: string): Pair | null {
	const [path, query = ''] = uri.slice('geo:'.length).split('?')
	const [latitude, longitude] = path.split(';')[0].split(',')
	// Android writes geo:0,0?q=52.5,13.4(Name) when the position is only in the query.
	const fromQuery = parsePairInLink(new URLSearchParams(query).get('q')?.replace(/\(.*$/, ''))
	if (fromQuery) return fromQuery
	const pair = parsePair(`${latitude}, ${longitude}`)
	const isPlaceholder = query.includes('q=') && pair?.[0] === 0 && pair[1] === 0
	return isPlaceholder ? null : pair
}

const GOOGLE_PIN = /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/g
const GOOGLE_VIEWPORT = /\/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/

function parseGoogleUrl({pathname, searchParams}: URL): Pair | null {
	const segments = pathname.split('/').map(decode)
	const isRoute = segments.includes('dir')
	const target = firstPair(
		searchParams.get('destination'),
		searchParams.get('daddr'),
	)
	if (target) return target
	if (isRoute) {
		// The map around a route is centred somewhere between its ends.
		return parsePairInLink(segments.filter(segment => segment !== '' && !/^(@|data=)/.test(segment)).at(-1))
	}

	const pin = [...pathname.matchAll(GOOGLE_PIN)].at(-1)
	if (pin) return [Number(pin[1]), Number(pin[2])]
	const viewport = GOOGLE_VIEWPORT.exec(pathname)
	return firstPair(
		searchParams.get('q')?.replace(/^loc:/i, ''),
		searchParams.get('query'),
		...segments,
	)
		?? (viewport && [Number(viewport[1]), Number(viewport[2])])
		?? firstPair(
			searchParams.get('ll'),
			searchParams.get('center'),
			searchParams.get('viewpoint'),
			searchParams.get('sll'),
		)
}

function parseOpenStreetMapUrl({pathname, searchParams, hash}: URL): Pair | null {
	if (pathname.startsWith('/directions')) {
		return parsePair(searchParams.get('route')?.split(';').at(-1))
			?? parsePair(searchParams.get('to'))
	}
	const [, latitude, longitude] = new URLSearchParams(hash.slice(1)).get('map')?.split('/') ?? []
	return firstPair(
		`${searchParams.get('mlat')}, ${searchParams.get('mlon')}`,
		`${latitude}, ${longitude}`,
		`${searchParams.get('lat')}, ${searchParams.get('lon')}`,
	)
}

function parseAppleUrl({searchParams}: URL): Pair | null {
	return firstPair(...[
		'coordinate',
		'll',
		'q',
		'daddr',
		'destination',
		'center',
		'sll',
	].map(name => searchParams.get(name)))
}

const GOOGLE_HOST = /^(?:www\.|maps\.)?google\.(?:com?\.)?[a-z]{2,3}$/
const OPENSTREETMAP_HOST = /^(?:www\.)?(?:openstreetmap\.(?:org|de|fr)|osm\.org)$/
const SHORT_LINK_HOSTS = ['maps.app.goo.gl', 'goo.gl', 'g.co', 'maps.apple']

function parseMapUrl(url: URL): Pair | 'short-link' | null {
	const host = url.hostname.toLowerCase()
	if (SHORT_LINK_HOSTS.includes(host)) return 'short-link'
	if (OPENSTREETMAP_HOST.test(host)) {
		return url.pathname.startsWith('/go/') ? 'short-link' : parseOpenStreetMapUrl(url)
	}
	if (GOOGLE_HOST.test(host)) return parseGoogleUrl(url)
	if (host === 'maps.apple.com') return parseAppleUrl(url)
	return null
}

const LINK = /(?:https?:\/\/|geo:)\S+/i
const LINK_WITHOUT_SCHEME = /^(?:[\w-]+\.)+[a-z]{2,}\/\S*$/i

function parseLink(text: string): Pair | 'short-link' | null {
	// Apps share the name and the address together with the link.
	const link = LINK.exec(text)?.[0] ?? (LINK_WITHOUT_SCHEME.test(text) ? `https://${text}` : null)
	if (!link) return null
	if (/^geo:/i.test(link)) return parseGeoUri(link)
	try {
		return parseMapUrl(new URL(link))
	} catch {
		return null
	}
}

/**
 * Reads typed coordinates or a pasted map link, without contacting anyone. That is why
 * short links can't be read: only the map service knows where they lead.
 */
export function parseCoordinates(input: string): ParsedCoordinates {
	const text = input.trim()
	if (text === '') {
		return {
			coordinates: null,
			problem: 'empty',
		}
	}

	const pair = text.length > MAX_TEXT_LENGTH ? null : parsePair(text) ?? parseLink(text)
	if (pair === null || pair === 'short-link') {
		return {
			coordinates: null,
			problem: pair ?? 'invalid',
		}
	}

	// Adding 0 turns -0 into 0.
	const coordinates = {
		latitude: pair[0] + 0,
		longitude: pair[1] + 0,
	}
	return isValidCoordinates(coordinates)
		? {
			coordinates,
			problem: null,
		}
		: {
			coordinates: null,
			problem: 'out-of-range',
		}
}
