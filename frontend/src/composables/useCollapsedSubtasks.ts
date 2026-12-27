import {computed} from 'vue'
import {createGlobalState, useLocalStorage} from '@vueuse/core'

/** The tasks whose subtasks are folded away in the list and on the board, remembered on this device. */
export const useCollapsedSubtasks = createGlobalState(() => {
	const stored = useLocalStorage<number[]>('collapsedSubtasks', [])
	const collapsedIds = computed(() => new Set(stored.value))

	function isCollapsed(taskId: number) {
		return collapsedIds.value.has(taskId)
	}

	function toggle(taskId: number) {
		stored.value = isCollapsed(taskId)
			? stored.value.filter(id => id !== taskId)
			: [...stored.value, taskId]
	}

	return {
		isCollapsed,
		toggle,
	}
})
