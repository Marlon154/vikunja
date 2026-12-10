import type {RepeatUnit} from '@/helpers/repeat'

export interface ParsedRepeat {
	unit: Exclude<RepeatUnit, ''>,
	interval: number,
	// Days of a weekday repeat, bit 0 is Sunday; 0 follows the work week.
	weekdays: number,
}

export interface repeatParsedResult {
	textWithoutMatched: string,
	repeats: ParsedRepeat | null,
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
}

export interface Prefixes {
	label: string,
	project: string,
	priority: string,
	assignee: string,
}

export type QuickAddTokenKind = keyof Prefixes | 'date' | 'repeat' | 'duration'

export interface QuickAddToken {
	kind: QuickAddTokenKind,
	from: number,
	to: number,
}
