import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {createPinia, setActivePinia} from 'pinia'

import {queryClient} from '@/client/queryClient'
import {useAuthStore} from '@/stores/auth'

import {
	formatTokenValue,
	getActiveToken,
	getLooseRelationToken,
	getPrefixesError,
	getQuickAddTokens,
	parseTaskText,
	PHRASES,
	PrefixMode,
	resolvePrefixes,
	toSyntax,
} from '.'
import type {QuickAddToken} from '.'

const NOW = new Date(2026, 11, 7, 9, 0)

function spans(text: string, tokens: QuickAddToken[]) {
	return tokens.map(token => [token.kind, text.slice(token.from, token.to)])
}

function tokensOf(text: string, mode: Parameters<typeof getQuickAddTokens>[1] = PrefixMode.Default) {
	return spans(text, getQuickAddTokens(text, mode, NOW))
}

beforeEach(() => {
	vi.useFakeTimers()
	vi.setSystemTime(NOW)
	queryClient.clear()
	setActivePinia(createPinia())
	useAuthStore()
})

afterEach(() => {
	vi.useRealTimers()
})

describe('getQuickAddTokens', () => {
	it('finds every kind of token', () => {
		expect(tokensOf('Ship it *design +Work !4 @anna tomorrow at 10 every week')).toEqual([
			['label', '*design'],
			['project', '+Work'],
			['priority', '!4'],
			['assignee', '@anna'],
			['date', 'tomorrow at 10'],
			['repeat', 'every week'],
		])
	})

	it('marks another task and nothing inside its name', () => {
		expect(tokensOf('Paint after:"Buy *red paint tomorrow" !4 under:Renovate')).toEqual([
			['relation', 'after:"Buy *red paint tomorrow"'],
			['priority', '!4'],
			['relation', 'under:Renovate'],
		])
	})

	it('marks a duration', () => {
		expect(tokensOf('Write report tomorrow for 1h 30m every week')).toEqual([
			['date', 'tomorrow'],
			['duration', 'for 1h 30m'],
			['repeat', 'every week'],
		])
		expect(tokensOf('Buy flowers for mum')).toEqual([])
	})

	it('marks repeats on named weekdays', () => {
		expect(tokensOf('Stand-up every mon, wed and fri')).toEqual([
			['repeat', 'every mon, wed and fri'],
		])
	})

	it('marks the words of every active language', () => {
		const syntax = {...toSyntax(PrefixMode.Default)!, languages: ['de', 'en']} as const
		expect(tokensOf('Müll *haushalt am 7.12. um 9 Uhr rausbringen jeden zweiten Montag für 15 min nach:"Tonne putzen"', syntax)).toEqual([
			['label', '*haushalt'],
			['date', 'am 7.12. um 9 Uhr'],
			['repeat', 'jeden zweiten Montag'],
			['duration', 'für 15 min'],
			['relation', 'nach:"Tonne putzen"'],
		])
		expect(tokensOf('Review tomorrow um 14 Uhr !3 every week', syntax)).toEqual([
			['date', 'tomorrow um 14 Uhr'],
			['priority', '!3'],
			['repeat', 'every week'],
		])
	})

	it('keeps quoted names with spaces in one token', () => {
		expect(tokensOf('Send invoice +"Client Alpha" *\'quick win\'')).toEqual([
			['project', '+"Client Alpha"'],
			['label', '*\'quick win\''],
		])
	})

	it('only marks the project and priority that are applied', () => {
		expect(tokensOf('Task +one +two !9 !2 !3')).toEqual([
			['project', '+one'],
			['priority', '!2'],
		])
	})

	it('ignores prefixes inside words and bare prefixes', () => {
		expect(tokensOf('mail me@example.com about 5 * 3')).toEqual([])
	})

	it('follows the Todoist prefixes', () => {
		expect(tokensOf('Call +ben @calls #Work', PrefixMode.Todoist)).toEqual([
			['assignee', '+ben'],
			['label', '@calls'],
			['project', '#Work'],
		])
	})

	it('uses custom prefixes', () => {
		const custom = resolvePrefixes(PrefixMode.Custom, {label: '#', project: '/', priority: '!', assignee: '@'})
		expect(tokensOf('Fix /Website #bug', custom)).toEqual([
			['project', '/Website'],
			['label', '#bug'],
		])
	})

	it('finds a date at the end once the label after it is gone', () => {
		expect(tokensOf('Pay rent 01.01.2027 *home')).toEqual([
			['date', '01.01.2027'],
			['label', '*home'],
		])
	})

	it('reports offsets per line of multi-line input', () => {
		const text = 'Parent *one\n  - Child tomorrow\nOther !3'
		expect(tokensOf(text)).toEqual([
			['label', '*one'],
			['date', 'tomorrow'],
			['priority', '!3'],
		])
	})

	it('marks nothing in a quoted title or a title that is only magic', () => {
		expect(tokensOf('"Buy *this book tomorrow"')).toEqual([])
		expect(tokensOf('*label')).toEqual([])
	})

	it('marks nothing when quick add magic is disabled', () => {
		expect(tokensOf('Task *label tomorrow', PrefixMode.Disabled)).toEqual([])
	})
})

describe('getActiveToken', () => {
	it('completes the name of a related task', () => {
		const at = (text: string, caret = text.length) => getActiveToken(text, caret, PrefixMode.Default)
		expect(at('Paint after:')).toMatchObject({kind: 'relation', keyword: 'after', query: '', from: 6, to: 12})
		expect(at('Paint after:"Buy +pa')).toMatchObject({kind: 'relation', query: 'Buy +pa', quote: '"', from: 6})
		expect(at('Paint after:"Buy paint"')).toBeNull()
		expect(at('Paint hereafter:x')).toBeNull()
	})

	const at = (text: string, caret = text.length, mode: Parameters<typeof getActiveToken>[2] = PrefixMode.Default) =>
		getActiveToken(text, caret, mode)

	it('opens on a bare prefix', () => {
		expect(at('Write notes +')).toMatchObject({kind: 'project', query: '', from: 12, to: 13, prefix: '+'})
	})

	it('reads the query typed after the prefix', () => {
		expect(at('Fix login *ba')).toMatchObject({kind: 'label', query: 'ba', from: 10, to: 13})
	})

	it('replaces the whole word when the caret is inside it', () => {
		expect(at('Fix *bakend now', 7)).toMatchObject({kind: 'label', query: 'ba', from: 4, to: 11})
	})

	it('handles an opened quote and its closing quote', () => {
		expect(at('Send +"Client Al')).toMatchObject({kind: 'project', query: 'Client Al', quote: '"', from: 5})
		expect(at('Send +"Client Al" now', 16)).toMatchObject({query: 'Client Al', from: 5, to: 17})
	})

	it('only replaces the word at the caret when the quote is never closed', () => {
		expect(at('Send +"Cli to Anna tomorrow', 10)).toMatchObject({query: 'Cli', from: 5, to: 10})
		expect(at('Send +"Client Al to Anna', 13)).toMatchObject({query: 'Client', from: 5, to: 13})
		expect(at('Send +"Client Alp to Anna', 13)).toMatchObject({query: 'Client', from: 5, to: 13})
	})

	it('closes after a space or inside a word', () => {
		expect(at('Write notes + ')).toBeNull()
		expect(at('me@exa')).toBeNull()
		expect(at('* ')).toBeNull()
	})

	it('only looks at the caret line', () => {
		expect(at('First *a\nSecond')).toBeNull()
		expect(at('First\nSecond @an')).toMatchObject({kind: 'assignee', query: 'an', from: 13})
	})

	it('completes date and repeat phrases', () => {
		expect(at('Plan review tom')).toMatchObject({
			kind: 'date',
			query: 'tom',
			from: 12,
			to: 15,
			phrases: [{kind: 'date', phrase: 'tomorrow'}],
		})
		expect(at('Plan next w')?.phrases.map(p => p.phrase)).toEqual(['next week', 'next wednesday'])
		expect(at('Water plants every 2 w')?.phrases).toEqual([{kind: 'repeat', phrase: 'every 2 weeks'}])
		expect(at('Report every work')?.phrases).toEqual([{kind: 'repeat', phrase: 'every workday'}])
		expect(at('Call back in 3')?.phrases.map(p => p.phrase)).toEqual([
			'in 3 hours',
			'in 3 days',
			'in 3 weeks',
			'in 3 months',
			'in 3 years',
		])
	})

	it('completes a duration once its number is typed', () => {
		expect(at('Write report for')).toBeNull()
		expect(at('Write report for 2')?.phrases).toEqual([
			{kind: 'duration', phrase: 'for 2h'},
			{kind: 'duration', phrase: 'for 2 min'},
		])
		expect(at('Write report for 45')?.phrases.map(p => p.phrase)).toEqual(['for 45 min', 'for 45h'])
		expect(at('Write report for 45 m')?.phrases.map(p => p.phrase)).toEqual(['for 45 min'])
		expect(at('Write report for 2h')).toBeNull()
		expect(at('Write report for 45 min')).toBeNull()
		expect(at('Dinner for 2 friends')).toBeNull()
	})

	it('has nothing to complete once a phrase is typed out', () => {
		expect(at('Plan review today')).toBeNull()
		expect(at('Plan next week')).toBeNull()
		expect(at('Water plants every 2 weeks')).toBeNull()
		expect(at('Call back in 1 day')).toBeNull()
		// "next week" is typed, but "next wednesday" is not what was typed, so nothing else is offered.
		expect(at('Report every week')).toBeNull()
		expect(at('Report week')?.phrases).toEqual([{kind: 'repeat', phrase: 'weekly'}])
	})

	it('keeps each phrase its own kind', () => {
		expect(at('Report mon')?.phrases).toEqual([
			{kind: 'date', phrase: 'monday'},
			{kind: 'repeat', phrase: 'monthly'},
		])
	})

	it('needs three letters at a word start for phrases', () => {
		expect(at('Plan to')).toBeNull()
		expect(at('Plan atom')).toBeNull()
		expect(at('tom|orrow'.replace('|', ''), 3)).toBeNull()
	})

	it('does nothing when quick add magic is disabled', () => {
		expect(at('Task *la', undefined, PrefixMode.Disabled)).toBeNull()
	})
})

describe('getLooseRelationToken', () => {
	const at = (text: string, caret = text.length) => getLooseRelationToken(text, caret, PrefixMode.Default)

	it('goes on after a space', () => {
		expect(at('Paint after:Buy pa')).toMatchObject({kind: 'relation', keyword: 'after', query: 'Buy pa', from: 6, to: 18})
		expect(at('Paint after: buy')).toMatchObject({query: 'buy', prefix: 'after:', from: 6, to: 16})
		expect(at('Paint after: "Buy pa')).toMatchObject({query: 'Buy pa', quote: '"', from: 6, to: 20})
		expect(at('Paint after: ')).toMatchObject({query: '', from: 6, to: 13})
	})

	it('stays on its line and takes the last keyword', () => {
		expect(at('Paint after:Buy\nWash car')).toBeNull()
		expect(at('One\nPaint under:Home after:Buy pa')).toMatchObject({keyword: 'after', query: 'Buy pa', from: 21})
	})

	it.each(['Paint walls', 'Paint hereafter:Buy pa', 'Paint after:"Buy paint" now', 'Milk place:Post of'])('is not in "%s"', text => {
		expect(at(text)).toBeNull()
	})
})

describe('formatTokenValue', () => {
	it('quotes values with spaces', () => {
		expect(formatTokenValue({prefix: '+', quote: ''}, 'Client Alpha')).toBe('+"Client Alpha"')
		expect(formatTokenValue({prefix: '+', quote: ''}, 'Say "hi" now')).toBe('+\'Say "hi" now\'')
		expect(formatTokenValue({prefix: '*', quote: ''}, 'bug')).toBe('*bug')
		expect(formatTokenValue({prefix: '*', quote: '\''}, 'bug')).toBe('*\'bug\'')
		expect(formatTokenValue({prefix: '', quote: ''}, 'next week')).toBe('next week')
	})
})

describe('custom prefixes', () => {
	it('validates the mapping', () => {
		expect(getPrefixesError({label: '#', project: '/', priority: '!', assignee: '@'})).toBeNull()
		expect(getPrefixesError({label: '#', project: '#', priority: '!', assignee: '@'})).toBe('duplicate')
		expect(getPrefixesError({label: '-', project: '/', priority: '!', assignee: '@'})).toBe('invalid')
		expect(getPrefixesError({label: '#', project: '/', priority: '!'})).toBe('invalid')
		expect(getPrefixesError(undefined)).toBe('invalid')
	})

	it('falls back to the Vikunja prefixes when the mapping is invalid', () => {
		expect(resolvePrefixes(PrefixMode.Custom, {label: '#'})).toEqual(resolvePrefixes(PrefixMode.Default))
		expect(resolvePrefixes(PrefixMode.Disabled)).toBeNull()
	})

	it('keeps quick add magic off when the resolved prefixes say so', () => {
		const parsed = parseTaskText('Task *label +project !3', resolvePrefixes(PrefixMode.Disabled))
		expect(parsed.text).toBe('Task *label +project !3')
		expect(parsed.labels).toEqual([])
		expect(parsed.project).toBeNull()
	})
})

describe('the edges of a token', () => {
	it.each([
		['"Buy *this today', [['label', '*this'], ['date', 'today']]],
		['Buy *this "today"', [['label', '*this']]],
		['\'Buy *this book\'', []],
		['Buy *"" now', []],
		['Buy !15 now', []],
		['Buy !"3" now', [['priority', '!"3"']]],
		['Buy *a *b +c *d', [['label', '*a'], ['label', '*b'], ['project', '+c'], ['label', '*d']]],
		['Milk today place:Aldi', [['date', 'today'], ['place', 'place:Aldi']]],
		['Milk place:Aldi in 2 days', [['place', 'place:Aldi'], ['date', 'in 2 days']]],
		// The words are only next to each other once the place is gone.
		['Milk in place:Aldi 2 days', [['date', 'in'], ['place', 'place:Aldi'], ['date', '2 days']]],
		['  * [ ] Milk place:Aldi\r\n\tBread *b', [['place', 'place:Aldi'], ['label', '*b']]],
	])('marks %j', (text, expected) => {
		expect(tokensOf(text)).toEqual(expected)
	})
})

describe('the edges of a completion', () => {
	const at = (text: string, caret = text.length) => getActiveToken(text, caret, PrefixMode.Default)
	const phrasesOf = (text: string) => at(text)?.phrases.map(({kind, phrase}) => `${kind}: ${phrase}`)

	it.each([
		['in 12 d', ['date: in 12 days']],
		['in 1 w', ['date: in 1 week']],
		['each 3 mo', ['repeat: each 3 months']],
		['for 10', ['duration: for 10 min', 'duration: for 10h']],
		['for 9', ['duration: for 9h', 'duration: for 9 min']],
		['tod', ['date: today']],
		['wee', ['repeat: weekly']],
		['Report later', ['date: later this week', 'date: later next week']],
		['Report end', ['date: end of month']],
		['Report every', [
			'repeat: every day',
			'repeat: every week',
			'repeat: every 2 weeks',
			'repeat: every month',
			'repeat: every year',
			'repeat: every workday',
		]],
	])('completes "%s"', (text, expected) => {
		expect(phrasesOf(text)).toEqual(expected)
	})

	it.each(PHRASES.en.dates)('knows the date "%s"', phrase => {
		expect(phrase).not.toBe('')
		expect(phrasesOf(phrase.slice(0, -1))).toContain(`date: ${phrase}`)
	})

	it.each(PHRASES.en.repeats)('knows the repeat "%s"', phrase => {
		expect(phrase).not.toBe('')
		expect(phrasesOf(phrase.slice(0, -1))).toContain(`repeat: ${phrase}`)
	})

	it.each([
		['Milk place:Al and bread', 13, 'place', 5, 13],
		['Milk place:Aldi\nBread', 13, 'place', 5, 15],
		['Bread\nMilk place:Aldi now\nx', 19, 'place', 11, 21],
		['Milk *fo\nBread', 8, 'label', 5, 8],
		['Milk *"fo o" x', 9, 'label', 5, 12],
		['Milk tom\nBread', 8, 'date', 5, 8],
	])('replaces the whole item in %j', (text, caret, kind, from, to) => {
		expect(at(text, caret)).toMatchObject({
			kind,
			from,
			to,
		})
	})

	it('has nothing else in the token of a phrase', () => {
		expect(at('Milk tom')).toEqual({
			kind: 'date',
			query: 'tom',
			from: 5,
			to: 8,
			prefix: '',
			quote: '',
			phrases: [{
				kind: 'date',
				phrase: 'tomorrow',
			}],
		})
		expect(at('Milk *fo')).toEqual({
			kind: 'label',
			query: 'fo',
			from: 5,
			to: 8,
			prefix: '*',
			quote: '',
			phrases: [],
		})
	})
})
