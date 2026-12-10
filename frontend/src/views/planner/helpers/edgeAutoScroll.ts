const EDGE_PX = 48
const MAX_STEP_PX = 16

/**
 * How far to scroll in one frame while the pointer sits at `y` in a container spanning
 * `top`..`bottom`: nothing in the middle, faster the closer the pointer is to (or past) an edge.
 */
export function edgeScrollStep(y: number, top: number, bottom: number): number {
	if (bottom - top < 2 * EDGE_PX) {
		return 0
	}
	if (y < top + EDGE_PX) {
		return -Math.ceil(MAX_STEP_PX * Math.min((top + EDGE_PX - y) / EDGE_PX, 1))
	}
	if (y > bottom - EDGE_PX) {
		return Math.ceil(MAX_STEP_PX * Math.min((y - (bottom - EDGE_PX)) / EDGE_PX, 1))
	}
	return 0
}

/**
 * Scrolls a container while something is dragged near its top or bottom edge, also while
 * the pointer rests there. `onScroll` runs after every step, for drags that measure their
 * distance against the scroll position.
 */
export function createEdgeAutoScroll(getContainer: () => HTMLElement | null, onScroll?: () => void) {
	let frame: number | null = null
	let pointerY = 0

	function tick() {
		frame = null
		const container = getContainer()
		if (!container) {
			return
		}
		const rect = container.getBoundingClientRect()
		const step = edgeScrollStep(pointerY, rect.top, rect.bottom)
		if (step === 0) {
			return
		}
		const before = container.scrollTop
		container.scrollTop = before + step
		if (container.scrollTop !== before) {
			onScroll?.()
			frame = requestAnimationFrame(tick)
		}
	}

	return {
		update(y: number) {
			pointerY = y
			if (frame === null) {
				frame = requestAnimationFrame(tick)
			}
		},
		stop() {
			if (frame !== null) {
				cancelAnimationFrame(frame)
				frame = null
			}
		},
	}
}
