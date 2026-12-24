import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {createPinia, setActivePinia} from 'pinia'

import {
	findPlaces,
	findRelations,
	formatTokenValue,
	getActiveToken,
	getLabelsFromPrefix,
	getProjectFromPrefix,
	getQuickAddTokens,
	parseTaskText,
	PrefixMode,
	QUICK_ADD_LANGUAGES,
	resolvePrefixes,
	toSyntax,
	type QuickAddLanguage,
} from '.'
import {findKeywordItems, KEYWORD_WORDS} from './keywordParser'

const NOW = new Date(2026, 11, 7, 9, 0)

beforeEach(() => {
	vi.useFakeTimers()
	vi.setSystemTime(NOW)
	setActivePinia(createPinia())
})

afterEach(() => {
	vi.useRealTimers()
})

const names = (text: string) => findPlaces(text).map(({name}) => name)

describe('findPlaces', () => {
	it.each([
		['Buy milk place:Aldi', ['Aldi']],
		['place:Aldi buy milk', ['Aldi']],
		['Buy milk place:"Lidl (Nord)" today', ['Lidl (Nord)']],
		['Buy milk place:\'Trader "Joe"\'', ['Trader "Joe"']],
		['Buy milk place:"Trader Joe\'s"', ['Trader Joe\'s']],
		['Buy milk place:Aldi place:Lidl place:"Post office"', ['Aldi', 'Lidl', 'Post office']],
		['Buy milk PLACE:Aldi', ['Aldi']],
		['Buy milk place:Joe\'s', ['Joe\'s']],
		['Buy milk place:3', ['3']],
	])('finds the places in "%s"', (text, expected) => {
		expect(names(text)).toEqual(expected)
	})

	it.each([
		'Buy milk',
		'Workplace:Aldi',
		'marketplace:Aldi',
		'A nice place: Aldi',
		'Buy milk place:',
		'Buy milk place:""',
		'Buy milk place:"Aldi',
		'Buy milk place:"Aldi"x',
		'Buy milk place "Aldi"',
		'Meet at 17:00',
	])('finds none in "%s"', text => {
		expect(names(text)).toEqual([])
		expect(parseTaskText(text, PrefixMode.Default, NOW).places).toEqual([])
	})

	it('keeps what was typed', () => {
		expect(findPlaces('Buy Place:"Post office" milk')).toEqual([{
			name: 'Post office',
			raw: 'Place:"Post office"',
		}])
	})
})

describe('findRelations', () => {
	it('finds other tasks and leaves places alone', () => {
		expect(findRelations('Paint after:"Buy paint" under:HOME-1 place:Shed blocked:3 related:x')).toEqual([
			{
				kind: 'follows',
				name: 'Buy paint',
				raw: 'after:"Buy paint"',
			},
			{
				kind: 'parenttask',
				name: 'HOME-1',
				raw: 'under:HOME-1',
			},
			{
				kind: 'blocked',
				name: '3',
				raw: 'blocked:3',
			},
			{
				kind: 'related',
				name: 'x',
				raw: 'related:x',
			},
		])
	})

	it('does not look inside the name of a place, nor for places inside the name of a task', () => {
		expect(findRelations('Go place:"Bar after:work now"')).toEqual([])
		expect(names('Go after:"Visit place:Aldi today"')).toEqual([])
	})
})

describe('places in a task text', () => {
	it('takes them out of the title', () => {
		const parsed = parseTaskText('Buy milk place:Aldi place:"Post office" for Anna', PrefixMode.Default, NOW)
		expect(parsed.text).toBe('Buy milk for Anna')
		expect(parsed.places).toEqual([
			{
				name: 'Aldi',
				raw: 'place:Aldi',
			},
			{
				name: 'Post office',
				raw: 'place:"Post office"',
			},
		])
		expect(parsed.relations).toEqual([])
	})

	it('reads nothing else out of the name', () => {
		const text = 'Buy milk place:"Foo *bar +baz !5 @anna tomorrow every day for 2h"'
		expect(parseTaskText(text, PrefixMode.Default, NOW)).toEqual({
			text: 'Buy milk',
			date: null,
			labels: [],
			project: null,
			priority: null,
			assignees: [],
			repeats: null,
			duration: null,
			relations: [],
			places: [{
				name: 'Foo *bar +baz !5 @anna tomorrow every day for 2h',
				raw: 'place:"Foo *bar +baz !5 @anna tomorrow every day for 2h"',
			}],
		})
		expect(getLabelsFromPrefix(text, PrefixMode.Default)).toEqual([])
		expect(getProjectFromPrefix(text, PrefixMode.Default)).toBeNull()
	})

	it('still reads what stands next to it', () => {
		const parsed = parseTaskText('place:Aldi Buy milk *food +Home !3 tomorrow', PrefixMode.Default, NOW)
		expect(parsed).toMatchObject({
			text: 'Buy milk',
			labels: ['food'],
			project: 'Home',
			priority: 3,
		})
		expect(parsed.date?.getDate()).toBe(8)
		expect(getProjectFromPrefix('place:Aldi +Home', PrefixMode.Default)).toBe('Home')
		expect(getLabelsFromPrefix('place:Aldi *food', PrefixMode.Default)).toEqual(['food'])
	})

	it.each([
		PrefixMode.Todoist,
		resolvePrefixes(PrefixMode.Custom, {
			label: ':',
			project: '/',
			priority: '=',
			assignee: '>',
		}),
	])('works with the prefixes %j', prefixes => {
		const parsed = parseTaskText('Buy milk place:Aldi', prefixes, NOW)
		expect(parsed.places.map(({name}) => name)).toEqual(['Aldi'])
		expect(parsed.text).toBe('Buy milk')
	})

	it('leaves quoted titles and everything else alone when quick add magic is off', () => {
		expect(parseTaskText('"Buy milk place:Aldi"')).toMatchObject({
			text: 'Buy milk place:Aldi',
			places: [],
		})
		expect(parseTaskText('Buy milk place:Aldi', PrefixMode.Disabled)).toMatchObject({
			text: 'Buy milk place:Aldi',
			places: [],
		})
	})
})

describe('place tokens', () => {
	const tokensOf = (text: string) => getQuickAddTokens(text, PrefixMode.Default, NOW)
		.map(({kind, from, to}) => [kind, text.slice(from, to)])

	it('marks the place and nothing inside its name', () => {
		expect(tokensOf('Buy milk place:"Foo *bar tomorrow" after:Lunch place:Aldi today')).toEqual([
			['place', 'place:"Foo *bar tomorrow"'],
			['relation', 'after:Lunch'],
			['place', 'place:Aldi'],
			['date', 'today'],
		])
	})

	it('marks nothing in a title that is only a place', () => {
		expect(tokensOf('place:Aldi')).toEqual([])
	})
})

describe('the place at the caret', () => {
	const at = (text: string, caret = text.length) => getActiveToken(text, caret, PrefixMode.Default)

	it('completes the name', () => {
		expect(at('Milk place:')).toEqual({
			kind: 'place',
			query: '',
			from: 5,
			to: 11,
			prefix: 'place:',
			quote: '',
			phrases: [],
		})
		expect(at('Milk place:al')).toMatchObject({
			kind: 'place',
			query: 'al',
			from: 5,
			to: 13,
		})
		expect(at('place:al')).toMatchObject({
			kind: 'place',
			from: 0,
		})
	})

	it('completes a quoted name', () => {
		expect(at('Milk place:"Lidl (N')).toMatchObject({
			kind: 'place',
			query: 'Lidl (N',
			quote: '"',
			from: 5,
			to: 19,
		})
		expect(at('Milk place:\'Joe "B')).toMatchObject({
			query: 'Joe "B',
			quote: '\'',
		})
		// The rest of the name after the caret is replaced as well.
		expect(at('Milk place:"Lidl Nord" now', 16)).toMatchObject({
			query: 'Lidl',
			from: 5,
			to: 22,
		})
	})

	it('has no keyword of a relation, and relations still do', () => {
		expect(at('Milk place:al')).not.toHaveProperty('keyword')
		expect(at('Milk UNDER:al')).toMatchObject({
			kind: 'relation',
			keyword: 'under',
			prefix: 'UNDER:',
		})
	})

	it.each([
		'Milk workplace:al',
		'Milk place:Aldi ',
		'Milk place:"Aldi"',
		'Milk place',
	])('is not in "%s"', text => {
		expect(at(text)?.kind).not.toBe('place')
	})

	it.each(['Aldi', 'Post office', 'Trader Joe\'s Nord', 'The "Best" shop', 'Lidl (Nord)'])('reads back a picked "%s"', title => {
		const token = at('Milk place:x')!
		expect(names(`Milk ${formatTokenValue(token, title)} now`)).toEqual([title])
	})
})

describe('the keywords of every language', () => {
	it.each(QUICK_ADD_LANGUAGES.flatMap(language => Object.entries(KEYWORD_WORDS[language])
		.map(([keyword, word]) => [`${word}:x`, keyword, language] as const)))('reads "%s" as "%s" in "%s"', (raw, keyword, language) => {
		// Together with the other languages it must not mean something else.
		for (const languages of [[language], QUICK_ADD_LANGUAGES]) {
			expect(findKeywordItems(`Title ${raw}`, languages)).toEqual([{
				keyword,
				name: 'x',
				raw,
				from: 6,
				to: 6 + raw.length,
			}])
		}
	})
})

describe('places in German', () => {
	const syntax = (languages: QuickAddLanguage[] = ['de', 'en']) => ({
		...toSyntax(PrefixMode.Default)!,
		languages,
	})
	const parse = (text: string, languages?: QuickAddLanguage[]) => parseTaskText(text, syntax(languages), NOW)

	it.each([
		['Milch kaufen ort:Aldi', 'Milch kaufen', ['Aldi']],
		['ort:Aldi Milch kaufen', 'Milch kaufen', ['Aldi']],
		['Milch ORT:"Lidl (Nord)" kaufen', 'Milch kaufen', ['Lidl (Nord)']],
		['Milch ort:\'Joe "B"\' ort:Rewe kaufen', 'Milch kaufen', ['Joe "B"', 'Rewe']],
		['Milch ort:Aldi place:"Post office" kaufen', 'Milch kaufen', ['Aldi', 'Post office']],
	])('reads "%s"', (text, title, expected) => {
		const parsed = parse(text)
		expect(parsed.text).toBe(title)
		expect(parsed.places.map(({name}) => name)).toEqual(expected)
	})

	it('keeps the word that was typed', () => {
		expect(parse('Milch Ort:"Alte Post" place:Aldi').places.map(({raw}) => raw)).toEqual(['Ort:"Alte Post"', 'place:Aldi'])
	})

	it.each([
		'Der Ort: Aldi',
		'Sport:Aldi',
		'Milch kaufen ort:',
		'Milch kaufen ort:""',
		'Am Ort bleiben',
	])('finds none in "%s"', text => {
		expect(parse(text)).toMatchObject({
			text,
			places: [],
		})
	})

	it('reads it next to everything else', () => {
		expect(parse('Milch ort:Aldi morgen um 9 Uhr jeden Montag *essen +Haushalt !3 für 2 Stunden nach:"Zur Post ort:Post"')).toEqual({
			text: 'Milch',
			date: new Date(2026, 11, 8, 9),
			labels: ['essen'],
			project: 'Haushalt',
			priority: 3,
			assignees: [],
			repeats: expect.objectContaining({unit: 'weekday'}),
			duration: 2 * 60 * 60,
			relations: [{
				kind: 'follows',
				name: 'Zur Post ort:Post',
				raw: 'nach:"Zur Post ort:Post"',
			}],
			places: [{
				name: 'Aldi',
				raw: 'ort:Aldi',
			}],
		})
	})

	it('reads nothing else out of the name', () => {
		const text = 'Milch ort:"Bar *a +b !5 morgen jeden Tag nach:Feierabend"'
		expect(parse(text)).toMatchObject({
			text: 'Milch',
			date: null,
			labels: [],
			project: null,
			priority: null,
			repeats: null,
			relations: [],
			places: [{name: 'Bar *a +b !5 morgen jeden Tag nach:Feierabend'}],
		})
		expect(getLabelsFromPrefix(text, syntax())).toEqual([])
		expect(getProjectFromPrefix(text, syntax())).toBeNull()
	})

	it('only knows the words of the active languages', () => {
		expect(parse('Milch ort:Aldi', ['en'])).toMatchObject({
			text: 'Milch ort:Aldi',
			places: [],
		})
		expect(parse('Milch place:Aldi', ['de'])).toMatchObject({
			text: 'Milch place:Aldi',
			places: [],
		})
		expect(parse('Milch place:Aldi ort:Aldi after:x nach:x', [])).toMatchObject({
			text: 'Milch place:Aldi ort:Aldi after:x nach:x',
			relations: [],
			places: [],
		})
	})

	it('marks it in the text', () => {
		const tokensOf = (text: string, languages?: QuickAddLanguage[]) => getQuickAddTokens(text, syntax(languages), NOW)
			.map(({kind, from, to}) => [kind, text.slice(from, to)])
		expect(tokensOf('Milch ort:"Alte Post" morgen nach:Mittag place:Aldi')).toEqual([
			['place', 'ort:"Alte Post"'],
			['date', 'morgen'],
			['relation', 'nach:Mittag'],
			['place', 'place:Aldi'],
		])
		expect(tokensOf('Milch ort:Aldi', ['en'])).toEqual([])
	})

	it('completes the name and writes back the word that was typed', () => {
		const at = (text: string, languages?: QuickAddLanguage[], caret = text.length) =>
			getActiveToken(text, caret, syntax(languages))
		expect(at('Milch ort:')).toMatchObject({
			kind: 'place',
			query: '',
			prefix: 'ort:',
			from: 6,
			to: 10,
		})
		expect(at('Milch Ort:"Alte P jetzt', undefined, 17)).toMatchObject({
			kind: 'place',
			query: 'Alte P',
			prefix: 'Ort:',
			quote: '"',
			to: 17,
		})
		expect(formatTokenValue(at('Milch ort:al')!, 'Alte Post')).toBe('ort:"Alte Post"')
		expect(formatTokenValue(at('Milch place:al')!, 'Alte Post')).toBe('place:"Alte Post"')
		expect(at('Milch ort:al', ['en'])).toBeNull()
		expect(at('Milch place:al', ['de'])).toBeNull()
		// The word itself is no phrase to complete.
		expect(at('Milch ort')).toBeNull()
	})
})
