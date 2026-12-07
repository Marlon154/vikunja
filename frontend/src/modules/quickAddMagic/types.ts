import type {IRepeatAfter} from '@/types/IRepeatAfter'

export interface repeatParsedResult {
	textWithoutMatched: string,
	repeats: IRepeatAfter | null,
}

export interface ParsedTaskText {
	text: string,
	date: Date | null,
	labels: string[],
	project: string | null,
	priority: number | null,
	assignees: string[],
	repeats: IRepeatAfter | null,
}

export interface Prefixes {
	label: string,
	project: string,
	priority: string,
	assignee: string,
}

export type QuickAddTokenKind = keyof Prefixes | 'date' | 'repeat'

export interface QuickAddToken {
	kind: QuickAddTokenKind,
	from: number,
	to: number,
}
