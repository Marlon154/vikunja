import type {RepeatUnit} from '@/helpers/repeat'
import type {IRelationKind} from '@/types/IRelationKind'
import type {DateOrder} from './dateOrder'
import type {QuickAddLanguage} from './languages'

export interface TextRange {
	from: number,
	to: number,
}

export interface ParsedRepeat {
	unit: Exclude<RepeatUnit, ''>,
	interval: number,
	// Days of a weekday repeat, bit 0 is Sunday; 0 follows the work week.
	weekdays: number,
}

export interface RepeatPattern {
	regex: RegExp,
	/** null when the words mean something else after all. */
	repeat: (match: RegExpExecArray) => ParsedRepeat | null,
}

export interface repeatParsedResult {
	textWithoutMatched: string,
	repeats: ParsedRepeat | null,
	range?: TextRange,
}

export interface FoundTime extends TextRange {
	hours: number,
	minutes: number,
}

export interface ParsedRelation {
	/** What the named task is to the new one. */
	kind: IRelationKind,
	name: string,
	/** As typed, to put it back when no such task exists. */
	raw: string,
}

export interface ParsedPlace {
	name: string,
	/** As typed, to put it back when no such place exists. */
	raw: string,
}

export interface ParsedTaskText {
	text: string,
	date: Date | null,
	labels: string[],
	project: string | null,
	priority: number | null,
	assignees: string[],
	repeats: ParsedRepeat | null,
	// How long the task takes, in seconds.
	duration: number | null,
	relations: ParsedRelation[],
	places: ParsedPlace[],
}

export interface Prefixes {
	label: string,
	project: string,
	priority: string,
	assignee: string,
}

/** What quick add magic reads a text with. */
export interface QuickAddSyntax extends Prefixes {
	/** In the order suggestions are listed. */
	languages: readonly QuickAddLanguage[],
	dateOrder: DateOrder,
}

export type QuickAddTokenKind = keyof Prefixes | 'date' | 'repeat' | 'duration' | 'keyword' | 'relation' | 'place'

export interface QuickAddToken extends TextRange {
	kind: QuickAddTokenKind,
}
