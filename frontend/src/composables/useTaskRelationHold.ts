import {computed, onScopeDispose, readonly, shallowRef} from 'vue'

import {RELATION_KIND, type IRelationKind} from '@/types/IRelationKind'
import {resolveTaskDragSettings} from '@/helpers/taskDragSettings'
import {useAuthStore} from '@/stores/auth'

// 'waiting': over the middle of a task. 'subtask': held long enough, dropping makes a subtask.
// 'choosing': held longer, the other relations are offered next to the task.
export type HoldStage = 'waiting' | 'subtask' | 'choosing'

export interface HoldTarget {
	taskId: number
	stage: HoldStage
	kind: IRelationKind
	/** False for a task that only takes a sorting drop, such as the dragged task's own subtask. */
	canRelate: boolean
	rect: {
		top: number
		left: number
		width: number
		height: number
	}
}

export interface HoldResult {
	taskId: number
	/** Null when the task was dropped before the hold time was up. */
	kind: IRelationKind | null
	/** Dropped on the lower half of the task. */
	lowerHalf: boolean
}

export const HOLD_TARGET_ATTRIBUTE = 'data-relation-target'
export const HOLD_ZONE_ATTRIBUTE = 'data-relation-zone'

/**
 * Tells what a dragged task is held on. The pointer has to rest on the middle of a task, marked
 * with data-relation-target; the edges are left to Sortable for sorting, see `sortableOptions`.
 */
export function useTaskRelationHold(canRelate: (dragged: number, target: number) => boolean) {
	const authStore = useAuthStore()
	const settings = computed(() => resolveTaskDragSettings(authStore.settings.frontend_settings.task_drag))

	const target = shallowRef<HoldTarget | null>(null)
	let element: HTMLElement | null = null
	let anchor = {x: 0, y: 0}
	let pointer = {x: 0, y: 0}
	let dragged: number | null = null
	let timers: ReturnType<typeof setTimeout>[] = []

	const sortableOptions = computed(() => settings.value.relate
		? {
			invertSwap: true,
			swapThreshold: 1 - settings.value.middle_percent / 100,
		}
		: {})

	function clear() {
		timers.forEach(clearTimeout)
		timers = []
		element = null
		target.value = null
	}

	function patch(changes: Partial<HoldTarget>) {
		if (target.value) target.value = {...target.value, ...changes}
	}

	function rectOf(el: HTMLElement): HoldTarget['rect'] {
		const {top, left, width, height} = el.getBoundingClientRect()
		return {
			top,
			left,
			width,
			height,
		}
	}

	function aim(el: HTMLElement, taskId: number) {
		clear()
		element = el
		anchor = pointer
		const allowed = dragged !== null && canRelate(dragged, taskId)
		target.value = {
			taskId,
			stage: 'waiting',
			kind: RELATION_KIND.SUBTASK,
			canRelate: allowed,
			rect: rectOf(el),
		}
		if (!allowed) return
		timers = [
			setTimeout(() => patch({stage: 'subtask'}), settings.value.subtask_ms),
			setTimeout(
				() => patch({stage: 'choosing'}),
				Math.max(settings.value.relations_ms, settings.value.subtask_ms),
			),
		]
	}

	function inMiddle({top, height}: HoldTarget['rect']) {
		return Math.abs(pointer.y - (top + height / 2)) <= height * settings.value.middle_percent / 200
	}

	function track(x: number, y: number) {
		pointer = {x, y}
		const under = document.elementFromPoint(x, y)
		const zone = under?.closest<HTMLElement>(`[${HOLD_ZONE_ATTRIBUTE}]`)
		if (target.value && zone) {
			const kind = (zone.getAttribute(HOLD_ZONE_ATTRIBUTE) || target.value.kind) as IRelationKind
			if (kind !== target.value.kind) patch({kind})
			return
		}
		const el = under?.closest<HTMLElement>(`[${HOLD_TARGET_ATTRIBUTE}]`)
		const taskId = Number(el?.getAttribute(HOLD_TARGET_ATTRIBUTE))
		if (!el || !taskId || taskId === dragged) {
			clear()
			return
		}
		const rect = rectOf(el)
		const isSame = el === element && target.value !== null
		if (isSame && target.value!.stage !== 'waiting') {
			patch({
				rect,
				kind: RELATION_KIND.SUBTASK,
			})
			return
		}
		if (!inMiddle(rect)) {
			clear()
			return
		}
		const moved = Math.hypot(x - anchor.x, y - anchor.y)
		if (!isSame || moved > settings.value.movement_px) aim(el, taskId)
	}

	// Sortable's own handlers stop at the lists, so the offered relations need this to accept a drop.
	function onDragOver(event: DragEvent) {
		track(event.clientX, event.clientY)
		if (target.value) event.preventDefault()
	}

	function onPointerMove(event: PointerEvent) {
		track(event.clientX, event.clientY)
	}

	function detach() {
		// A mouse drags natively and sends dragover; touch is Sortable's fallback and sends pointermove.
		document.removeEventListener('dragover', onDragOver, true)
		document.removeEventListener('pointermove', onPointerMove, true)
		dragged = null
		clear()
	}

	function start(taskId: number) {
		detach()
		if (!settings.value.relate) return
		dragged = taskId
		document.addEventListener('dragover', onDragOver, true)
		document.addEventListener('pointermove', onPointerMove, true)
	}

	function stop(originalEvent?: Event): HoldResult | null {
		const held = target.value
		const lowerHalf = held !== null && pointer.y > held.rect.top + held.rect.height / 2
		detach()
		// Only Escape ends a drag over a task without a drop.
		if (!held || originalEvent?.type === 'dragend') return null
		return {
			taskId: held.taskId,
			kind: held.stage === 'waiting' ? null : held.kind,
			lowerHalf,
		}
	}

	onScopeDispose(detach)

	return {
		target: readonly(target),
		settings,
		sortableOptions,
		// For Sortable's onMove: nothing swaps places while a task is held on another one.
		allowMove: () => target.value === null,
		start,
		stop,
	}
}

export type TaskRelationHold = ReturnType<typeof useTaskRelationHold>
