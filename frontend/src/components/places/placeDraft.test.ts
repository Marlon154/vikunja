import {describe, expect, it} from 'vitest'

import {createSpotDraft, createSpotDrafts, validatePlaceDraft, type SpotDraft} from './placeDraft'

const draft = (change: Partial<SpotDraft>): SpotDraft => ({
	...createSpotDraft(),
	...change,
})

describe('createSpotDrafts', () => {
	it('starts a new place with one empty spot and keeps a place without spots empty', () => {
		expect(createSpotDrafts()).toMatchObject([{
			address: '',
			positionText: '',
			radius: 200,
		}])
		expect(createSpotDrafts({spots: []})).toEqual([])
	})

	it('gives back what was saved', () => {
		const spots = [
			{
				address: 'Main Street 1',
				latitude: 52.52,
				longitude: 13.405,
				radius: 50,
			},
			{
				address: '',
				latitude: 0,
				longitude: 0,
				radius: 200,
			},
		]
		const drafts = createSpotDrafts({spots})

		expect(validatePlaceDraft('Supermarket', drafts).input).toEqual({
			title: 'Supermarket',
			spots,
		})
		expect(drafts[0].key).not.toBe(drafts[1].key)
	})
})

describe('validatePlaceDraft', () => {
	it('allows a place without a spot and skips empty ones', () => {
		expect(validatePlaceDraft(' Supermarket ', [draft({})])).toEqual({
			input: {
				title: 'Supermarket',
				spots: [],
			},
			isTitleMissing: false,
			spotErrors: new Map(),
		})
	})

	it('leaves out an empty radius, so that the server picks the default', () => {
		const {input} = validatePlaceDraft('Supermarket', [draft({
			positionText: '52,52 13,405',
			radius: '',
		})])

		expect(input?.spots).toEqual([{
			address: '',
			latitude: 52.52,
			longitude: 13.405,
		}])
	})

	it('needs a title', () => {
		expect(validatePlaceDraft('  ', [])).toMatchObject({
			input: null,
			isTitleMissing: true,
		})
	})

	it.each([
		[{address: 'Main Street 1'}, 'empty'],
		[{positionText: 'somewhere'}, 'invalid'],
		[{positionText: '95.5, 13.4'}, 'out-of-range'],
		[{positionText: 'https://maps.app.goo.gl/abc'}, 'short-link'],
	])('refuses %o', (change, problem) => {
		const spot = draft(change)
		const {input, spotErrors} = validatePlaceDraft('Supermarket', [spot])

		expect(input).toBeNull()
		expect(spotErrors.get(spot.key)).toEqual({
			position: problem,
			radius: false,
		})
	})

	it.each([
		[24, false],
		[25, true],
		[50_000, true],
		[50_001, false],
		[99.5, false],
		[NaN, false],
	])('checks the radius %d', (radius, isValid) => {
		const spot = draft({
			positionText: '52.52, 13.405',
			radius,
		})
		const {input, spotErrors} = validatePlaceDraft('Supermarket', [spot])

		expect(input !== null).toBe(isValid)
		expect(spotErrors.has(spot.key)).toBe(!isValid)
	})
})
