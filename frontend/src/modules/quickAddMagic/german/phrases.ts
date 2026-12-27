import type {LanguagePhrases} from '../phrases'

const WEEKDAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag']

export const GERMAN_PHRASES: LanguagePhrases = {
	dates: [
		'heute',
		'heute Abend',
		'morgen',
		'morgen früh',
		'übermorgen',
		'am Wochenende',
		'dieses Wochenende',
		'später diese Woche',
		'nächste Woche',
		'später nächste Woche',
		'nächsten Monat',
		'Ende des Monats',
		...WEEKDAYS,
		...WEEKDAYS.map(day => `nächsten ${day}`),
	],
	repeats: [
		'jeden Tag',
		'jede Woche',
		'alle 2 Wochen',
		'jeden Monat',
		'jedes Jahr',
		'jeden Werktag',
		'täglich',
		'wöchentlich',
		'monatlich',
		'jährlich',
	],
	counted: [
		{
			kind: 'date',
			words: ['in'],
			units: [
				{one: ' Stunde', many: ' Stunden'},
				{one: ' Tag', many: ' Tagen'},
				{one: ' Woche', many: ' Wochen'},
				{one: ' Monat', many: ' Monaten'},
				{one: ' Jahr', many: ' Jahren'},
			],
		},
		{
			kind: 'repeat',
			words: ['alle'],
			units: [' Stunden', ' Tage', ' Wochen', ' Monate', ' Jahre'].map(many => ({many})),
		},
		{
			kind: 'duration',
			words: ['für'],
			units: [
				{one: ' Stunde', many: ' Stunden'},
				{one: ' Minute', many: ' Minuten'},
			],
		},
	],
	commonWords: ['am', 'die', 'dies', 'diese', 'dieses', 'mit', 'übe', 'über', 'all', 'alle', 'und'],
	priorities: ['niedrig', 'mittel', 'hoch', 'dringend', 'jetzt erledigen'],
	examples: {
		dates: ['morgen', 'nächsten Montag um 9', '17. Februar', 'in 3 Tagen'],
		repeats: ['jede Woche', 'alle 2 Monate', 'jeden Werktag', 'jeden Mo, Mi und Fr'],
		durations: ['für 2 Stunden', 'für 45 min', 'für 1h30'],
		task: 'Wände streichen',
		places: ['Supermarkt', 'Alte Post'],
	},
}
