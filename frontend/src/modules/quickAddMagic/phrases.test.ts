import {createPinia, setActivePinia} from 'pinia'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {DATE_ORDERS} from './dateOrder'
import {QUICK_ADD_LANGUAGES, type QuickAddLanguage} from './languages'
import {completePhrases, PHRASES} from './phrases'
import {PREFIXES, PrefixMode} from './prefixes'
import {parseTaskText} from './quickAddMagic'

beforeEach(() => {
	vi.useFakeTimers()
	// A Wednesday
	vi.setSystemTime(new Date(2027, 1, 10, 10, 30))
	setActivePinia(createPinia())
})

afterEach(() => {
	vi.useRealTimers()
})

describe.each(QUICK_ADD_LANGUAGES)('the phrases of "%s"', language => {
	const {dates, repeats, counted, examples, priorities} = PHRASES[language]
	const ofKind = (kind: string) => counted
		.filter(phrases => phrases.kind === kind)
		.flatMap(({words, units}) => words.flatMap(word => units.flatMap(({one, many}) => [
			...(one === undefined ? [] : [`${word} 1${one}`]),
			`${word} 2${many}`,
			`${word} 30${many}`,
		])))

	function parse(phrase: string) {
		return parseTaskText(`Title ${phrase}`, {
			...PREFIXES[PrefixMode.Default],
			languages: [language],
			dateOrder: DATE_ORDERS[0],
		})
	}

	it.each([...dates, ...ofKind('date'), ...examples.dates])('name the date %j', phrase => {
		expect(parse(phrase)).toMatchObject({
			text: 'Title',
			date: expect.any(Date),
			repeats: null,
			duration: null,
		})
	})

	it.each([...repeats, ...ofKind('repeat'), ...examples.repeats])('name the repeat %j', phrase => {
		expect(parse(phrase)).toMatchObject({
			text: 'Title',
			date: null,
			repeats: expect.any(Object),
			duration: null,
		})
	})

	it.each([...ofKind('duration'), ...examples.durations])('name the duration %j', phrase => {
		expect(parse(phrase)).toMatchObject({
			text: 'Title',
			date: null,
			repeats: null,
			duration: expect.any(Number),
		})
	})

	it('name every priority', () => {
		expect(priorities).toHaveLength(5)
	})
})

describe('completePhrases', () => {
	const complete = (before: string, languages: QuickAddLanguage[] = ['de', 'en']) =>
		completePhrases(before, languages)?.phrases.map(({phrase}) => phrase)

	it('completes German', () => {
		expect(complete('Paket heu')).toEqual(['heute', 'heute Abend'])
		expect(complete('Paket nächste W')).toEqual(['nächste Woche'])
		expect(complete('Bericht alle 3')).toEqual([
			'alle 3 Stunden',
			'alle 3 Tage',
			'alle 3 Wochen',
			'alle 3 Monate',
			'alle 3 Jahre',
		])
		expect(complete('Lernen für 45')).toEqual(['für 45 Minuten', 'für 45 Stunden'])
		expect(complete('Lernen für 1')).toEqual(['für 1 Stunde', 'für 1 Minute'])
	})

	it('keeps the spelling of the phrase, however it is typed', () => {
		expect(complete('Paket naechste w')).toEqual(['nächste Woche'])
		expect(complete('Paket ueberm')).toEqual(['übermorgen'])
		expect(complete('Lernen fuer 2 s')).toEqual(['für 2 Stunden'])
		expect(complete('Paket MONTA')).toEqual(['Montag'])
	})

	it('offers what several languages have to say', () => {
		expect(complete('Report mon')).toEqual(['Montag', 'monatlich', 'monday', 'monthly'])
		expect(complete('Report mon', ['en', 'de'])).toEqual(['monday', 'monthly', 'Montag', 'monatlich'])
		expect(complete('Report mon', ['en'])).toEqual(['monday', 'monthly'])
	})

	it('waits for the unit before it mixes languages', () => {
		expect(complete('Anruf in 3')).toEqual(['in 3 Stunden', 'in 3 Tagen', 'in 3 Wochen', 'in 3 Monaten', 'in 3 Jahren'])
		expect(complete('Anruf in 3 w')).toEqual(['in 3 Wochen', 'in 3 weeks'])
		expect(complete('Anruf in 3 d')).toEqual(['in 3 days'])
	})

	it.each([
		'Bericht für die',
		'Treffen mit',
		'Termin am',
		'Paket heute',
		'Paket naechste Woche',
		'Bericht alle 2 Wochen',
	])('has nothing to add to %j', before => {
		expect(complete(before)).toBeUndefined()
	})

	it('completes the words for relations', () => {
		expect(complete('Paint rel')).toEqual(['related:'])
		expect(complete('Paint after')).toEqual(['after:'])
		expect(complete('Streichen blockiert')).toEqual(['blockiert-von:'])
		expect(complete('Paint after:')).toBeUndefined()
	})

	it('does not take a German "und" for the start of "under:"', () => {
		expect(complete('Brot und')).toBeUndefined()
		expect(complete('Brot unde')).toEqual(['under:'])
	})

	it('knows no phrase without a language', () => {
		expect(complete('Paket morg', [])).toBeUndefined()
		expect(complete('Paket in 3', [])).toBeUndefined()
	})
})
