// Holding a dragged task on another one relates the two, see useTaskRelationHold.

// Dragging a task that has subtasks onto another one: ask, take them along, or move only the task.
export const SUBTREE_CHOICES = ['ask', 'all', 'single'] as const
export type SubtreeChoice = typeof SUBTREE_CHOICES[number]

export interface TaskDragSettings {
	relate: boolean
	/** How long to hold before a drop makes the task a subtask. */
	subtask_ms: number
	/** How long to hold before the other relations are offered, counted from the same start. */
	relations_ms: number
	/** Moving further than this starts the hold over. */
	movement_px: number
	/** The middle part of a task that counts for holding; its edges sort. */
	middle_percent: number
	with_subtasks: SubtreeChoice
}

// Tuned by the owner on a prototype: sorting drags paused for up to about 300 ms.
export function defaultTaskDragSettings(): TaskDragSettings {
	return {
		relate: true,
		subtask_ms: 400,
		relations_ms: 800,
		movement_px: 20,
		middle_percent: 50,
		with_subtasks: 'ask',
	}
}

export type TaskDragNumberKey = 'subtask_ms' | 'relations_ms' | 'movement_px' | 'middle_percent'

export const TASK_DRAG_LIMITS: Record<TaskDragNumberKey, {min: number, max: number, step: number}> = {
	subtask_ms: {
		min: 200,
		max: 3000,
		step: 50,
	},
	relations_ms: {
		min: 300,
		max: 5000,
		step: 50,
	},
	movement_px: {
		min: 5,
		max: 100,
		step: 5,
	},
	middle_percent: {
		min: 20,
		max: 80,
		step: 5,
	},
}

export function isValidTaskDragNumber(key: TaskDragNumberKey, value: unknown): value is number {
	const {min, max} = TASK_DRAG_LIMITS[key]
	return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

export interface TaskDragError {
	key: TaskDragNumberKey
	problem: 'range' | 'order'
}

/** What keeps edited settings from being saved. */
export function taskDragErrors(settings: TaskDragSettings): TaskDragError[] {
	const errors: TaskDragError[] = (Object.keys(TASK_DRAG_LIMITS) as TaskDragNumberKey[])
		.filter(key => !isValidTaskDragNumber(key, settings[key]))
		.map(key => ({
			key,
			problem: 'range',
		}))
	if (errors.length === 0 && settings.relations_ms <= settings.subtask_ms) {
		errors.push({
			key: 'relations_ms',
			problem: 'order',
		})
	}
	return errors
}

/** The stored value over the defaults: anything missing or unusable gets its default. */
export function resolveTaskDragSettings(raw: unknown): TaskDragSettings {
	const settings = defaultTaskDragSettings()
	if (typeof raw !== 'object' || raw === null) return settings
	const stored = raw as Record<string, unknown>
	if (typeof stored.relate === 'boolean') settings.relate = stored.relate
	if (SUBTREE_CHOICES.includes(stored.with_subtasks as SubtreeChoice)) {
		settings.with_subtasks = stored.with_subtasks as SubtreeChoice
	}
	for (const key of Object.keys(TASK_DRAG_LIMITS) as TaskDragNumberKey[]) {
		const value = stored[key]
		if (isValidTaskDragNumber(key, value)) settings[key] = value
	}
	return settings
}
