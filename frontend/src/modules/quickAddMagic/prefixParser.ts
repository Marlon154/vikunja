import {withoutKeywordItems} from './keywordParser'
import {toSyntax, type PrefixesInput} from './prefixes'

export const getItemsFromPrefix = (text: string, prefix: string): string[] => {
	const items: string[] = []

	const itemParts = text.split(' ' + prefix)
	if (text.startsWith(prefix)) {
		const firstItem = text.split(prefix)[1]
		itemParts.unshift(firstItem)
	}

	itemParts.forEach((p, index) => {
		// First part contains the rest
		if (index < 1) {
			return
		}

		if (p.startsWith(prefix)) {
			p = p.substring(1)
		}

		let itemText
		if (p.charAt(0) === '\'') {
			itemText = p.split('\'')[1]
		} else if (p.charAt(0) === '"') {
			itemText = p.split('"')[1]
		} else {
			// Only until the next space
			itemText = p.split(' ')[0]
		}

		if (itemText !== '') {
			items.push(itemText)
		}
	})

	return Array.from(new Set(items))
}

export const getProjectFromPrefix = (text: string, prefixMode: PrefixesInput): string | null => {
	const syntax = toSyntax(prefixMode)
	if(typeof syntax === 'undefined') {
		return null
	}
	const projects: string[] = getItemsFromPrefix(withoutKeywordItems(text, syntax.languages), syntax.project)
	return projects.length > 0 ? projects[0] : null
}

export const getLabelsFromPrefix = (text: string, prefixMode: PrefixesInput): string[] | null => {
	const syntax = toSyntax(prefixMode)
	if(typeof syntax === 'undefined') {
		return null
	}
	return getItemsFromPrefix(withoutKeywordItems(text, syntax.languages), syntax.label)
}
