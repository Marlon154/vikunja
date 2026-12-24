import {describe, expect, it} from 'vitest'
import {
	AUTOCOMPLETE_FIELDS,
	filterValueToPlaceId,
	hasFilterQuery,
	placeToFilterValue,
	transformFilterStringForApi,
	transformFilterStringFromApi,
} from '@/helpers/filters'

const nullTitleToIdResolver = (title: string) => null
const nullIdToTitleResolver = (id: number) => null
describe('Filter Transformation', () => {

	const fieldCases = {
		'done': 'done',
		'priority': 'priority',
		'percentDone': 'percent_done',
		'dueDate': 'due_date',
		'startDate': 'start_date',
		'endDate': 'end_date',
		'doneAt': 'done_at',
		'reminders': 'reminders',
		'assignees': 'assignees',
		'createdBy': 'created_by',
		'labels': 'labels',
		'places': 'places',
	}

	describe('For API', () => {
		for (const [c, snakeCase] of Object.entries(fieldCases)) {
			it('should transform all filter params for ' + c + ' to snake_case', () => {
				const transformed = transformFilterStringForApi(c + ' = ipsum', nullTitleToIdResolver, nullTitleToIdResolver)

				expect(transformed).toBe(snakeCase + ' = ipsum')
			})
		}

		it('should correctly resolve labels', () => {
			const transformed = transformFilterStringForApi(
				'labels = lorem',
				(title: string) => 1,
				nullTitleToIdResolver,
			)

			expect(transformed).toBe('labels = 1')
		})

		const multipleDummyResolver = (title: string) => {
			switch (title) {
				case 'lorem':
					return 1
				case 'ipsum':
					return 2
				default:
					return null
			}
		}

		it('should correctly resolve multiple labels', () => {
			const transformed = transformFilterStringForApi(
				'labels = lorem && dueDate = now && labels = ipsum',
				multipleDummyResolver,
				nullTitleToIdResolver,
			)

			expect(transformed).toBe('labels = 1 && due_date = now && labels = 2')
		})

		it('should correctly resolve multiple labels with an in clause', () => {
			const transformed = transformFilterStringForApi(
				'labels in lorem, ipsum && dueDate = now',
				multipleDummyResolver,
				nullTitleToIdResolver,
			)

			expect(transformed).toBe('labels in 1, 2 && due_date = now')
		})
		
		it('should correctly resolve multiple labels with a not in clause', () => {
			const transformed = transformFilterStringForApi(
				'labels not in lorem, ipsum && dueDate = now',
				multipleDummyResolver,
				nullTitleToIdResolver,
			)

			expect(transformed).toBe('labels not in 1, 2 && due_date = now')
		})

		it('should correctly resolve labels with multiple in clauses', () => {
			const transformed = transformFilterStringForApi(
				'labels in lorem || labels in ipsum',
				multipleDummyResolver,
				nullTitleToIdResolver,
			)

			expect(transformed).toBe('labels in 1 || labels in 2')
		})

		it('should correctly resolve projects', () => {
			const transformed = transformFilterStringForApi(
				'project = lorem',
				nullTitleToIdResolver,
				(title: string) => 1,
			)

			expect(transformed).toBe('project = 1')
		})

		it('should correctly resolve multiple projects', () => {
			const transformed = transformFilterStringForApi(
				'project = lorem && dueDate = now || project = ipsum',
				nullTitleToIdResolver,
				multipleDummyResolver,
			)

			expect(transformed).toBe('project = 1 && due_date = now || project = 2')
		})

		it('should correctly resolve multiple projects with in', () => {
			const transformed = transformFilterStringForApi(
				'project in lorem, ipsum',
				nullTitleToIdResolver,
				multipleDummyResolver,
			)

			expect(transformed).toBe('project in 1, 2')
		})

		it('should resolve projects at the correct position', () => {
			const transformed = transformFilterStringForApi(
				'project = pr',
				nullTitleToIdResolver,
				(title: string) => 1,
			)

			expect(transformed).toBe('project = 1')
		})

		it('should resolve project and labels independently', () => {
			const transformed = transformFilterStringForApi(
				'project = lorem && labels = ipsum',
				multipleDummyResolver,
				multipleDummyResolver,
			)

			expect(transformed).toBe('project = 1 && labels = 2')
		})

		it('should transform the same attribute multiple times', () => {
			const transformed = transformFilterStringForApi(
				'dueDate = now/d || dueDate > now/w+1w',
				nullTitleToIdResolver,
				nullTitleToIdResolver,
			)
			
			expect(transformed).toBe('due_date = now/d || due_date > now/w+1w')
		})
		
		it('should only transform one label occurrence at a time', () => {
			const transformed = transformFilterStringForApi(
				'labels in ipsum || labels in l',
				multipleDummyResolver,
				nullTitleToIdResolver,
			)

			expect(transformed).toBe('labels in 2 || labels in l')
		})
		
		it('should correctly transform the cases of fields', () => {
			const transformed = transformFilterStringForApi(
				'startdate > now',
				nullTitleToIdResolver,
				nullTitleToIdResolver,
			)

			expect(transformed).toBe('start_date > now')
		})

		it('should correctly resolve label when the label is called label', () => {
			const transformed = transformFilterStringForApi(
				'labels = label',
				(title: string) => 1,
				nullTitleToIdResolver,
			)

			expect(transformed).toBe('labels = 1')
		})

		it('should correctly resolve project when the project is called project', () => {
			const transformed = transformFilterStringForApi(
				'project = project',
				nullTitleToIdResolver,
				(title: string) => 1,
			)

			expect(transformed).toBe('project = 1')
		})

		it('should correctly resolve project in parentheses', () => {
			const transformed = transformFilterStringForApi(
				'( project = Filtertest )',
				nullTitleToIdResolver,
				(title: string) => title === 'Filtertest' ? 123 : null,
			)

			expect(transformed).toBe('( project = 123 )')
		})

		it('should correctly resolve project with OR in parentheses', () => {
			const transformed = transformFilterStringForApi(
				'( labels = label || project = Filtertest )',
				(title: string) => title === 'label' ? 456 : null,
				(title: string) => title === 'Filtertest' ? 123 : null,
			)

			expect(transformed).toBe('( labels = 456 || project = 123 )')
		})

		it('should normalize spacing around operators', () => {
			const transformed = transformFilterStringForApi(
				'labels=ipsum',
				nullTitleToIdResolver,
				nullTitleToIdResolver,
			)

			expect(transformed).toBe('labels = ipsum')
		})

		it('should normalize missing space after operator', () => {
			const transformed = transformFilterStringForApi(
				'labels =ipsum',
				nullTitleToIdResolver,
				nullTitleToIdResolver,
			)

			expect(transformed).toBe('labels = ipsum')
		})

		it('should normalize missing space before operator', () => {
			const transformed = transformFilterStringForApi(
				'labels= ipsum',
				nullTitleToIdResolver,
				nullTitleToIdResolver,
			)

			expect(transformed).toBe('labels = ipsum')
		})
	})

	describe('Special Characters', () => {
		const apostropheResolver = (title: string) => {
			switch (title.toLowerCase()) {
				case "john's task":
					return 1
				case "mary's project":
					return 2
				case "user's label":
					return 3
				case "it's working":
					return 4
				default:
					return null
			}
		}

		const apostropheIdResolver = (id: number) => {
			switch (id) {
				case 1:
					return "John's Task"
				case 2:
					return "Mary's Project"
				case 3:
					return "User's Label"
				case 4:
					return "It's Working"
				default:
					return null
			}
		}

		describe('Apostrophes in quoted values', () => {
			it('should handle double-quoted labels with apostrophes', () => {
				const transformed = transformFilterStringForApi(
					'labels = "John\'s Task"',
					apostropheResolver,
					nullTitleToIdResolver,
				)

				expect(transformed).toBe('labels = 1')
			})

			it('should handle single-quoted labels with apostrophes', () => {
				const transformed = transformFilterStringForApi(
					"labels = 'Mary\\'s Project'",
					apostropheResolver,
					nullTitleToIdResolver,
				)

				expect(transformed).toBe('labels = 2')
			})

			it('should handle projects with apostrophes in double quotes', () => {
				const transformed = transformFilterStringForApi(
					'project = "User\'s Label"',
					nullTitleToIdResolver,
					apostropheResolver,
				)

				expect(transformed).toBe('project = 3')
			})
		})

		describe('Apostrophes in unquoted values', () => {
			it('should handle unquoted labels with apostrophes', () => {
				const transformed = transformFilterStringForApi(
					'labels = John\'s',
					(title: string) => title === 'John\'s' ? 1 : null,
					nullTitleToIdResolver,
				)

				expect(transformed).toBe('labels = 1')
			})

			it('should handle unquoted projects with apostrophes', () => {
				const transformed = transformFilterStringForApi(
					'project = Mary\'s',
					nullTitleToIdResolver,
					(title: string) => title === 'Mary\'s' ? 2 : null,
				)

				expect(transformed).toBe('project = 2')
			})
		})

		describe('Multiple values with apostrophes', () => {
			it('should handle multiple labels with apostrophes using in operator', () => {
				const transformed = transformFilterStringForApi(
					'labels in "John\'s Task", "Mary\'s Project"',
					apostropheResolver,
					nullTitleToIdResolver,
				)

				expect(transformed).toBe('labels in 1, 2')
			})

			it('should handle multiple labels with apostrophes using not in operator', () => {
				const transformed = transformFilterStringForApi(
					'labels not in "User\'s Label", "It\'s Working"',
					apostropheResolver,
					nullTitleToIdResolver,
				)

				expect(transformed).toBe('labels not in 3, 4')
			})

			it('should handle mixed quoted and unquoted values with apostrophes', () => {
				const mixedResolver = (title: string) => {
					if (title === "John's Task") return 1
					if (title === "Mary's") return 2
					return null
				}

				const transformed = transformFilterStringForApi(
					'labels in "John\'s Task", Mary\'s',
					mixedResolver,
					nullTitleToIdResolver,
				)

				expect(transformed).toBe('labels in 1, 2')
			})
		})

		it('should handle apostrophes in complex filter queries', () => {
			const transformed = transformFilterStringForApi(
				'labels = "John\'s Task" && project = "Mary\'s Project" || priority = 1',
				apostropheResolver,
				apostropheResolver,
			)

			expect(transformed).toBe('labels = 1 && project = 2 || priority = 1')
		})

		describe('Reverse transformation with apostrophes', () => {
			it('should transform labels with apostrophes from API to frontend', () => {
				const transformed = transformFilterStringFromApi(
					'labels = 1',
					apostropheIdResolver,
					nullIdToTitleResolver,
				)

				expect(transformed).toBe('labels = John\'s Task')
			})

			it('should transform projects with apostrophes from API to frontend', () => {
				const transformed = transformFilterStringFromApi(
					'project = 2',
					nullIdToTitleResolver,
					apostropheIdResolver,
				)

				expect(transformed).toBe('project = Mary\'s Project')
			})

			it('should handle multiple values with apostrophes in reverse transformation', () => {
				const transformed = transformFilterStringFromApi(
					'labels in 1, 2',
					apostropheIdResolver,
					nullIdToTitleResolver,
				)

				expect(transformed).toBe('labels in John\'s Task, Mary\'s Project')
			})

			it('should handle complex queries with apostrophes in reverse transformation', () => {
				const transformed = transformFilterStringFromApi(
					'labels = 1 && project = 2 || priority = 1',
					apostropheIdResolver,
					apostropheIdResolver,
				)

				expect(transformed).toBe('labels = John\'s Task && project = Mary\'s Project || priority = 1')
			})
		})
	})

	describe('To API', () => {
		for (const [c, snakeCase] of Object.entries(fieldCases)) {
			it('should transform all filter params for ' + c + ' to snake_case', () => {
				const transformed = transformFilterStringFromApi(snakeCase + ' = ipsum', nullIdToTitleResolver, nullIdToTitleResolver)

				expect(transformed).toBe(c + ' = ipsum')
			})
		}

		it('should correctly resolve labels', () => {
			const transformed = transformFilterStringFromApi(
				'labels = 1',
				(id: number) => 'lorem',
				nullIdToTitleResolver,
			)

			expect(transformed).toBe('labels = lorem')
		})

		const multipleIdToTitleResolver = (id: number) => {
			switch (id) {
				case 1:
					return 'lorem'
				case 2:
					return 'ipsum'
				default:
					return null
			}
		}

		it('should correctly resolve multiple labels', () => {
			const transformed = transformFilterStringFromApi(
				'labels = 1 && due_date = now && labels = 2',
				multipleIdToTitleResolver,
				nullIdToTitleResolver,
			)

			expect(transformed).toBe('labels = lorem && dueDate = now && labels = ipsum')
		})

		it('should correctly resolve multiple labels in', () => {
			const transformed = transformFilterStringFromApi(
				'labels in 1, 2',
				multipleIdToTitleResolver,
				nullIdToTitleResolver,
			)

			expect(transformed).toBe('labels in lorem, ipsum')
		})

		it('should correctly resolve multiple labels in clauses', () => {
			const transformed = transformFilterStringFromApi(
				'labels in 1 || labels in 2',
				multipleIdToTitleResolver,
				nullIdToTitleResolver,
			)

			expect(transformed).toBe('labels in lorem || labels in ipsum')
		})
		
		it('should correctly resolve multiple labels not in', () => {
			const transformed = transformFilterStringFromApi(
				'labels not in 1, 2',
				multipleIdToTitleResolver,
				nullIdToTitleResolver,
			)

			expect(transformed).toBe('labels not in lorem, ipsum')
		})
		
		it('should not touch the label value when it is undefined', () => {
			const transformed = transformFilterStringFromApi(
				'labels = one',
				(id: number) => undefined,
				nullIdToTitleResolver,
			)

			expect(transformed).toBe('labels = one')
		})

		it('should not touch the label value when it is null', () => {
			const transformed = transformFilterStringFromApi(
				'labels = one',
				(id: number) => null,
				nullIdToTitleResolver,
			)

			expect(transformed).toBe('labels = one')
		})

		it('should correctly resolve projects', () => {
			const transformed = transformFilterStringFromApi(
				'project = 1',
				nullIdToTitleResolver,
				(id: number) => 'lorem',
			)

			expect(transformed).toBe('project = lorem')
		})

		it('should correctly resolve multiple projects', () => {
			const transformed = transformFilterStringFromApi(
				'project = 1 && due_date = now || project = 2',
				nullIdToTitleResolver,
				multipleIdToTitleResolver,
			)

			expect(transformed).toBe('project = lorem && dueDate = now || project = ipsum')
		})

		it('should correctly resolve multiple projects in', () => {
			const transformed = transformFilterStringFromApi(
				'project in 1, 2',
				nullIdToTitleResolver,
				multipleIdToTitleResolver,
			)

			expect(transformed).toBe('project in lorem, ipsum')
		})

		it('should not touch the project value when it is undefined', () => {
			const transformed = transformFilterStringFromApi(
				'project = one',
				nullIdToTitleResolver,
				(id: number) => undefined,
			)

			expect(transformed).toBe('project = one')
		})

		it('should not touch the project value when it is null', () => {
			const transformed = transformFilterStringFromApi(
				'project = one',
				nullIdToTitleResolver,
				(id: number) => null,
			)

			expect(transformed).toBe('project = one')
		})
		
		it('should transform the same attribute multiple times', () => {
			const transformed = transformFilterStringFromApi(
				'due_date = now/d || due_date > now/w+1w',
				nullIdToTitleResolver,
				nullIdToTitleResolver,
			)

			expect(transformed).toBe('dueDate = now/d || dueDate > now/w+1w')
		})

		it('should not replace label id that appears in other parts of the filter', () => {
			// This tests that position-based replacement is used, not global string replace
			// The label id "1" should only be replaced in the labels clause, not in "priority = 1"
			const transformed = transformFilterStringFromApi(
				'priority = 1 && labels = 1',
				(id: number) => id === 1 ? 'My Label' : null,
				nullIdToTitleResolver,
			)

			expect(transformed).toBe('priority = 1 && labels = My Label')
		})

		it('should not replace project id that appears in other parts of the filter', () => {
			const transformed = transformFilterStringFromApi(
				'priority = 2 && project = 2',
				nullIdToTitleResolver,
				(id: number) => id === 2 ? 'My Project' : null,
			)

			expect(transformed).toBe('priority = 2 && project = My Project')
		})
	})
})

describe('hasFilterQuery', () => {
	it('returns a boolean for a filter expression', () => {
		expect(hasFilterQuery('done = false')).toBe(true)
		expect(hasFilterQuery('hello')).toBe(false)
	})

	it.each([
		'testing',
		'meeting in the office',
		'things I like',
		'a = b',
		'2 > 1',
	])('treats "%s" as a search', term => {
		expect(hasFilterQuery(term)).toBe(false)
	})

	it.each([
		'done = false',
		'done=false',
		'priority >= 3',
		'dueDate < now',
		'due_date < now',
		'labels in 1, 2',
		'labels not in 1',
		'places in 1, 2',
		'places != null',
		'title like foo',
		'(done = false) && (priority > 2)',
	])('treats "%s" as a filter', filter => {
		expect(hasFilterQuery(filter)).toBe(true)
	})
})

describe('places', () => {
	const places = [
		{
			id: 1,
			title: 'Supermarket',
		},
		{
			id: 2,
			title: 'Post office',
		},
		{
			id: 3,
			title: 'Lidl (Nord)',
		},
		{
			id: 4,
			title: 'Home',
		},
		{
			id: 5,
			title: 'home',
		},
		{
			id: 6,
			title: '7',
		},
		{
			id: 7,
			title: 'Null',
		},
		{
			id: 8,
			title: '3 Monkeys',
		},
		{
			id: 9,
			title: 'Labels in stock',
		},
		{
			id: 10,
			title: ' Bakery',
		},
	]
	const findByTitle = (title: string) => {
		const wanted = title.trim().toLowerCase()
		return places.filter(place => place.title.toLowerCase() === wanted)
	}
	const forApi = (filter: string) => transformFilterStringForApi(
		filter,
		title => title === 'stock' ? 99 : null,
		nullTitleToIdResolver,
		title => filterValueToPlaceId(title, findByTitle),
	)
	const fromApi = (filter: string) => transformFilterStringFromApi(
		filter,
		nullIdToTitleResolver,
		nullIdToTitleResolver,
		id => {
			const place = places.find(candidate => candidate.id === id)
			return place ? placeToFilterValue(place, findByTitle) : null
		},
	)

	it('are offered for autocompletion', () => {
		expect(AUTOCOMPLETE_FIELDS).toContain('places')
	})

	it.each([
		['places = Supermarket', 'places = 1'],
		['places != "post office"', 'places != 2'],
		['places in Supermarket, Post office && dueDate < now', 'places in 1, 2 && due_date < now'],
		['Places not in supermarket, 2', 'places not in 1, 2'],
		['(places = Supermarket || places = 3 Monkeys) && done = false', '(places = 1 || places = 8) && done = false'],
	])('turns the titles in "%s" into ids', (filter, expected) => {
		expect(forApi(filter)).toBe(expected)
	})

	it.each([
		'places = null',
		'places != null',
		'places != null && done = false',
		'places in 1, 2',
		'places = 7',
	])('sends "%s" as it is', filter => {
		expect(forApi(filter)).toBe(filter)
	})

	it('does not guess which place an unknown or ambiguous title means', () => {
		expect(forApi('places = Nowhere')).toBe('places = Nowhere')
		expect(forApi('places in Home, Supermarket')).toBe('places in Home, 1')
	})

	it('keeps titles without a place resolver', () => {
		expect(transformFilterStringForApi('places = Supermarket', nullTitleToIdResolver, nullTitleToIdResolver))
			.toBe('places = Supermarket')
		expect(transformFilterStringFromApi('places = 1', nullIdToTitleResolver, nullIdToTitleResolver))
			.toBe('places = 1')
	})

	it('shows the titles', () => {
		expect(fromApi('places in 1, 2, 8 && due_date < now'))
			.toBe('places in Supermarket, Post office, 3 Monkeys && dueDate < now')
		expect(fromApi('places = null || places != 1')).toBe('places = null || places != Supermarket')
	})

	it('does not take a name that starts with a number for an id', () => {
		expect(fromApi('places = 1 Euro shop')).toBe('places = 1 Euro shop')
		expect(fromApi('places = Shop 1')).toBe('places = Shop 1')
	})

	it('keeps showing titles of saved filters, which have negative project ids', () => {
		expect(transformFilterStringFromApi(
			'project = -12',
			nullIdToTitleResolver,
			id => id === -12 ? 'Work' : null,
		)).toBe('project = Work')
	})

	it.each(places)('leads back to place $id ($title)', ({id}) => {
		for (const filter of [
			`places = ${id}`,
			`places in ${id}, 1`,
			`places not in 2, ${id} && done = false`,
			`(places != ${id})`,
		]) {
			expect(forApi(fromApi(filter))).toBe(filter)
		}
	})

	it.each([
		'Rewe, Main street',
		'B & B',
		'Mercado | Norte',
		'Lidl (Nord',
		'Lidl Nord)',
		'<3',
		'3>',
		'a=b',
		'Trader Joe\'s',
		'The "Best"',
		'Labels in stock',
		'null',
		'NULL',
		'42',
		' Bakery',
	])('keeps the id of a place titled "%s"', title => {
		const place = {
			id: 5,
			title,
		}
		expect(placeToFilterValue(place, wanted => title.toLowerCase() === wanted.trim().toLowerCase() ? [place] : []))
			.toBe('5')
	})

	it('keeps the id of places which share a title', () => {
		expect(placeToFilterValue(places[3], findByTitle)).toBe('4')
		expect(placeToFilterValue(places[4], findByTitle)).toBe('5')
	})

	it.each([
		'Supermarket',
		'3 Monkeys',
		'Nullpunkt',
		'Kiosk 24',
		'Café Größe-Süd / 2. OG',
	])('shows the title "%s"', title => {
		const place = {
			id: 5,
			title,
		}
		expect(placeToFilterValue(place, () => [place])).toBe(title)
	})
})

describe('names and ids in filters', () => {
	const resolve = (ids: Record<string, number>) => (title: string) => ids[title] ?? null
	const none = () => null
	const titles = (id: number) => ({
		1: 'Aldi',
		2: 'Lidl',
	})[id]

	it.each(['', '  '])('leaves an empty filter empty: "%s"', filter => {
		expect(transformFilterStringForApi(filter, none, none, none)).toBe('')
		expect(transformFilterStringFromApi(filter, none, none, none)).toBe('')
	})

	it.each([
		['labels = "one, two"', 'labels = 1'],
		['labels in "one", \'two\'', 'labels in 2, 3'],
		['labels ?= one, two', 'labels ?= 2, 3'],
		['labels not in one ,  two', 'labels not in 2, 3'],
		// Only a pair of quotes is a pair of quotes.
		['labels in "one, two', 'labels in 4, 3'],
		['labels in two, one"', 'labels in 3, 5'],
		['labels in \'one, two', 'labels in 6, 3'],
		['labels in two, one\'', 'labels in 3, 7'],
		// A backslash is dropped only if the name is unknown with it.
		['labels = a\\b', 'labels = 8'],
		['labels = b\\a', 'labels = 10'],
	])('reads the names in %s', (filter, expected) => {
		expect(transformFilterStringForApi(filter, resolve({
			'one, two': 1,
			one: 2,
			two: 3,
			'"one': 4,
			'one"': 5,
			'\'one': 6,
			'one\'': 7,
			'a\\b': 8,
			ab: 9,
			ba: 10,
		}), none)).toBe(expected)
	})

	it.each([
		['places in 1, 9, 2', 'places in Aldi, 9, Lidl'],
		['places in "1", \'2\'', 'places in Aldi, Lidl'],
		['places not in 1,2', 'places not in Aldi, Lidl'],
		['places = 1, 2', 'places = 1, 2'],
		['places = shop-1', 'places = shop-1'],
		['places = 1 Euro', 'places = 1 Euro'],
	])('reads the ids in %s', (filter, expected) => {
		expect(transformFilterStringFromApi(filter, none, none, titles)).toBe(expected)
	})

	it('leaves places alone without a way to look them up', () => {
		expect(transformFilterStringForApi('places = Aldi', none, none)).toBe('places = Aldi')
		expect(transformFilterStringFromApi('places = 1', none, none)).toBe('places = 1')
	})
})
