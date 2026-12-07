import {computed, ref, toValue, watch, type MaybeRefOrGetter} from 'vue'
import {useActiveElement, useEventListener} from '@vueuse/core'

/**
 * Whether the focus is inside `container`, for help that shows below a field while it is in use.
 *
 * Focus taken away by a press elsewhere only counts once the press is over. Hiding the help at
 * once would move the content below it under the pointer, and the click would land on whatever
 * moved into its place.
 */
export function useSettledFocusWithin(container: MaybeRefOrGetter<HTMLElement | null | undefined>) {
	// Not useFocusWithin: it misses an autofocus that happens while mounting.
	const activeElement = useActiveElement()
	const focusWithin = computed(() => {
		const el = toValue(container)
		return Boolean(el && activeElement.value && el.contains(activeElement.value))
	})

	const settled = ref(false)
	let pressing = false

	watch(focusWithin, value => {
		if (value || !pressing) {
			settled.value = value
		}
	}, {immediate: true})

	useEventListener(window, 'pointerdown', () => {
		pressing = true
	}, {capture: true, passive: true})
	// A drag ends with dragend instead of a pointerup.
	useEventListener(window, ['pointerup', 'dragend'], () => {
		if (!pressing) return
		pressing = false
		// The click that follows the pointerup has to reach its target first.
		setTimeout(() => {
			settled.value = focusWithin.value
		})
	}, {capture: true, passive: true})

	return settled
}
