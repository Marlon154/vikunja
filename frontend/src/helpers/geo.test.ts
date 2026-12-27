import {describe, expect, it} from 'vitest'

import {
	distanceInMeters,
	formatCoordinates,
	isNearSpot,
	isValidCoordinates,
	parseCoordinates,
	type Coordinates,
} from './geo'

const at = (latitude: number, longitude: number): Coordinates => ({latitude, longitude})

const BERLIN = at(52.52, 13.405)
const PARIS = at(48.8566, 2.3522)

function expectCoordinates(text: string, latitude: number, longitude: number) {
	const {coordinates, problem} = parseCoordinates(text)
	expect(problem).toBeNull()
	expect(coordinates?.latitude).toBeCloseTo(latitude, 6)
	expect(coordinates?.longitude).toBeCloseTo(longitude, 6)
}

describe('distanceInMeters', () => {
	it('is zero for the same point', () => {
		expect(distanceInMeters(BERLIN, BERLIN)).toBe(0)
	})

	it('measures a known distance in both directions', () => {
		expect(distanceInMeters(BERLIN, PARIS) / 1000).toBeCloseTo(877.5, 0)
		expect(distanceInMeters(PARIS, BERLIN)).toBeCloseTo(distanceInMeters(BERLIN, PARIS), 6)
	})

	it('goes the short way across the antimeridian', () => {
		// 0.002 degrees on the equator
		expect(distanceInMeters(at(0, 179.999), at(0, -179.999))).toBeCloseTo(222.4, 1)
		expect(distanceInMeters(at(0, 180), at(0, -180))).toBeCloseTo(0, 3)
	})

	it('treats every longitude at a pole as the same point', () => {
		expect(distanceInMeters(at(90, 0), at(90, 135))).toBeCloseTo(0, 3)
		expect(distanceInMeters(at(-90, -20), at(-90, 160))).toBeCloseTo(0, 3)
	})

	it('goes over the pole', () => {
		expect(distanceInMeters(at(89.999, 0), at(89.999, 180))).toBeCloseTo(222.4, 1)
	})

	it('gives half the circumference for opposite points instead of NaN', () => {
		expect(distanceInMeters(at(0, 0), at(0, 180)) / 1000).toBeCloseTo(20015, 0)
		expect(distanceInMeters(at(52.52, 13.405), at(-52.52, -166.595)) / 1000).toBeCloseTo(20015, 0)
	})
})

describe('isNearSpot', () => {
	const metersNorth = (meters: number) => 52.52 + meters / 111_195
	const spot = {
		...BERLIN,
		radius: 200,
	}
	const device = (meters: number, accuracy: number) => ({
		...at(metersNorth(meters), 13.405),
		accuracy,
	})

	it('uses the radius', () => {
		expect(isNearSpot(device(195, 0), spot)).toBe(true)
		expect(isNearSpot(device(205, 0), spot)).toBe(false)
	})

	it('adds the accuracy, but at most 100 m', () => {
		expect(isNearSpot(device(240, 50), spot)).toBe(true)
		expect(isNearSpot(device(260, 50), spot)).toBe(false)
		expect(isNearSpot(device(295, 5000), spot)).toBe(true)
		expect(isNearSpot(device(305, 5000), spot)).toBe(false)
	})

	it('ignores an accuracy which is not a number', () => {
		expect(isNearSpot(device(195, NaN), spot)).toBe(true)
		expect(isNearSpot(device(205, NaN), spot)).toBe(false)
	})
})

describe('isValidCoordinates', () => {
	it.each([
		at(90, 180),
		at(-90, -180),
		at(0, 0),
	])('accepts %o', coordinates => {
		expect(isValidCoordinates(coordinates)).toBe(true)
	})

	it.each([
		at(90.1, 0),
		at(-90.1, 0),
		at(0, 180.1),
		at(0, -180.1),
		at(NaN, 0),
		at(0, NaN),
		at(Infinity, 0),
	])('refuses %o', coordinates => {
		expect(isValidCoordinates(coordinates)).toBe(false)
	})
})

describe('formatCoordinates', () => {
	it.each([
		[at(52.5200065999, 13.404954), '52.520007, 13.404954'],
		[at(0.0000001, -0.0000001), '0, 0'],
		[at(-33.8568, 151.2153), '-33.8568, 151.2153'],
		[at(52, 13), '52, 13'],
	])('formats %o as text which can be read back', (coordinates, text) => {
		expect(formatCoordinates(coordinates)).toBe(text)
		expectCoordinates(text, coordinates.latitude, coordinates.longitude)
	})
})

describe('parseCoordinates', () => {
	it.each([
		['https://www.google.com/maps/search/7+11/@52.52,13.405,15z'],
		['https://www.google.com/maps?q=7+11&ll=52.52,13.405'],
		['https://maps.apple.com/?q=7+11&sll=52.52,13.405'],
		['geo:52.52,13.405?q=7+11'],
	])('does not take the name of a shop for coordinates in "%s"', text => {
		expectCoordinates(text, 52.52, 13.405)
	})

	it.each([
		['https://www.google.com/maps/search/?api=1&query=7+11'],
		['https://www.google.com/maps/dir/Home/7+11/@52.52,13.405,15z'],
	])('finds no position in "%s", which only has the name of a shop', text => {
		expect(parseCoordinates(text)).toEqual({
			coordinates: null,
			problem: 'invalid',
		})
	})

	it.each([
		['https://www.google.com/maps/search/52,+13/@1,2,15z'],
		['https://www.google.com/maps/search/52%C2%B0+13%C2%B0/@1,2,15z'],
		['https://www.google.com/maps/search/52+N+13+E/@1,2,15z'],
	])('still reads whole degrees from "%s"', text => {
		expectCoordinates(text, 52, 13)
	})

	it.each([
		['52.52, 13.405'],
		['52.52,13.405'],
		['52.52 13.405'],
		['52.52; 13.405'],
		['  (52.52, 13.405)  '],
		['+52.52, +13.405'],
		['52,52 13,405'],
		['52,52; 13,405'],
		['52,52, 13,405'],
		['52,52,13,405'],
		['52.52°, 13.405°'],
		['52.52° N, 13.405° E'],
		['52,52° N 13,405° E'],
		['52.52N 13.405E'],
		['N 52.52° E 13.405°'],
		['13.405 E, 52.52 N'],
		['52°31\'12.0"N 13°24\'18.0"E'],
		['52° 31.2′ N, 13° 24.3′ E'],
		['52°31\'12\'\'N 13°24\'18\'\'E'],
		['\u200e52.52, 13.405\u200e'],
	])('reads typed coordinates from "%s"', text => {
		expectCoordinates(text, 52.52, 13.405)
	})

	it.each([
		['-33.8568, 151.2153'],
		['\u221233.8568, 151.2153'],
		['33.8568 S 151.2153 E'],
		['-33,8568 151,2153'],
	])('reads southern coordinates from "%s"', text => {
		expectCoordinates(text, -33.8568, 151.2153)
	})

	it.each([
		['0, 0', 0, 0],
		['90, -180', 90, -180],
		['52, 13', 52, 13],
	])('accepts whole degrees and the limits: "%s"', (text, latitude, longitude) => {
		expect(parseCoordinates(text)).toEqual({
			coordinates: at(latitude, longitude),
			problem: null,
		})
	})

	it.each([
		['geo:52.52,13.405'],
		['geo:52.52,13.405;u=35'],
		['geo:52.52,13.405,34;crs=wgs84'],
		['geo:52.52,13.405?z=19'],
		['geo:0,0?q=52.52,13.405(Supermarket)'],
		['GEO:52.52,13.405'],
	])('reads the geo link %s', text => {
		expectCoordinates(text, 52.52, 13.405)
	})

	it('does not take the placeholder of a geo link with a search for a position', () => {
		expect(parseCoordinates('geo:0,0?q=Supermarket').problem).toBe('invalid')
		expect(parseCoordinates('geo:0,0').coordinates).toEqual(at(0, 0))
	})

	it.each([
		// The pin wins over the visible part of the map.
		['https://www.google.com/maps/place/Aldi/@52.5,13.4,17z/data=!3m1!4b1!4m6!3m5!1s0x47a8:0x1!8m2!3d52.52!4d13.405!16s'],
		['https://www.google.de/maps/@52.52,13.405,15z'],
		['https://www.google.co.uk/maps/@52.52,13.405,15z?entry=ttu'],
		['https://www.google.com.au/maps/@52.52,13.405,3a,75y,90t/data=!3m6'],
		['https://maps.google.com/?q=52.52,13.405'],
		['https://maps.google.com/maps?q=loc:52.52,13.405'],
		['https://www.google.com/maps?q=52.52%2C13.405'],
		['https://www.google.com/maps?q=Aldi&ll=52.52,13.405'],
		['https://www.google.com/maps/search/?api=1&query=52.52%2C13.405'],
		['https://www.google.com/maps/search/52.52,+13.405'],
		['https://www.google.com/maps/place/52%C2%B031\'12.0%22N+13%C2%B024\'18.0%22E/@52.4,13.3,17z'],
		['https://www.google.com/maps/@?api=1&map_action=map&center=52.52%2C13.405'],
		['https://www.google.com/maps/dir/?api=1&origin=48.1,11.5&destination=52.52,13.405'],
		['https://www.google.com/maps/dir/48.1,11.5/52.52,13.405/@50.3,12.4,8z/data=!3m1'],
		['www.google.com/maps/@52.52,13.405,15z'],
		['Aldi\nMain Street 1\nhttps://maps.google.com/?q=52.52,13.405'],
	])('reads the Google Maps link %s', text => {
		expectCoordinates(text, 52.52, 13.405)
	})

	it('does not take the middle of a route for its destination', () => {
		expect(parseCoordinates('https://www.google.com/maps/dir/Berlin/Munich/@50.3,12.4,8z').problem).toBe('invalid')
	})

	it.each([
		['https://www.openstreetmap.org/?mlat=52.52&mlon=13.405#map=17/52.5/13.4'],
		['https://www.openstreetmap.org/#map=17/52.52/13.405'],
		['https://www.openstreetmap.org/node/240109189#map=19/52.52/13.405&layers=N'],
		['https://www.openstreetmap.org/?lat=52.52&lon=13.405&zoom=17'],
		['https://openstreetmap.de/karte/?zoom=17&lat=52.52&lon=13.405'],
		['https://www.openstreetmap.org/directions?engine=fossgis&route=48.1,11.5;52.52,13.405#map=8/50.3/12.4'],
		['https://osm.org/#map=17/52.52/13.405'],
	])('reads the OpenStreetMap link %s', text => {
		expectCoordinates(text, 52.52, 13.405)
	})

	it.each([
		['https://maps.apple.com/?ll=52.52,13.405&q=Aldi'],
		['https://maps.apple.com/?q=52.52,13.405'],
		['https://maps.apple.com/?daddr=52.52,13.405&dirflg=d'],
		['https://maps.apple.com/place?address=Main%20Street&coordinate=52.52,13.405&name=Aldi'],
		['https://maps.apple.com/?q=Aldi&sll=52.52,13.405'],
	])('reads the Apple Maps link %s', text => {
		expectCoordinates(text, 52.52, 13.405)
	})

	it.each([
		['https://maps.app.goo.gl/abcDEF123'],
		['https://goo.gl/maps/abcDEF123'],
		['maps.app.goo.gl/abcDEF123'],
		['Aldi https://maps.app.goo.gl/abcDEF123'],
		['https://osm.org/go/0MZt4Hd?m='],
		['https://www.openstreetmap.org/go/0MZt4Hd'],
		['https://maps.apple/p/abcDEF'],
	])('says that the short link %s can not be read', text => {
		expect(parseCoordinates(text)).toEqual({
			coordinates: null,
			problem: 'short-link',
		})
	})

	it.each([
		['90.0001, 0'],
		['-91, 13.4'],
		['52.5, 180.5'],
		['152.52° N, 13.4° E'],
		['geo:95.5,13.4'],
		['https://www.google.com/maps/@52.52,213.405,15z'],
	])('finds "%s" out of range', text => {
		expect(parseCoordinates(text)).toEqual({
			coordinates: null,
			problem: 'out-of-range',
		})
	})

	it.each(['', '   ', '\n'])('has nothing to read in %j', text => {
		expect(parseCoordinates(text).problem).toBe('empty')
	})

	it.each([
		['Supermarket'],
		['Main Street 12, 10115 Berlin'],
		['52.52'],
		// Could be 52.5 with a decimal comma, still being typed.
		['52,5'],
		['52.52, 13.405, 34.2'],
		['52.52, abc'],
		['1e3, 1e2'],
		['Infinity, NaN'],
		['52.52 N, 13.405 S'],
		['https://example.com/?q=52.52,13.405'],
		['https://google.com.evil.example/maps/@52.52,13.405,15z'],
		['https://www.google.com/maps/place/Aldi'],
		['https://www.openstreetmap.org/about'],
		['https://maps.apple.com/?q=Aldi'],
		['https://www.google.com/maps/place/%E0%A4%A/'],
		['geo:'],
		['geo:abc,def'],
		['https://'],
		[`${'1'.repeat(6000)}, 1`],
	])('refuses "%s"', text => {
		expect(parseCoordinates(text)).toEqual({
			coordinates: null,
			problem: 'invalid',
		})
	})
})
