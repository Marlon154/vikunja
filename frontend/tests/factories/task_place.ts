import {Factory} from '../support/factory'

export class TaskPlaceFactory extends Factory {
	static table = 'task_places'

	static factory() {
		const now = new Date()

		return {
			id: '{increment}',
			task_id: 1,
			place_id: 1,
			created: now.toISOString(),
		}
	}
}
