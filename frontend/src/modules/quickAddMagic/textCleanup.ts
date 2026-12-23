import type {ParsedTaskText, Prefixes, TextRange} from './types'

export const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export const cleanupItemText = (text: string, items: string[], prefix: string): string => {
	items.forEach(l => {
		if (l === '') {
			return
		}
		const escaped = escapeRegExp(l)
		text = text
			.replace(new RegExp(`\\${prefix}'${escaped}' `, 'ig'), '')
			.replace(new RegExp(`\\${prefix}'${escaped}'`, 'ig'), '')
			.replace(new RegExp(`\\${prefix}"${escaped}" `, 'ig'), '')
			.replace(new RegExp(`\\${prefix}"${escaped}"`, 'ig'), '')
			.replace(new RegExp(`\\${prefix}${escaped} `, 'ig'), '')
			// Only where the item ends, so removing "*work" leaves "*workshop" intact
			.replace(new RegExp(`\\${prefix}${escaped}(?=\\s|$)`, 'ig'), '')
	})
	return text
}

export const cleanupResult = (result: ParsedTaskText, prefixes: Prefixes): ParsedTaskText => {
	result.text = cleanupItemText(result.text, result.labels, prefixes.label)
	result.text = result.project !== null ? cleanupItemText(result.text, [result.project], prefixes.project) : result.text
	result.text = result.priority !== null ? cleanupItemText(result.text, [String(result.priority)], prefixes.priority) : result.text
	// Not removing assignees to avoid removing @text where the user does not exist
	result.text = result.text.trim()

	return result
}

/**
 * A phrase with what only set it apart: the space before it, the comma in "Sport, every monday" or
 * the colon in "Jeden Montag: Sport".
 */
export function withSeparators(text: string, {from, to}: TextRange): TextRange {
	const before = text.slice(0, from)
	const after = text.slice(to)
	if (before === '') {
		return {from, to: to + /^(?:[,:;]\s*)?/.exec(after)![0].length}
	}
	const start = after.trim() === '' ? before.replace(/,?\s*$/, '') : before.replace(/ $/, '')
	return {from: start.length, to}
}

/** The text without the date and time in it. */
export function withoutRanges(text: string, ranges: readonly TextRange[]): string {
	return ranges.reduceRight((rest, {from, to}) => {
		const before = rest.slice(0, from).trimEnd()
		const after = rest.slice(to).trimStart()
		if (before === '') {
			return after.replace(/^(?:[,:;]|[–—-](?=\s))\s*/, '')
		}
		if (after === '') {
			return before.replace(/(?:,|\s[–—-])$/, '')
		}
		if (/[,:;]$/.test(before)) {
			return `${before} ${after.replace(/^[,:;]\s*/, '')}`
		}
		return /^[,.;:!?)]/.test(after) ? before + after : `${before} ${after}`
	}, text)
}
