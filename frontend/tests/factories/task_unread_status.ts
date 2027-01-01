import {Factory} from '../support/factory'

export class TaskUnreadStatusFactory extends Factory {
	static table = 'task_unread_statuses'

	static factory() {
		return {
			task_id: 1,
			user_id: 1,
		}
	}
}
