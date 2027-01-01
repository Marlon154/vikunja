import type {Locator} from '@playwright/test'

/** The WCAG contrast ratio of the text of an element to the background behind it. */
export function contrastOf(element: Locator): Promise<number> {
	return element.evaluate(node => {
		const channels = (colour: string) => colour.match(/[\d.]+/g)!.map(Number)
		const luminance = (colour: string) => {
			const [red, green, blue] = channels(colour)
				.map(value => value / 255)
				.map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
			return .2126 * red + .7152 * green + .0722 * blue
		}
		let behind: Element | null = node
		while (behind && channels(getComputedStyle(behind).backgroundColor)[3] === 0) behind = behind.parentElement
		const [darker, lighter] = [
			luminance(getComputedStyle(node).color),
			luminance(getComputedStyle(behind ?? document.documentElement).backgroundColor),
		].sort((a, b) => a - b)
		return (lighter + .05) / (darker + .05)
	})
}
