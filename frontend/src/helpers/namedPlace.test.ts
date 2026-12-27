import {describe, expect, it} from 'vitest'

import {normalizePlace} from '@/client/queries/places'
import {findNamedPlace, findNamedPlaces} from './namedPlace'

const places = [
	[1, 'Aldi'],
	[2, 'Home'],
	[3, 'home'],
	[4, '7'],
	[5, '1'],
	[6, '3 Monkeys'],
].map(([id, title]) => normalizePlace({
	id: Number(id),
	title: String(title),
	spots: [],
}))

describe('findNamedPlace', () => {
	it.each([
		['aldi', 1],
		// An id wins over a title that reads like one.
		['1', 1],
		['3', 3],
		['5', 5],
		['7', 4],
		['3 Monkeys', 6],
	])('finds "%s"', (name, id) => {
		expect(findNamedPlace(places, name)?.id).toBe(id)
	})

	it.each(['Lidl', 'Ald', '8', '1 x', 'x1'])('finds nothing for "%s"', name => {
		expect(findNamedPlace(places, name)).toBeUndefined()
		expect(findNamedPlaces(places, name)).toEqual([])
	})

	it('does not choose between places which share a title', () => {
		expect(findNamedPlace(places, 'Home')).toBeUndefined()
		expect(findNamedPlaces(places, 'Home').map(({id}) => id)).toEqual([2, 3])
	})
})
