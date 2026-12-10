import type {InjectionKey, Ref} from 'vue'

import type {TaskResponse} from '@/client/queries/tasks'

export const PLANNER_VIEW_MODES = ['month', 'week', 'day'] as const

export type PlannerViewMode = typeof PLANNER_VIEW_MODES[number]

// A single concrete placement of a task on the calendar grid. Recurring tasks
// expand into one real occurrence (the stored task) plus dimmed, read-only
// ghost occurrences projected forward across the visible range.
export interface PlannedOccurrence {
	key: string
	task: TaskResponse
	start: Date
	end: Date
	isGhost: boolean
}

// Day key of the all-day target (cell or day header) currently hovered by a
// drag. Provided by CalendarGrid; blocks update it during pointer drags so
// those get the same drop-target highlight as native HTML5 drags.
export const ALL_DAY_DROP_TARGET: InjectionKey<Ref<string | null>> = Symbol('plannerAllDayDropTarget')

// Where a quick-done check sits: done tasks may stay on the grid (the "show
// done tasks" setting) but never in the sidebar, which lists open tasks only.
export type PlannerSurface = 'grid' | 'sidebar'

// Quick "mark as done" from any planner item. Provided by PlannerView so the
// grids and the sidebar don't thread the handler through every level.
export interface PlannerQuickDone {
	toggle: (task: TaskResponse) => void
	// True while a task just marked done fades out of `surface`.
	isLeaving: (task: TaskResponse, surface: PlannerSurface) => boolean
}

export const PLANNER_QUICK_DONE: InjectionKey<PlannerQuickDone> = Symbol('plannerQuickDone')

// A native drag (a sidebar row, an all-day chip) only reveals the task it carries on drop. The
// time grid shows the slot a task would take while it hovers, so whoever starts such a drag says
// how long its task is.
export interface PlannerDragPreview {
	// Seconds the dragged task would block on the time grid; null while nothing is dragged.
	seconds: Ref<number | null>
	start: (task: TaskResponse) => void
}

export const PLANNER_DRAG_PREVIEW: InjectionKey<PlannerDragPreview> = Symbol('plannerDragPreview')

// Extra drag data next to the task id in text/plain. Browsers lowercase the type.
// The day (YYYY-MM-DD) of the cell a chip was picked up from, so a drop on
// another day can move the task by the difference instead of resetting its time.
export const PLANNER_DRAG_FROM_DAY = 'application/x-vikunja-planner-day'
// Marks a drag that started on a sidebar row.
export const PLANNER_DRAG_FROM_SIDEBAR = 'application/x-vikunja-planner-sidebar'
