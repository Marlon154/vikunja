import {describe, expect, it} from 'vitest'

import {getQuickAddLanguageName, resolveQuickAddLanguages} from './languages'

describe('getQuickAddLanguageName', () => {
	it.each([
		['en', 'German', 'English'],
		['de-DE', 'Deutsch', 'Englisch'],
		['de-swiss', 'Deutsch', 'Englisch'],
		['fr-FR', 'Allemand', 'Anglais'],
	])('is in the interface language "%s"', (locale, german, english) => {
		expect(getQuickAddLanguageName('de', locale)).toBe(german)
		expect(getQuickAddLanguageName('en', locale)).toBe(english)
	})
})

describe('resolveQuickAddLanguages', () => {
	it('is English and the interface language until languages are chosen', () => {
		expect(resolveQuickAddLanguages(undefined, 'en')).toEqual(['en'])
		expect(resolveQuickAddLanguages(null, 'de-DE')).toEqual(['de', 'en'])
		expect(resolveQuickAddLanguages(undefined, 'de-swiss')).toEqual(['de', 'en'])
		// Quick add magic knows no French.
		expect(resolveQuickAddLanguages(undefined, 'fr-FR')).toEqual(['en'])
	})

	it('puts the interface language first', () => {
		expect(resolveQuickAddLanguages(['de', 'en'], 'en')).toEqual(['en', 'de'])
		expect(resolveQuickAddLanguages(['en', 'de'], 'de-DE')).toEqual(['de', 'en'])
	})

	it('keeps to the choice', () => {
		expect(resolveQuickAddLanguages(['de'], 'en')).toEqual(['de'])
		expect(resolveQuickAddLanguages(['en'], 'de-DE')).toEqual(['en'])
		expect(resolveQuickAddLanguages([], 'de-DE')).toEqual([])
	})

	it('ignores what it does not know', () => {
		expect(resolveQuickAddLanguages(['xx', 'de'], 'en')).toEqual(['de'])
		expect(resolveQuickAddLanguages('de' as never, 'en')).toEqual(['en'])
	})
})
