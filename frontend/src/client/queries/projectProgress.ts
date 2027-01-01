import {queryOptions} from '@tanstack/vue-query'

import {projectsProgressList} from '@/client/generated'
import type {ProjectProgress} from '@/client/generated'

import {fetchAllPages} from './fetchAllPages'
import {projectKeys} from './projects'

export type ProjectProgressResponse = Required<Omit<ProjectProgress, 'next_due_date'>> &
	Pick<ProjectProgress, 'next_due_date'>

export function normalizeProjectProgress(progress: ProjectProgress): ProjectProgressResponse {
	return {
		...progress,
		project_id: progress.project_id ?? 0,
		total_tasks: progress.total_tasks ?? 0,
		done_tasks: progress.done_tasks ?? 0,
		overdue_tasks: progress.overdue_tasks ?? 0,
		open_duration: progress.open_duration ?? 0,
	}
}

/**
 * Progress of the given projects, or without ids of every project that is not
 * archived. Each project counts only its own tasks, not those of subprojects.
 * Projects without an entry are not readable; saved filters and Favorites
 * (negative ids) never have one.
 */
export function projectProgressQuery(projectIds?: readonly number[]) {
	const ids = projectIds && [...new Set(projectIds)].filter(id => id > 0).sort((a, b) => a - b)
	return queryOptions({
		queryKey: projectKeys.progress(ids),
		queryFn: async ({signal}) => (await fetchAllPages(async page => (await projectsProgressList({
			query: {
				page,
				project_ids: ids,
			},
			signal,
		})).data)).map(normalizeProjectProgress),
		// Sent without ids, the request would return every project.
		enabled: ids?.length !== 0,
	})
}
