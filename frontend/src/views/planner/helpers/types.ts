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

// Quick "mark as done" from any planner item. Provided by the planner so the
// grids and the sidebar don't thread the handler through every level.
export interface PlannerQuickDone {
	toggle: (task: TaskResponse) => void
	// True while a task just marked done fades out of `surface`.
	isLeaving: (task: TaskResponse, surface: PlannerSurface) => boolean
}

export const PLANNER_QUICK_DONE: InjectionKey<PlannerQuickDone> = Symbol('plannerQuickDone')

// Putting a task on the grid without a block to drag: by a native drag (a sidebar row, an all-day
// chip), or by picking the task first and then clicking or tapping where it goes, which is the
// only way that works with a finger and a keyboard.
export interface PlannerPlacement {
	// Seconds the task on its way would block on the time grid; null while there is none. A native
	// drag only reveals its task on drop, so whoever starts one says how long the task is.
	seconds: Ref<number | null>
	startDrag: (task: TaskResponse) => void
	// The task picked to be placed with the next click or tap on the grid.
	picked: Ref<TaskResponse | null>
	pick: (task: TaskResponse) => void
}

export const PLANNER_PLACEMENT: InjectionKey<PlannerPlacement> = Symbol('plannerPlacement')

// Extra drag data next to the task id (dragData.ts). Browsers lowercase the type.
// The day (YYYY-MM-DD) of the cell a chip was picked up from, so a drop on
// another day can move the task by the difference instead of resetting its time.
export const PLANNER_DRAG_FROM_DAY = 'application/x-vikunja-planner-day'
// Marks a drag that started on a sidebar row.
export const PLANNER_DRAG_FROM_SIDEBAR = 'application/x-vikunja-planner-sidebar'

// A folded day (a strip in a work week) that a dragged or picked task is held over opens after a
// moment. Provided by CalendarGrid; strips report native drags and picked tasks, blocks report
// their pointer drags, with the day key of the strip under the pointer or null. Every part of a
// strip carries its day key in `data-folded-day`.
export interface PlannerFoldHover {
	hovered: Readonly<Ref<string | null>>
	hover: (key: string | null) => void
}

export const PLANNER_FOLD_HOVER: InjectionKey<PlannerFoldHover> = Symbol('plannerFoldHover')

// What the planner may do with a task, and whether it may create any. Provided by the planner;
// every surface (blocks, chips, sidebar rows, empty time) asks before it offers a gesture.
export interface PlannerTaskAccess {
	// Moving, resizing, unscheduling, placing and completing. Opening is always allowed.
	canEdit: (task: TaskResponse) => boolean
	// Busy time: a task from another project, shown read-only in a project's planner.
	isBusy: (task: TaskResponse) => boolean
	// Whether a click or drag on empty time creates a task.
	canCreate: Readonly<Ref<boolean>>
}

export const PLANNER_TASK_ACCESS: InjectionKey<PlannerTaskAccess> = Symbol('plannerTaskAccess')

// How a task's place in the plan has to do with other tasks. Provided by the planner; every
// surface marks its tasks with it.
export interface PlannerRelations {
	// The task under the pointer or in focus, whose linked tasks stand out.
	hover: (task: TaskResponse | null) => void
	isLinked: (task: TaskResponse) => boolean
	// Titles of the open tasks this one has to wait for.
	waitingFor: (task: TaskResponse) => string[]
	// The task it has to wait for but is planned before the end of; null for one that can't be moved.
	conflictOf: (task: TaskResponse) => TaskResponse | null
	moveBehind: (task: TaskResponse) => Promise<void>
	// One line each for its parent and what it waits for; empty without either.
	describe: (task: TaskResponse) => string
}

export const PLANNER_RELATIONS: InjectionKey<PlannerRelations> = Symbol('plannerRelations')

// The days with a column of their own, for the blocks' day moves. Provided by CalendarGrid.
export const PLANNER_OPEN_DAYS: InjectionKey<Readonly<Ref<readonly Date[]>>> = Symbol('plannerOpenDays')

// Changes made with the keys on a focused block. Provided by the planner.
export interface PlannerKeyboard {
	reschedule: (change: {task: TaskResponse, start: Date, end: Date}) => void
	unschedule: (task: TaskResponse) => void
}

export const PLANNER_KEYBOARD: InjectionKey<PlannerKeyboard> = Symbol('plannerKeyboard')
