import {parseDate} from './dateParser'
import {getDuration} from './durationParser'
import {findKeywordItems} from './keywordParser'
import {PREFIX_KINDS, toSyntax, type PrefixesInput} from './prefixes'
import {parseTaskText} from './quickAddMagic'
import {getRepeats} from './repeatParser'
import {escapeRegExp, withSeparators} from './textCleanup'
import type {QuickAddSyntax, QuickAddToken, QuickAddTokenKind, TextRange} from './types'

// What parseSubtasksViaIndention strips from a line before parsing it.
const LINE_LEAD = /^[ \t]*((\* |\+ |- )(\[ \] )?)?/

// Mirrors getItemsFromPrefix: an item starts the text or follows a space; a quoted item runs to
// its closing quote, anything else to the next space.
const prefixTokenRegex = (prefix: string) => new RegExp(`(^| )${escapeRegExp(prefix)}("[^"]*"?|'[^']*'?|[^ ]+)`, 'g')

function isQuotedLine(line: string) {
	return line.length >= 2 && (line[0] === '"' || line[0] === '\'') && line.endsWith(line[0])
}

function scanPrefixTokens(line: string, prefixes: QuickAddSyntax): QuickAddToken[] {
	const tokens: QuickAddToken[] = findKeywordItems(line, prefixes.languages).map(({keyword, from, to}) => ({
		kind: keyword === 'place' ? 'place' : 'relation',
		from,
		to,
	}))
	const overlaps = (from: number, to: number) => tokens.some(token => from < token.to && to > token.from)

	for (const kind of PREFIX_KINDS) {
		for (const match of line.matchAll(prefixTokenRegex(prefixes[kind]))) {
			const from = match.index + match[1].length
			const to = from + prefixes[kind].length + match[2].length
			const value = match[2].replace(/^["']|["']$/g, '')
			if (value === '' || overlaps(from, to) || (kind === 'priority' && !/^[1-5]$/.test(value))) {
				continue
			}
			tokens.push({kind, from, to})
			// parseTaskText only takes the first project and the first valid priority.
			if (kind === 'project' || kind === 'priority') {
				break
			}
		}
	}

	return tokens
}

/** Indices of `before` that are missing from `after`, or null when `after` is not `before` with characters removed. */
function removedIndices(before: string, after: string): number[] | null {
	const removed: number[] = []
	let j = 0
	for (let i = 0; i < before.length; i++) {
		if (j < after.length && before[i] === after[j]) {
			j++
		} else {
			removed.push(i)
		}
	}
	return j === after.length ? removed : null
}

function toRanges(line: string, indices: number[], kind: QuickAddTokenKind): QuickAddToken[] {
	const ranges: QuickAddToken[] = []
	for (const index of [...indices].sort((a, b) => a - b)) {
		const last = ranges[ranges.length - 1]
		if (last && last.to === index) {
			last.to++
		} else {
			ranges.push({kind, from: index, to: index + 1})
		}
	}
	return ranges
		.map(range => {
			while (range.from < range.to && /\s/.test(line[range.from])) range.from++
			while (range.to > range.from && /\s/.test(line[range.to - 1])) range.to--
			return range
		})
		.filter(range => range.to > range.from)
}

function scanDateTokens(
	line: string,
	prefixTokens: QuickAddToken[],
	{languages, dateOrder}: QuickAddSyntax,
	now: Date,
): QuickAddToken[] {
	// parseTaskText removes relations, places, labels, the project and the priority (with the space after them)
	// before it looks for durations, repeats and dates. Assignees stay in.
	const removedFirst = new Set<number>()
	for (const token of prefixTokens) {
		if (token.kind === 'assignee') continue
		for (let i = token.from; i < token.to; i++) removedFirst.add(i)
		if (line[token.to] === ' ') removedFirst.add(token.to)
	}
	const index = [...line].map((_, i) => i).filter(i => !removedFirst.has(i))
	let text = index.map(i => line[i]).join('')

	const tokens: QuickAddToken[] = []
	const add = (kind: QuickAddTokenKind, {from, to}: TextRange) => {
		tokens.push(...toRanges(line, index.slice(from, to), kind))
	}
	const cut = (kind: QuickAddTokenKind, range: TextRange, after: string) => {
		add(kind, range)
		const {from, to} = withSeparators(text, range)
		index.splice(from, to - from)
		text = after
	}

	const withoutDuration = getDuration(text, languages)
	if (withoutDuration.range) cut('duration', withoutDuration.range, withoutDuration.textWithoutMatched)

	const withoutRepeat = getRepeats(text, languages)
	if (withoutRepeat.range) cut('repeat', withoutRepeat.range, withoutRepeat.textWithoutMatched)

	const {newText, date, ranges} = parseDate(text, now, languages, dateOrder)
	if (ranges) {
		ranges.forEach(range => add('date', range))
	} else if (date !== null) {
		// The other date parsers only report what is left of the text.
		const removed = removedIndices(text, newText) ?? []
		tokens.push(...toRanges(line, removed.map(i => index[i]), 'date'))
	}

	return tokens
}

function scanLine(line: string, prefixes: QuickAddSyntax, now: Date): QuickAddToken[] {
	// A title that is only magic, or wrapped in quotes, is created literally.
	if (isQuotedLine(line) || !parseTaskText(line, prefixes, now).text) {
		return []
	}
	const prefixTokens = scanPrefixTokens(line, prefixes)
	return [...prefixTokens, ...scanDateTokens(line, prefixTokens, prefixes, now)]
}

/**
 * Where in `text` quick add magic will pick something up, per line as multi-line input is
 * parsed. Ranges are character offsets into `text`, sorted.
 */
export function getQuickAddTokens(text: string, prefixesInput: PrefixesInput, now: Date = new Date()): QuickAddToken[] {
	const prefixes = toSyntax(prefixesInput)
	if (prefixes === undefined) {
		return []
	}

	const tokens: QuickAddToken[] = []
	let offset = 0
	for (const rawLine of text.split('\n')) {
		const line = rawLine.replace(/\r$/, '')
		const lead = LINE_LEAD.exec(line)?.[0].length ?? 0
		for (const token of scanLine(line.slice(lead), prefixes, now)) {
			tokens.push({...token, from: token.from + offset + lead, to: token.to + offset + lead})
		}
		offset += rawLine.length + 1
	}
	return tokens.sort((a, b) => a.from - b.from)
}
