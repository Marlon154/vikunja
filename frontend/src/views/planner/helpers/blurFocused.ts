/** Gives up the focus, so the arrow keys belong to the page again. */
export function blurFocused() {
	if (document.activeElement instanceof HTMLElement) {
		document.activeElement.blur()
	}
}
