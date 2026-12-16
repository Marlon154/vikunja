import {readonly, ref} from 'vue'
import {tryOnScopeDispose} from '@vueuse/core'

// How long a dragged task has to stay over a folded day before the day opens.
export const HOVER_OPEN_MS = 500

// Opens what a dragged (or picked) task is held over for a moment, like a folder in a file
// manager. Every kind of drag reports what it is over with `hover`: a key, or null when it is over
// nothing that opens. Reporting the same key again keeps the timer running.
export function useHoverOpen(open: (key: string) => void, delayMs = HOVER_OPEN_MS) {
	const hovered = ref<string | null>(null)
	let timer: ReturnType<typeof setTimeout> | undefined

	function hover(key: string | null) {
		if (key === hovered.value) {
			return
		}
		clearTimeout(timer)
		hovered.value = key
		if (key !== null) {
			timer = setTimeout(() => {
				hovered.value = null
				open(key)
			}, delayMs)
		}
	}

	tryOnScopeDispose(() => clearTimeout(timer))

	return {hovered: readonly(hovered), hover}
}
