import {DEFAULT_DATE_ORDER} from './dateOrder'
import {DEFAULT_LANGUAGES} from './languages'
import type {Prefixes, QuickAddSyntax} from './types'

const VIKUNJA_PREFIXES: Prefixes = {
	label: '*',
	project: '+',
	priority: '!',
	assignee: '@',
}

const TODOIST_PREFIXES: Prefixes = {
	label: '@',
	project: '#',
	priority: '!',
	assignee: '+',
}

export enum PrefixMode {
	Disabled = 'disabled',
	Default = 'vikunja',
	Todoist = 'todoist',
	Custom = 'custom',
}

export const PREFIXES = {
	[PrefixMode.Disabled]: undefined,
	[PrefixMode.Default]: VIKUNJA_PREFIXES,
	[PrefixMode.Todoist]: TODOIST_PREFIXES,
	// The characters live in the user's settings, see resolvePrefixes().
	[PrefixMode.Custom]: undefined,
}

export const PREFIX_KINDS = ['label', 'project', 'priority', 'assignee'] as const

// Left out on purpose: `-` starts a bullet in multi-line input, `.` `,` and digits
// occur inside dates and numbers, quotes delimit names with spaces.
export const CUSTOM_PREFIX_CHARACTERS = ['*', '+', '!', '@', '#', '$', '%', '&', '~', '^', '=', ':', '/', '>'] as const

export type PrefixesError = 'invalid' | 'duplicate'

export function getPrefixesError(prefixes: Partial<Prefixes> | null | undefined): PrefixesError | null {
	const values = PREFIX_KINDS.map(kind => prefixes?.[kind])
	if (values.some(value => !(CUSTOM_PREFIX_CHARACTERS as readonly (string | undefined)[]).includes(value))) {
		return 'invalid'
	}
	return new Set(values).size === values.length ? null : 'duplicate'
}

/**
 * The prefix characters for a mode, or null when quick add magic is off. An invalid custom
 * mapping falls back to the Vikunja characters rather than switching quick add magic off.
 */
export function resolvePrefixes(
	mode: PrefixMode | undefined,
	custom?: Partial<Prefixes> | null,
): Prefixes | null {
	if (mode === PrefixMode.Custom) {
		return getPrefixesError(custom) === null ? {...custom as Prefixes} : VIKUNJA_PREFIXES
	}
	return PREFIXES[mode ?? PrefixMode.Default] ?? null
}

/** Null means quick add magic is off; parseTaskText() reads a missing value as the default mode. */
export type PrefixesInput = PrefixMode | Prefixes | QuickAddSyntax | null | undefined

/** Undefined when quick add magic is off. Prefixes alone go with the defaults of everything else. */
export function toSyntax(input: PrefixesInput): QuickAddSyntax | undefined {
	const prefixes = typeof input === 'string' ? PREFIXES[input] : input ?? undefined
	return prefixes && {
		languages: DEFAULT_LANGUAGES,
		dateOrder: DEFAULT_DATE_ORDER,
		...prefixes,
	}
}
