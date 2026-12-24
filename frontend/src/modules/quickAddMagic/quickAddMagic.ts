import {parseDate} from './dateParser'
import {getDuration} from './durationParser'
import {withoutKeywordItems} from './keywordParser'
import {findPlaces} from './placeParser'
import {PrefixMode, toSyntax, type PrefixesInput} from './prefixes'
import {getItemsFromPrefix, getLabelsFromPrefix, getProjectFromPrefix} from './prefixParser'
import {getPriority} from './priorityParser'
import {findRelations} from './relationParser'
import {getRepeats} from './repeatParser'
import {cleanupItemText, cleanupResult} from './textCleanup'
import type {ParsedTaskText} from './types'

/**
 * Parses task text for dates, assignees, labels, projects, priorities and returns an object with all found intents.
 *
 * @param text
 */
export const parseTaskText = (
	text: string,
	prefixesMode: PrefixesInput = PrefixMode.Default,
	now: Date = new Date(),
): ParsedTaskText => {
	const result: ParsedTaskText = {
		text: text,
		date: null,
		labels: [],
		project: null,
		priority: null,
		assignees: [],
		repeats: null,
		duration: null,
		relations: [],
		places: [],
	}

	// If the entire text is wrapped in quotes, strip them and skip all parsing
	if (
		text.length >= 2
		&& ((text.startsWith('"') && text.endsWith('"'))
			|| (text.startsWith('\'') && text.endsWith('\'')))
	) {
		result.text = text.slice(1, -1)
		return result
	}

	const prefixes = toSyntax(prefixesMode)
	if (prefixes === undefined) {
		return result
	}
	const {languages, dateOrder} = prefixes

	// First, because the name of another task or a place can hold anything the parsers below look for.
	result.relations = findRelations(text, languages)
	result.places = findPlaces(text, languages)
	result.text = withoutKeywordItems(text, languages)

	result.labels = getLabelsFromPrefix(result.text, prefixes) ?? []
	result.text = cleanupItemText(result.text, result.labels, prefixes.label)

	result.project = getProjectFromPrefix(result.text, prefixes)
	result.text = result.project !== null ? cleanupItemText(result.text, [result.project], prefixes.project) : result.text

	result.priority = getPriority(result.text, prefixes.priority)
	result.text = result.priority !== null ? cleanupItemText(result.text, [String(result.priority)], prefixes.priority) : result.text

	result.assignees = getItemsFromPrefix(result.text, prefixes.assignee)

	const withoutDuration = getDuration(result.text, languages)
	result.text = withoutDuration.textWithoutMatched
	result.duration = withoutDuration.duration

	const {textWithoutMatched, repeats} = getRepeats(result.text, languages)
	result.text = textWithoutMatched
	result.repeats = repeats

	const {newText, date} = parseDate(result.text, now, languages, dateOrder)
	result.text = newText
	result.date = date

	return cleanupResult(result, prefixes)
}
