import {QueryClient, type MutationOptions} from '@tanstack/vue-query'
import {beforeEach, describe, expect, it, vi} from 'vitest'

import {ApiError} from '@/client/problem'
import {error, success} from '@/message'
import {kanbanKeys, normalizeBucket, type BoardData} from './kanban'
import {
	createPlaceMutationOptions,
	deletePlaceMutationOptions,
	filterPlacesByQuery,
	getPlacesByExactTitle,
	normalizePlace,
	placeKeys,
	placesQuery,
	searchAddressMutationOptions,
	updatePlaceMutationOptions,
	type PlaceResponse,
} from './places'
import {normalizeTask, taskKeys, type PaginatedTaskResponse, type TaskResponse} from './tasks'

const sdk = vi.hoisted(() => ({
	placesCreate: vi.fn(),
	placesDelete: vi.fn(),
	placesList: vi.fn(),
	placesSearch: vi.fn(),
	placesUpdate: vi.fn(),
}))
vi.mock('@/client/generated', () => sdk)
vi.mock('@/message', () => ({
	error: vi.fn(),
	success: vi.fn(),
}))
vi.mock('@/client/requestContext', () => ({
	captureClientRequestContext: () => 1,
	assertClientRequestContext: vi.fn(),
	isClientRequestContextCurrent: () => true,
	isRequestContextAbort: () => false,
}))

const place = (id: number, title: string): PlaceResponse => normalizePlace({
	id,
	title,
})

let client: QueryClient
function execute<TData, TVariables, TContext>(
	options: MutationOptions<TData, Error, TVariables, TContext>,
	variables: TVariables,
) {
	return client.getMutationCache().build(client, options).execute(variables)
}

beforeEach(() => {
	vi.resetAllMocks()
	client = new QueryClient()
})

describe('places query', () => {
	it('loads every page, sorted by title', async () => {
		sdk.placesList
			.mockResolvedValueOnce({data: {
				items: [
					{
						id: 1,
						title: 'Supermarket',
					},
				],
				total_pages: 2,
			}})
			.mockResolvedValueOnce({data: {
				items: [
					{
						id: 2,
						title: 'Bakery',
					},
				],
				total_pages: 2,
			}})

		const places = await client.fetchQuery(placesQuery())

		expect(places.map(({title}) => title)).toEqual(['Bakery', 'Supermarket'])
		expect(sdk.placesList.mock.calls.map(([{query}]) => query)).toEqual([{page: 1}, {page: 2}])
	})

	describe('on a server without the places routes', () => {
		const notFound = new ApiError({
			status: 404,
			detail: 'Not Found',
		})

		it('has no places instead of an error', async () => {
			sdk.placesList.mockRejectedValue(notFound)

			await expect(client.fetchQuery(placesQuery())).resolves.toEqual([])
			// Loaded, so the next component to need the places does not ask again.
			await client.ensureQueryData(placesQuery())
			expect(sdk.placesList).toHaveBeenCalledOnce()
		})

		it('keeps the places loaded before and reports the error', async () => {
			const saved = [place(1, 'Bakery')]
			client.setQueryData(placeKeys.list(), saved)
			sdk.placesList.mockRejectedValue(notFound)

			await expect(client.fetchQuery({
				...placesQuery(),
				staleTime: 0,
			})).rejects.toBe(notFound)
			expect(client.getQueryData(placeKeys.list())).toEqual(saved)
		})

		it('still reports other errors', async () => {
			const cause = new ApiError({
				status: 500,
				detail: 'boom',
			})
			sdk.placesList.mockRejectedValue(cause)

			await expect(client.fetchQuery(placesQuery())).rejects.toBe(cause)
		})
	})

	it('fills what a place may leave out', () => {
		expect(normalizePlace({
			id: 1,
			spots: null,
		})).toEqual({
			id: 1,
			title: '',
			spots: [],
		})
		expect(normalizePlace({
			id: 1,
			title: 'Island',
			spots: [{
				latitude: 0,
				longitude: 0,
			}],
		}).spots).toEqual([{
			address: '',
			latitude: 0,
			longitude: 0,
			radius: 200,
		}])
		expect(() => normalizePlace({})).toThrow('missing an id')
	})
})

describe('place lookups', () => {
	const places = [
		place(1, 'Aldi'),
		place(2, 'aldi'),
		place(3, 'Lidl (Nord)'),
	]

	it('finds every place with a title in any case', () => {
		expect(getPlacesByExactTitle(places, ' ALDI ').map(({id}) => id)).toEqual([1, 2])
		expect(getPlacesByExactTitle(places, 'Ald')).toEqual([])
	})

	it('offers every place without a query, except the hidden ones', () => {
		expect(filterPlacesByQuery(places, [{id: 2}], '').map(({id}) => id)).toEqual([1, 3])
		expect(filterPlacesByQuery(places, [], 'nord').map(({id}) => id)).toEqual([3])
	})
})

describe('place mutations', () => {
	it('leaves out a missing radius instead of sending 0', async () => {
		sdk.placesCreate.mockResolvedValue({data: {id: 1}})

		await execute(createPlaceMutationOptions(), {
			title: 'Supermarket',
			spots: [
				{
					latitude: 0,
					longitude: 0,
				},
				{
					address: 'Main Street 1',
					latitude: 52.52,
					longitude: 13.405,
					radius: 50,
				},
			],
		})

		expect(sdk.placesCreate.mock.calls[0][0].body.spots).toEqual([
			{
				address: '',
				latitude: 0,
				longitude: 0,
			},
			{
				address: 'Main Street 1',
				latitude: 52.52,
				longitude: 13.405,
				radius: 50,
			},
		])
		expect(client.getQueryData(placeKeys.list())).toBeUndefined()
		expect(success).toHaveBeenCalledOnce()
	})

	it('puts a new place where it belongs in the cached list', async () => {
		client.setQueryData(placeKeys.list(), [place(1, 'Bakery'), place(2, 'Supermarket')])
		sdk.placesCreate.mockResolvedValue({data: {
			id: 3,
			title: 'Pharmacy',
		}})

		await execute(createPlaceMutationOptions(), {
			title: 'Pharmacy',
			spots: [],
		})

		expect(client.getQueryData<PlaceResponse[]>(placeKeys.list())?.map(({id}) => id)).toEqual([1, 3, 2])
		expect(client.getQueryState(placeKeys.list())?.isInvalidated).toBe(true)
	})

	function seedTasks() {
		const references = [
			{
				id: 1,
				title: 'Bakery',
			},
			{
				id: 2,
				title: 'Supermarket',
			},
		]
		const child = normalizeTask({
			id: 11,
			places: references,
		})
		const task = normalizeTask({
			id: 10,
			places: references,
			related_tasks: {subtask: [child]},
		})
		const other = normalizeTask({
			id: 12,
			places: [references[0]],
		})
		client.setQueryData(taskKeys.detail(10), task)
		client.setQueryData(taskKeys.detail(12), other)
		client.setQueryData(taskKeys.allList({project: 1}), [task, other])
		client.setQueryData(taskKeys.list({project: 1}), {
			items: [other, task],
			total: 2,
			page: 1,
			per_page: 50,
			total_pages: 1,
		})
		client.setQueryData(kanbanKeys.board(1, 2), {buckets: [normalizeBucket({
			id: 5,
			count: 1,
			tasks: [task],
		})]})
	}

	const cachedTitles = () => {
		const titles = (task?: TaskResponse) => task?.places.map(({title}) => title)
		const detail = client.getQueryData<TaskResponse>(taskKeys.detail(10))
		return [
			titles(detail),
			titles(detail?.related_tasks.subtask[0]),
			titles(client.getQueryData<TaskResponse[]>(taskKeys.allList({project: 1}))?.[0]),
			titles(client.getQueryData<PaginatedTaskResponse>(taskKeys.list({project: 1}))?.items[1]),
			titles(client.getQueryData<BoardData>(kanbanKeys.board(1, 2))?.buckets[0].tasks[0]),
		]
	}

	it('renames a place in every cached copy of its tasks', async () => {
		seedTasks()
		const untouched = client.getQueryData(taskKeys.detail(12))
		sdk.placesUpdate.mockResolvedValue({data: {
			id: 2,
			title: 'Aldi',
		}})

		await execute(updatePlaceMutationOptions(), {
			id: 2,
			title: 'Aldi',
			spots: [],
		})

		expect(sdk.placesUpdate.mock.calls[0][0].path).toEqual({id: 2})
		// Sorted again, as the API would return them.
		expect(cachedTitles()).toEqual(Array(5).fill(['Aldi', 'Bakery']))
		expect(client.getQueryData(taskKeys.detail(12))).toBe(untouched)
	})

	it('takes a deleted place off every cached copy of its tasks', async () => {
		seedTasks()
		client.setQueryData(placeKeys.list(), [place(1, 'Bakery'), place(2, 'Supermarket')])
		sdk.placesDelete.mockResolvedValue({})

		await execute(deletePlaceMutationOptions(), 2)

		expect(cachedTitles()).toEqual(Array(5).fill(['Bakery']))
		expect(client.getQueryData<PlaceResponse[]>(placeKeys.list())?.map(({id}) => id)).toEqual([1])
		// A list filtered by this place is out of date now.
		expect(client.getQueryState(taskKeys.list({project: 1}))?.isInvalidated).toBe(true)
	})

	it('keeps the place when deleting it fails', async () => {
		seedTasks()
		const before = cachedTitles()
		sdk.placesDelete.mockRejectedValue(new Error('nope'))

		await expect(execute(deletePlaceMutationOptions(), 2)).rejects.toThrow('nope')

		expect(cachedTitles()).toEqual(before)
		expect(error).toHaveBeenCalledOnce()
	})
})

describe('address search', () => {
	it('sends the text in the body, caches no query and leaves errors to the form', async () => {
		sdk.placesSearch.mockResolvedValueOnce({data: {results: [
			{
				address: 'Main Street 1',
				latitude: 52.52,
				longitude: 13.405,
			},
			{address: 'Without a position'},
		]}})

		const results = await execute(searchAddressMutationOptions(), 'main street')

		expect(sdk.placesSearch).toHaveBeenCalledExactlyOnceWith({body: {query: 'main street'}})
		expect(results).toEqual([{
			address: 'Main Street 1',
			latitude: 52.52,
			longitude: 13.405,
		}])
		expect(client.getQueryCache().getAll()).toEqual([])

		sdk.placesSearch.mockRejectedValueOnce(new Error('down'))
		await expect(execute(searchAddressMutationOptions(), 'main street')).rejects.toThrow('down')
		expect(error).not.toHaveBeenCalled()
	})
})
