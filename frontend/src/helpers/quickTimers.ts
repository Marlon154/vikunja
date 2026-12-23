export interface QuickTimer {
	title: string
	/** The project the timer always books on; 0 means wherever it is started. */
	project_id: number
}

export const QUICK_TIMER_TITLE_MAX_LENGTH = 100

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null
}

/** The stored timers without unusable ones, or null if the account never saved any. An empty list is a choice. */
export function resolveQuickTimers(raw: unknown): QuickTimer[] | null {
	if (!Array.isArray(raw)) return null
	return raw.flatMap((entry: unknown) => {
		if (!isRecord(entry) || typeof entry.title !== 'string' || entry.title.trim() === '') return []
		return [{
			title: entry.title.trim().slice(0, QUICK_TIMER_TITLE_MAX_LENGTH),
			project_id: typeof entry.project_id === 'number' && entry.project_id > 0 ? entry.project_id : 0,
		}]
	})
}

/** The timers offered on a project's page: its own first, then the ones for any project. */
export function quickTimersForProject(timers: readonly QuickTimer[], projectId: number): QuickTimer[] {
	const own = timers.filter(timer => timer.project_id === projectId)
	const ownTitles = new Set(own.map(timer => timer.title))
	return [
		...own,
		...timers.filter(timer => timer.project_id === 0 && !ownTitles.has(timer.title)),
	]
}
