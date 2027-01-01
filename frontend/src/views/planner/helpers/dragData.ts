// A type of our own rather than text/plain, so text dragged in from elsewhere
// (a selected "42", a link) is never read as a task id.
const TASK_DRAG_TYPE = 'application/x-vikunja-planner-task'

export function setDraggedTask(event: DragEvent, taskId: number) {
	if (!event.dataTransfer) {
		return
	}
	event.dataTransfer.setData(TASK_DRAG_TYPE, String(taskId))
	event.dataTransfer.effectAllowed = 'move'
}

// null for any drag that did not start on a planner task.
export function getDraggedTaskId(event: DragEvent): number | null {
	const id = Number(event.dataTransfer?.getData(TASK_DRAG_TYPE))
	// Tasks created offline have a negative id until they are sent.
	return Number.isInteger(id) && id !== 0 ? id : null
}
