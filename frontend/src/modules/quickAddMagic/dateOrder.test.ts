import dayjs from 'dayjs'
import {createPinia, setActivePinia} from 'pinia'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {SUPPORTED_LOCALES} from '@/i18n'
import {resolveDateOrder, type DateOrder} from './dateOrder'
import {PrefixMode, toSyntax} from './prefixes'
import {parseTaskText} from './quickAddMagic'

describe('resolveDateOrder', () => {
	it('follows the interface language until an order is chosen', () => {
		expect(resolveDateOrder(undefined, 'en')).toBe('monthFirst')
		expect(resolveDateOrder(undefined, 'de-DE')).toBe('dayFirst')
		expect(resolveDateOrder(null, 'fr-FR')).toBe('dayFirst')
		expect(resolveDateOrder('dayFirst', 'en')).toBe('dayFirst')
		expect(resolveDateOrder('monthFirst', 'de-DE')).toBe('monthFirst')
		expect(resolveDateOrder('yearFirst', 'de-DE')).toBe('dayFirst')
	})

	it('survives a malformed locale', () => {
		expect(resolveDateOrder(undefined, 'de_DE')).toBe('monthFirst')
		expect(resolveDateOrder('dayFirst', 'de_DE')).toBe('dayFirst')
	})

	it.each(Object.keys(SUPPORTED_LOCALES))('knows an order for %s', locale => {
		expect(resolveDateOrder(undefined, locale)).toMatch(/^(day|month)First$/)
	})
})

describe('dates in numbers', () => {
	const NOW = new Date(2027, 1, 10, 10, 30)

	function parse(title: string, dateOrder?: DateOrder) {
		const syntax = toSyntax(PrefixMode.Default)!
		const {text, date} = parseTaskText(title, {...syntax, dateOrder: dateOrder ?? syntax.dateOrder}, NOW)
		return [text, date && dayjs(date).format('YYYY-MM-DD HH:mm')]
	}

	beforeEach(() => {
		vi.useFakeTimers()
		vi.setSystemTime(NOW)
		setActivePinia(createPinia())
	})

	afterEach(() => {
		vi.useRealTimers()
	})

	it.each([
		['Parcel 7.12', 'Parcel', '2027-12-07 00:00'],
		['Parcel 7.12.', 'Parcel', '2027-12-07 00:00'],
		['Parcel 7. 12.', 'Parcel', '2027-12-07 00:00'],
		['Parcel 7. 12. 2028', 'Parcel', '2028-12-07 00:00'],
		['7.12. Parcel', 'Parcel', '2027-12-07 00:00'],
		['Parcel 7.12. at 14:00', 'Parcel', '2027-12-07 14:00'],
		['Parcel 7. 12. @ 2pm', 'Parcel', '2027-12-07 14:00'],
		['Parcel 7.1.', 'Parcel', '2028-01-07 00:00'],
	])('reads %j day first in either order', (title, text, date) => {
		expect(parse(title, 'dayFirst')).toEqual([text, date])
		expect(parse(title, 'monthFirst')).toEqual([text, date])
	})

	it('reads slashes in the chosen order, the month first by default', () => {
		expect(parse('Parcel 7/12')).toEqual(['Parcel', '2027-07-12 00:00'])
		expect(parse('Parcel 7/12', 'monthFirst')).toEqual(['Parcel', '2027-07-12 00:00'])
		expect(parse('Parcel 7/12', 'dayFirst')).toEqual(['Parcel', '2027-12-07 00:00'])
		expect(parse('Parcel 7/12/2028', 'dayFirst')).toEqual(['Parcel', '2028-12-07 00:00'])
	})

	it('swaps an order that makes no date', () => {
		expect(parse('Parcel 13/12', 'monthFirst')).toEqual(['Parcel', '2027-12-13 00:00'])
		expect(parse('Parcel 12/13', 'dayFirst')).toEqual(['Parcel', '2027-12-13 00:00'])
	})

	it.each([
		'Holiday 7.12. - 9.12.',
		'Holiday 17. - 19.12.',
		'Release august 2027',
		'Release 7.12.1',
	])('leaves %j alone', title => {
		expect(parse(title)).toEqual([title, null])
	})
})
