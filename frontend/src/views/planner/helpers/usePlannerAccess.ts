import {inject, ref} from 'vue'

import {PLANNER_TASK_ACCESS, type PlannerTaskAccess} from './types'

const EVERYTHING_ALLOWED: PlannerTaskAccess = {
	canEdit: () => true,
	isBusy: () => false,
	canCreate: ref(true),
}

/** The planner's task access; outside a planner (a component on its own) everything is allowed. */
export function usePlannerAccess(): PlannerTaskAccess {
	return inject(PLANNER_TASK_ACCESS, EVERYTHING_ALLOWED)
}
