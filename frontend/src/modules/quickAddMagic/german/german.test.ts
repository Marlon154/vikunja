import dayjs from 'dayjs'
import {createPinia, setActivePinia} from 'pinia'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {queryClient} from '@/client/queryClient'
import {accountKeys} from '@/client/queries/account'
import {useAuthStore} from '@/stores/auth'
import {parseTaskText, PREFIXES, PrefixMode, type QuickAddSyntax} from '..'

// A Wednesday
const NOW = new Date(2027, 1, 10, 10, 30)

function parse(input: string, syntax: Partial<QuickAddSyntax> = {}) {
	return parseTaskText(input, {
		...PREFIXES[PrefixMode.Default],
		languages: ['de', 'en'],
		dateOrder: 'dayFirst',
		...syntax,
	}, NOW)
}

function parseDue(input: string, syntax?: Partial<QuickAddSyntax>) {
	const {text, date} = parse(input, syntax)
	return [text, date && dayjs(date).format('YYYY-MM-DD HH:mm')]
}

const HOUR = 60 * 60
const DAYS = Object.fromEntries(['so', 'mo', 'di', 'mi', 'do', 'fr', 'sa'].map((day, index) => [day, 1 << index]))

describe('German quick add', () => {
	beforeEach(() => {
		vi.useFakeTimers()
		vi.setSystemTime(NOW)
		queryClient.clear()
		setActivePinia(createPinia())
	})

	afterEach(() => {
		vi.useRealTimers()
	})

	describe('days', () => {
		it.each([
			['heute einkaufen', 'einkaufen', '2027-02-10 12:00'],
			['Müll heute rausbringen', 'Müll rausbringen', '2027-02-10 12:00'],
			['Müll heute Abend rausbringen', 'Müll rausbringen', '2027-02-10 21:00'],
			['heute früh joggen', 'joggen', '2027-02-10 09:00'],
			['Paket morgen abholen', 'Paket abholen', '2027-02-11 12:00'],
			['Morgen: Paket abholen', 'Paket abholen', '2027-02-11 12:00'],
			['morgen früh joggen', 'joggen', '2027-02-11 09:00'],
			['Bericht bis morgen', 'Bericht', '2027-02-11 12:00'],
			['Paket übermorgen abholen', 'Paket abholen', '2027-02-12 12:00'],
			['Paket uebermorgen abholen', 'Paket abholen', '2027-02-12 12:00'],
			['Rasen am Wochenende mähen', 'Rasen mähen', '2027-02-13 12:00'],
			['dieses Wochenende grillen', 'grillen', '2027-02-13 12:00'],
			['Buch bis zum Wochenende lesen', 'Buch lesen', '2027-02-13 12:00'],
			['Anruf später diese Woche', 'Anruf', '2027-02-12 12:00'],
			['Anruf nächste Woche', 'Anruf', '2027-02-17 12:00'],
			['Anruf naechste woche', 'Anruf', '2027-02-17 12:00'],
			['Anruf übernächste Woche', 'Anruf', '2027-02-24 12:00'],
			['Anruf später nächste Woche', 'Anruf', '2027-02-19 12:00'],
			['Reise nächsten Monat buchen', 'Reise buchen', '2027-03-01 12:00'],
			['Reise im nächsten Monat buchen', 'Reise buchen', '2027-03-01 12:00'],
			['Abrechnung bis Ende des Monats', 'Abrechnung', '2027-02-28 09:00'],
			['Abrechnung zum Monatsende', 'Abrechnung', '2027-02-28 09:00'],
			['Paket in 3 Tagen abholen', 'Paket abholen', '2027-02-13 10:30'],
			['Pizza in 20 Minuten rausholen', 'Pizza rausholen', '2027-02-10 10:50'],
			['Nachfassen in einer Woche', 'Nachfassen', '2027-02-17 10:30'],
			['Nachfassen in zwei Monaten', 'Nachfassen', '2027-04-10 10:30'],
		])('reads %j', (input, text, date) => {
			expect(parseDue(input)).toEqual([text, date])
		})
	})

	describe('weekdays', () => {
		it.each([
			['Zahnarzt Montag', 'Zahnarzt', '2027-02-15 10:30'],
			['Zahnarzt am Montag anrufen', 'Zahnarzt anrufen', '2027-02-15 10:30'],
			['montag zahnarzt', 'zahnarzt', '2027-02-15 10:30'],
			['Bericht bis Freitag', 'Bericht', '2027-02-12 10:30'],
			['Bericht bis spätestens Freitag', 'Bericht', '2027-02-12 10:30'],
			['Sport am Mittwoch', 'Sport', '2027-02-10 10:30'],
			['Sport nächsten Mittwoch', 'Sport', '2027-02-17 10:30'],
			['Sport am kommenden Freitag', 'Sport', '2027-02-12 10:30'],
			['Kino Freitagabend', 'Kino', '2027-02-12 21:00'],
			['Kino am Freitag Abend', 'Kino', '2027-02-12 21:00'],
			['Montag Morgen Bericht lesen', 'Bericht lesen', '2027-02-15 09:00'],
			['Bericht bis Fr abgeben', 'Bericht abgeben', '2027-02-12 10:30'],
			['Mo 14 Uhr Sprechstunde', 'Sprechstunde', '2027-02-15 14:00'],
			['Sprechstunde Montag in 2 Wochen', 'Sprechstunde', '2027-03-01 10:30'],
			['Sprechstunde nächste Woche Montag', 'Sprechstunde', '2027-02-15 12:00'],
			['Sprechstunde Freitag nächster Woche', 'Sprechstunde', '2027-02-19 12:00'],
		])('reads %j', (input, text, date) => {
			expect(parseDue(input)).toEqual([text, date])
		})
	})

	describe('dates', () => {
		it.each([
			['Steuer 17. Februar', 'Steuer', '2027-02-17 00:00'],
			['Steuer am 17. Feb. abgeben', 'Steuer abgeben', '2027-02-17 00:00'],
			['Steuer bis zum 3. März', 'Steuer', '2027-03-03 00:00'],
			['Steuer bis zum 3. Maerz', 'Steuer', '2027-03-03 00:00'],
			['Steuer 5. Januar', 'Steuer', '2028-01-05 00:00'],
			['Steuer 5. Januar 2029', 'Steuer', '2029-01-05 00:00'],
			['Termin Montag, den 15. Februar', 'Termin', '2027-02-15 00:00'],
			['Paket 7.12.', 'Paket', '2027-12-07 00:00'],
			['Paket 07.12.', 'Paket', '2027-12-07 00:00'],
			['Paket 7.12', 'Paket', '2027-12-07 00:00'],
			['7.12. Paket abholen', 'Paket abholen', '2027-12-07 00:00'],
			['7.12.: Paket abholen', 'Paket abholen', '2027-12-07 00:00'],
			['Paket 7.12. abholen', 'Paket abholen', '2027-12-07 00:00'],
			['Paket am 7.12. abholen', 'Paket abholen', '2027-12-07 00:00'],
			['Paket am 7.12 abholen', 'Paket abholen', '2027-12-07 00:00'],
			['Paket bis zum 7.12. abholen', 'Paket abholen', '2027-12-07 00:00'],
			['Paket 7. 12.', 'Paket', '2027-12-07 00:00'],
			['Paket 7. 12. 2028', 'Paket', '2028-12-07 00:00'],
			['Paket 7.12.2028', 'Paket', '2028-12-07 00:00'],
			['Paket 7.12.28 abholen', 'Paket abholen', '2028-12-07 00:00'],
			['Paket Di, 7.12., 14 Uhr', 'Paket', '2027-12-07 14:00'],
			['Paket 14 Uhr, 7.12.', 'Paket', '2027-12-07 14:00'],
			['Paket, 7.12., Post', 'Paket, Post', '2027-12-07 00:00'],
			['Paket - 7.12.', 'Paket', '2027-12-07 00:00'],
			['Treffen 7.12. 14-16 Uhr', 'Treffen 14-16 Uhr', '2027-12-07 00:00'],
			['Treffen 7.12. ab 14 Uhr', 'Treffen ab 14 Uhr', '2027-12-07 00:00'],
			['Paket 10.2.', 'Paket', '2027-02-10 00:00'],
			['Paket 9.2.', 'Paket', '2028-02-09 00:00'],
			['Party 29.2.', 'Party', '2028-02-29 00:00'],
			['Paket 2027-12-07', 'Paket', '2027-12-07 00:00'],
			['Paket bis 2027-12-07 abholen', 'Paket abholen', '2027-12-07 00:00'],
			['Rechnung am 17.', 'Rechnung', '2027-02-17 10:30'],
			['Miete am 1. überweisen', 'Miete überweisen', '2027-03-01 10:30'],
			['Miete zum 31. kündigen', 'Miete kündigen', '2027-03-31 10:30'],
			['Am 15. Miete überweisen', 'Miete überweisen', '2027-02-15 10:30'],
			['Am 3. 4 Gäste einladen', '4 Gäste einladen', '2027-03-03 10:30'],
		])('reads %j', (input, text, date) => {
			expect(parseDue(input)).toEqual([text, date])
		})
	})

	describe('times', () => {
		it.each([
			['Anruf um 14 Uhr', 'Anruf', '2027-02-10 14:00'],
			['14 Uhr Anruf', 'Anruf', '2027-02-10 14:00'],
			['Anruf um 14:30 mit Max', 'Anruf mit Max', '2027-02-10 14:30'],
			['Anruf um 14.30 Uhr', 'Anruf', '2027-02-10 14:30'],
			['Anruf um 14.10', 'Anruf', '2027-02-10 14:10'],
			['um 9 anrufen', 'anrufen', '2027-02-10 09:00'],
			['Um 9 Meeting mit Anna', 'Meeting mit Anna', '2027-02-10 09:00'],
			['Anruf um 8 Uhr abends', 'Anruf', '2027-02-10 20:00'],
			['Bericht bis ca. 17 Uhr', 'Bericht', '2027-02-10 17:00'],
			['Anruf morgen um 9', 'Anruf', '2027-02-11 09:00'],
			['Anruf um 9 morgen', 'Anruf', '2027-02-11 09:00'],
			['Anruf morgen, 14:30', 'Anruf', '2027-02-11 14:30'],
			['Anruf morgen 14.10', 'Anruf', '2027-02-11 14:10'],
			['Bericht Montag bis 14.30 Uhr', 'Bericht', '2027-02-15 14:30'],
			['Um 14 Uhr am Montag anrufen', 'anrufen', '2027-02-15 14:00'],
			['Montag mit Anna um 14 Uhr telefonieren', 'mit Anna telefonieren', '2027-02-15 14:00'],
			['Müll heute Abend um 8', 'Müll', '2027-02-10 20:00'],
			['Backup heute Nacht um 2', 'Backup', '2027-02-11 02:00'],
			['Paket 7.12. um 14 Uhr abholen', 'Paket abholen', '2027-12-07 14:00'],
			['Paket 7.12. @ 14:00', 'Paket', '2027-12-07 14:00'],
			['Feuerwerk heute 24 Uhr', 'Feuerwerk', '2027-02-11 00:00'],
		])('reads %j', (input, text, date) => {
			expect(parseDue(input)).toEqual([text, date])
		})
	})

	describe('words that are no due date', () => {
		it.each([
			'Protokoll vom Montag lesen',
			'Protokoll vom 7.12. lesen',
			'Protokoll vom 17.',
			'Urlaub ab morgen',
			'Montag bis Mittwoch Urlaub',
			'Urlaub Mo-Mi',
			'Urlaub 17. bis 19. Februar',
			'Urlaub 7.12. - 9.12.',
			'Urlaub 7.12.-9.12.',
			'Urlaub 17.-19.12.',
			'Urlaub 17. - 19.12.',
			'Urlaub 17. bis 19.12.2027',
			'Urlaub 7/12 - 9/12',
			'Kino Montag oder Dienstag',
			'Montag, Dienstag und Mittwoch Schulung',
			'Konferenz am Mo, Di und Mi',
			'Den Dienstag freihalten',
			'Urlaub im August 2027 planen',
			'Am Mo und Do Sport',
			'Themen nächster Woche',
			'Die nächste Woche planen',
			'Budget für den nächsten Monat planen',
			'Die heute-show schauen',
			'Guten Morgen Kaffee',
			'Tee am Morgen',
			'So geht es nicht',
			'Do it yourself',
			'so früh wie möglich',
			'Kapitel 3.2 lesen',
			'Version 3.2.1',
			'Oma 17.02.1948',
			'Der 9/11 Bericht',
			'Kerze am 1. Advent',
			'Am 1. Advent Kerze anzünden',
			'Torte zum 30. Geburtstag',
			'torte zum 30. geburtstag',
			'Treffen 7.12. Tom',
			'Am 1. Montag im Monat',
			'2.5 kg Mehl',
			'Termin 31.2.',
			'Laden ab 14 Uhr geöffnet',
			'Meeting 14 bis 16 Uhr',
			'Meeting 14-16 Uhr',
			'Tabletten 8 Uhr und 20 Uhr',
			'Um 9 Uhr oder 10 Uhr anrufen',
			'Treffen um halb 9 Uhr',
			'Preis um 9 Euro senken',
			'Termin um 2 Stunden verschieben',
			'Im Ranking um 9 Plätze steigen',
		])('leaves %j alone', input => {
			expect(parseDue(input)).toEqual([input, null])
		})
	})

	it('uses the default due time', () => {
		const authStore = useAuthStore()
		queryClient.setQueryData(accountKeys.user(0), {settings: {
			...authStore.settings,
			frontend_settings: {
				...authStore.settings.frontend_settings,
				default_due_time: '14:45',
			},
		}})

		for (const day of ['morgen', 'Montag', 'nächsten Monat', '7.12.', '17. Februar', 'am 17.', '7/12']) {
			expect(parseDue(`Paket ${day}`)[1], day).toMatch(/ 14:45$/)
		}
		expect(parseDue('Paket 7.12. um 9')[1]).toBe('2027-12-07 09:00')
		expect(parseDue('Paket heute Abend')[1]).toBe('2027-02-10 21:00')
	})

	describe('date order', () => {
		it.each([
			['Paket 7/12', '2027-12-07 00:00', '2027-07-12 00:00'],
			['Paket 7/12/2028', '2028-12-07 00:00', '2028-07-12 00:00'],
			['Paket 7/12/28', '2028-12-07 00:00', '2028-07-12 00:00'],
			['Paket bis 7/12', '2027-12-07 00:00', '2027-07-12 00:00'],
			['7/12 Paket', '2027-12-07 00:00', '2027-07-12 00:00'],
			['Paket 7/12 um 14 Uhr', '2027-12-07 14:00', '2027-07-12 14:00'],
			// Only one of them can be the month.
			['Paket 24/12', '2027-12-24 00:00', '2027-12-24 00:00'],
			['Paket 12/24', '2027-12-24 00:00', '2027-12-24 00:00'],
			// With dots the day always comes first.
			['Paket 7.12.', '2027-12-07 00:00', '2027-12-07 00:00'],
			['Paket 7.12.2028', '2028-12-07 00:00', '2028-12-07 00:00'],
		])('reads %j', (input, dayFirst, monthFirst) => {
			expect(parseDue(input, {dateOrder: 'dayFirst'})).toEqual(['Paket', dayFirst])
			expect(parseDue(input, {dateOrder: 'monthFirst'})).toEqual(['Paket', monthFirst])
		})
	})

	describe('repeats', () => {
		it.each([
			['jeden Tag joggen', 'joggen', 'day', 1, 0],
			['Joggen täglich', 'Joggen', 'day', 1, 0],
			['Joggen taeglich', 'Joggen', 'day', 1, 0],
			['Blumen alle 3 Tage gießen', 'Blumen gießen', 'day', 3, 0],
			['Blumen alle zwei Wochen gießen', 'Blumen gießen', 'week', 2, 0],
			['Blumen jede Woche gießen', 'Blumen gießen', 'week', 1, 0],
			['Blumen jede zweite Woche gießen', 'Blumen gießen', 'week', 2, 0],
			['Blumen jeden 2. Tag gießen', 'Blumen gießen', 'day', 2, 0],
			['Backup stündlich', 'Backup', 'hour', 1, 0],
			['Backup alle 12 Stunden', 'Backup', 'hour', 12, 0],
			['Miete monatlich', 'Miete', 'month', 1, 0],
			['Miete jeden Monat', 'Miete', 'month', 1, 0],
			['Steuer jedes Quartal', 'Steuer', 'month', 3, 0],
			['Steuer vierteljährlich', 'Steuer', 'month', 3, 0],
			['Zahnarzt halbjährlich', 'Zahnarzt', 'month', 6, 0],
			['Zahnarzt jedes halbe Jahr', 'Zahnarzt', 'month', 6, 0],
			['Geburtstag jedes Jahr', 'Geburtstag', 'year', 1, 0],
			['Geburtstag jährlich', 'Geburtstag', 'year', 1, 0],
			['Sport jeden Montag', 'Sport', 'weekday', 1, DAYS.mo],
			['Sport jeden Mo, Mi und Fr', 'Sport', 'weekday', 1, DAYS.mo | DAYS.mi | DAYS.fr],
			['Sport jeden zweiten Montag', 'Sport', 'weekday', 2, DAYS.mo],
			['Sport alle 2 Wochen am Montag', 'Sport', 'weekday', 2, DAYS.mo],
			['Sport jede Woche am Mo und Do', 'Sport', 'weekday', 1, DAYS.mo | DAYS.do],
			['Sport wöchentlich am Dienstag', 'Sport', 'weekday', 1, DAYS.di],
			['Müll alle 14 Tage dienstags rausbringen', 'Müll rausbringen', 'weekday', 2, DAYS.di],
			['Müll 14-tägig', 'Müll', 'week', 2, 0],
			['Müll zweiwöchentlich am Dienstag', 'Müll', 'weekday', 2, DAYS.di],
			['Sport montags', 'Sport', 'weekday', 1, DAYS.mo],
			['Sport dienstags und donnerstags', 'Sport', 'weekday', 1, DAYS.di | DAYS.do],
			['Schule montags bis freitags', 'Schule', 'weekday', 1, 0b0111110],
			['Schule jeden Mo-Fr', 'Schule', 'weekday', 1, 0b0111110],
			['Schicht jeden Fr-Mo', 'Schicht', 'weekday', 1, DAYS.fr | DAYS.sa | DAYS.so | DAYS.mo],
			['Mails jeden Werktag', 'Mails', 'weekday', 1, 0],
			['Mails werktags', 'Mails', 'weekday', 1, 0],
			['Mails an Arbeitstagen', 'Mails', 'weekday', 1, 0],
			['Jeden Montag: Sport', 'Sport', 'weekday', 1, DAYS.mo],
			['Sport, jeden Montag', 'Sport', 'weekday', 1, DAYS.mo],
		])('reads %j', (input, text, unit, interval, weekdays) => {
			const parsed = parse(input)
			expect(parsed.repeats).toEqual({unit, interval, weekdays})
			expect(parsed.text).toBe(text)
			expect(parsed.date).toBeNull()
		})

		it('reads the date and time next to a repeat', () => {
			expect(parse('Miete am 1. jedes Monats überweisen')).toMatchObject({
				text: 'Miete überweisen',
				date: new Date(2027, 2, 1, 10, 30),
				repeats: {unit: 'month', interval: 1},
			})
			expect(parse('Sport jeden Montag um 18 Uhr')).toMatchObject({
				text: 'Sport',
				date: new Date(2027, 1, 10, 18),
				repeats: {unit: 'weekday', weekdays: DAYS.mo},
			})
			expect(parse('Miete monatlich ab 7.12.')).toMatchObject({
				text: 'Miete ab 7.12.',
				date: null,
				repeats: {unit: 'month', interval: 1},
			})
		})

		it.each([
			'Teamrunde jeden zweiten Montag im Monat',
			'Alle Tage zählen',
			'Alle Rechnungen prüfen',
			'jeden so behandeln',
		])('leaves %j alone', input => {
			expect(parse(input)).toMatchObject({text: input, repeats: null})
		})
	})

	describe('durations', () => {
		it.each([
			['Lernen für 2 Stunden', 'Lernen', 2 * HOUR],
			['Lernen für 2h', 'Lernen', 2 * HOUR],
			['Lernen fuer 2 Std.', 'Lernen', 2 * HOUR],
			['Lernen für eine Stunde', 'Lernen', HOUR],
			['für 45 Minuten aufräumen', 'aufräumen', 45 * 60],
			['45 Minuten lang aufräumen', 'aufräumen', 45 * 60],
			['Lernen für 1,5 Stunden', 'Lernen', 1.5 * HOUR],
			['Lernen für anderthalb Stunden', 'Lernen', 1.5 * HOUR],
			['Lernen für zweieinhalb Stunden', 'Lernen', 2.5 * HOUR],
			['Lernen für eine halbe Stunde', 'Lernen', HOUR / 2],
			['Lernen für eine Dreiviertelstunde', 'Lernen', 0.75 * HOUR],
			['Lernen für 1 Stunde und 15 Minuten', 'Lernen', 1.25 * HOUR],
			['Lernen für 1h30', 'Lernen', 1.5 * HOUR],
			['Lernen für 1h 30m', 'Lernen', 1.5 * HOUR],
			['Lernen, für 2 Stunden', 'Lernen', 2 * HOUR],
		])('reads %j', (input, text, duration) => {
			expect(parse(input)).toMatchObject({text, duration, date: null})
		})

		it.each([
			'Kuchen für 8 Personen',
			'Zaun für 5 m kaufen',
			'2 Stunden Zugfahrt buchen',
			'Wagen für 2.5 Tage mieten',
		])('leaves %j alone', input => {
			expect(parse(input)).toMatchObject({text: input, duration: null, date: null})
		})
	})

	it('reads relations', () => {
		expect(parse('Tests schreiben unter:"Neues Release" nach:Review blockiert-von:#12 verwandt:Doku')).toMatchObject({
			text: 'Tests schreiben',
			relations: [
				{kind: 'parenttask', name: 'Neues Release', raw: 'unter:"Neues Release"'},
				{kind: 'follows', name: 'Review'},
				{kind: 'blocked', name: '#12'},
				{kind: 'related', name: 'Doku'},
			],
		})
	})

	describe('several languages', () => {
		it('reads both in one title', () => {
			expect(parse('Review tomorrow um 14 Uhr für 2 Stunden every week after:Release unter:Projekt')).toMatchObject({
				text: 'Review',
				date: new Date(2027, 1, 11, 14),
				duration: 2 * HOUR,
				repeats: {unit: 'week', interval: 1},
				relations: [{kind: 'follows', name: 'Release'}, {kind: 'parenttask', name: 'Projekt'}],
			})
			expect(parse('Review at 3pm oder gegen 17 Uhr')).toMatchObject({
				text: 'Review oder gegen 17 Uhr',
				date: new Date(2027, 1, 10, 15),
			})
			expect(parse('Review morgen at 3pm for 30 min')).toMatchObject({
				text: 'Review',
				date: new Date(2027, 1, 11, 15),
				duration: HOUR / 2,
			})
		})

		it('prefers German, which borrows English words', () => {
			expect(parse('Daily vorbereiten jeden Montag')).toMatchObject({
				text: 'Daily vorbereiten',
				repeats: {unit: 'weekday', weekdays: DAYS.mo},
			})
		})

		it('leaves the words of other languages alone', () => {
			const title = 'Review morgen um 14 Uhr jeden Tag für 2 Stunden unter:Release'
			expect(parse(title, {languages: ['en']})).toMatchObject({
				text: title,
				date: null,
				repeats: null,
				duration: null,
				relations: [],
			})

			const english = 'Review tomorrow every day for 2h under:Release'
			expect(parse(english, {languages: ['de']})).toMatchObject({
				text: english,
				date: null,
				repeats: null,
				duration: null,
				relations: [],
			})
		})

		it('reads dates in numbers without any language', () => {
			expect(parseDue('Paket 7.12.', {languages: []})).toEqual(['Paket', '2027-12-07 00:00'])
			expect(parseDue('Paket 7/12', {languages: []})).toEqual(['Paket', '2027-12-07 00:00'])
			expect(parseDue('Paket 2027-12-07 @ 14:00', {languages: []})).toEqual(['Paket', '2027-12-07 14:00'])
			expect(parseDue('Paket tomorrow', {languages: []})).toEqual(['Paket tomorrow', null])
			expect(parseDue('Paket jan 21', {languages: []})).toEqual(['Paket jan 21', null])
			expect(parseDue('Paket morgen', {languages: []})).toEqual(['Paket morgen', null])
		})
	})
})
