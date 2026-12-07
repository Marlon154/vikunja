export type TextField = HTMLInputElement | HTMLTextAreaElement

// Everything that decides where a character of a text field ends up on screen.
const LAYOUT_PROPERTIES = [
	'direction',
	'boxSizing',
	'width',
	'height',
	'borderTopWidth',
	'borderRightWidth',
	'borderBottomWidth',
	'borderLeftWidth',
	'borderStyle',
	'paddingTop',
	'paddingRight',
	'paddingBottom',
	'paddingLeft',
	'fontStyle',
	'fontVariant',
	'fontWeight',
	'fontStretch',
	'fontSize',
	'fontFamily',
	'fontFeatureSettings',
	'fontKerning',
	'lineHeight',
	'textAlign',
	'textTransform',
	'textIndent',
	'letterSpacing',
	'wordSpacing',
	'tabSize',
] as const

/** Gives `target` the text layout of `field`, so the same string wraps and lines up the same way. */
export function copyTextLayout(field: TextField, target: HTMLElement) {
	const computed = getComputedStyle(field)
	for (const property of LAYOUT_PROPERTIES) {
		target.style[property] = computed[property]
	}
	const isInput = field.nodeName === 'INPUT'
	target.style.whiteSpace = isInput ? 'pre' : 'pre-wrap'
	target.style.overflowWrap = isInput ? 'normal' : 'break-word'
	target.style.borderColor = 'transparent'
	// An <input> centres its single line vertically, a div would put it at the top.
	if (isInput) {
		target.style.lineHeight = `${field.clientHeight - parseFloat(computed.paddingTop) - parseFloat(computed.paddingBottom)}px`
	}
}

/** The caret's position in viewport coordinates, as a zero-width rect one line high. */
export function getCaretClientRect(field: TextField, position: number): DOMRect {
	const mirror = document.createElement('div')
	copyTextLayout(field, mirror)
	mirror.style.position = 'absolute'
	mirror.style.visibility = 'hidden'
	mirror.style.overflow = 'hidden'
	mirror.style.top = '0'
	mirror.style.left = '-9999px'
	mirror.textContent = field.value.substring(0, position)

	const marker = document.createElement('span')
	marker.textContent = field.value.substring(position) || '.'
	mirror.appendChild(marker)
	document.body.appendChild(mirror)

	const computed = getComputedStyle(field)
	const fieldRect = field.getBoundingClientRect()
	const lineHeight = parseFloat(computed.lineHeight) || parseFloat(computed.fontSize) * 1.2
	const isInput = field.nodeName === 'INPUT'
	const top = isInput
		? fieldRect.top + (fieldRect.height - lineHeight) / 2
		: fieldRect.top + parseFloat(computed.borderTopWidth) + marker.offsetTop - field.scrollTop
	const left = fieldRect.left + parseFloat(computed.borderLeftWidth) + marker.offsetLeft - field.scrollLeft
	mirror.remove()

	return new DOMRect(Math.min(left, fieldRect.right), top, 0, lineHeight)
}
