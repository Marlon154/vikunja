import {computed, toValue, type MaybeRefOrGetter} from 'vue'
import {useQuery} from '@tanstack/vue-query'

import {projectProgressQuery} from '@/client/queries/projectProgress'

/**
 * Task progress by project id, of the given projects or of all that are not archived.
 * Projects without tasks are left out: they have no progress to show.
 */
export function useProjectProgress(projectIds?: MaybeRefOrGetter<readonly number[]>) {
	const query = useQuery(computed(() => projectProgressQuery(toValue(projectIds))))
	return computed(() => new Map((query.data.value ?? [])
		.filter(progress => progress.total_tasks > 0)
		.map(progress => [progress.project_id, progress])))
}
