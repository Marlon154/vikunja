import {faker} from '@faker-js/faker'

import {Factory} from '../support/factory'
import {TaskPlaceFactory} from './task_place'

export interface PlaceSpotAttributes {
	address?: string
	latitude: number
	longitude: number
	radius?: number
}

export class PlaceFactory extends Factory {
	static table = 'places'

	static factory() {
		const now = new Date()

		return {
			id: '{increment}',
			title: faker.lorem.words(2),
			spots: [] as PlaceSpotAttributes[],
			owner_id: 1,
			created: now.toISOString(),
			updated: now.toISOString(),
		}
	}

	static async create(count = 1, override: Record<string, unknown> = {}, truncate = true) {
		if (truncate) {
			// Ids start over, so old links would attach the new places to tasks.
			await TaskPlaceFactory.truncate()
		}
		const {spots = [], ...rest} = override
		const places = await super.create(count, {
			...rest,
			// The column holds JSON, and the base factory drops arrays.
			spots: JSON.stringify((spots as PlaceSpotAttributes[]).map(spot => ({
				address: '',
				radius: 200,
				...spot,
			}))),
		}, truncate)
		return places.map(place => ({
			...place,
			spots: JSON.parse(place.spots),
		}))
	}

	static async truncate() {
		await TaskPlaceFactory.truncate()
		await super.truncate()
	}
}
