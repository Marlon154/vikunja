import type {APIRequestContext} from '@playwright/test'

import {updateUserSettings} from './updateUserSettings'

/**
 * Stores planner settings in the account, where the planner keeps them
 * (`frontend_settings.planner`). Keys the account has no value for keep their defaults.
 * Other account settings can go along in `settings`.
 */
export async function seedPlannerSettings(
	apiContext: APIRequestContext,
	token: string,
	planner: Record<string, unknown>,
	settings: Record<string, unknown> = {},
) {
	await updateUserSettings(apiContext, token, {
		// Required-and-validated by the settings endpoint.
		overdue_tasks_reminders_time: '9:00',
		...settings,
		frontend_settings: {planner},
	})
}
