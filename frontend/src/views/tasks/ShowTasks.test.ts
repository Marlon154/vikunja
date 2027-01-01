import {createPinia} from 'pinia'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {QueryClient, VueQueryPlugin} from '@tanstack/vue-query'
import {reactive} from 'vue'
import {enableAutoUnmount, flushPromises, shallowMount} from '@vue/test-utils'
import {createMemoryHistory, createRouter} from 'vue-router'

const sdk = vi.hoisted(() => ({
	tasksList: vi.fn(async (_request: {query: Record<string, unknown>}) => ({
		data: {items: [], total_pages: 1},
	})),
}))

vi.mock('@/client/generated', () => sdk)

const auth = reactive({
	authenticated: true,
	settings: {frontend_settings: {filter_id_used_on_overview: undefined, sidebar_width: 250}},
})

vi.mock('@/stores/auth', () => ({useAuthStore: () => auth}))
vi.mock('@/composables/useProjects', () => ({useProjects: () => ({projects: {}})}))
vi.mock('@/composables/useLabels', () => ({useLabels: () => ({getLabelById: vi.fn()})}))
vi.mock('@/helpers/setTitle', () => ({setTitle: vi.fn()}))
vi.mock('vue-i18n', async importOriginal => ({
	...await importOriginal<typeof import('vue-i18n')>(),
	useI18n: () => ({t: (key: string) => key}),
}))

import ShowTasks from './ShowTasks.vue'

enableAutoUnmount(afterEach)

async function mountUpcoming() {
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [{path: '/', component: {render: () => null}}],
	})
	await router.push('/')
	return shallowMount(ShowTasks, {
		props: {
			dateFrom: 'now/d',
			dateTo: 'now/d+1d',
		},
		global: {
			plugins: [
				createPinia(),
				router,
				[VueQueryPlugin, {queryClient: new QueryClient({defaultOptions: {queries: {staleTime: 0, retry: false}}})}],
			],
			mocks: {$t: (key: string) => key},
			stubs: {
				Card: true,
				XButton: true,
				'i18n-t': true,
				DatepickerWithRange: {render: () => null},
			},
			directives: {tooltip: () => {}, cy: () => {}},
		},
	})
}

// The tasks by due date and those planned in the range are fetched separately.
function queriesBy(field: 'due_date' | 'start_date') {
	return sdk.tasksList.mock.calls
		.map(([request]) => request.query)
		.filter(({sort_by}) => (sort_by as string[])[0] === field)
}

function lastQuery(): Record<string, unknown> {
	return queriesBy('due_date').at(-1)!
}

describe('Upcoming filters', () => {
	beforeEach(() => sdk.tasksList.mockReset().mockImplementation(async () => ({data: {items: [], total_pages: 1}})))

	it('reloads tasks when overdue tasks are enabled and disabled', async () => {
		const wrapper = await mountUpcoming()
		await flushPromises()
		expect(queriesBy('due_date')).toHaveLength(1)
		expect(lastQuery().filter).toBe("done = false && due_date < 'now/d+1d' && due_date > 'now/d'")

		await wrapper.setProps({showOverdue: true})
		await flushPromises()
		expect(queriesBy('due_date')).toHaveLength(2)
		expect(lastQuery().filter).toBe("done = false && due_date < 'now/d+1d'")

		await wrapper.setProps({showOverdue: false})
		await flushPromises()
		expect(queriesBy('due_date')).toHaveLength(3)
		expect(lastQuery().filter).toBe("done = false && due_date < 'now/d+1d' && due_date > 'now/d'")
	})

	it('reloads tasks when undated tasks are enabled and disabled', async () => {
		const wrapper = await mountUpcoming()
		await flushPromises()

		await wrapper.setProps({showNulls: true})
		await flushPromises()
		expect(queriesBy('due_date')).toHaveLength(2)
		expect(lastQuery().filter_include_nulls).toBe(true)

		await wrapper.setProps({showNulls: false})
		await flushPromises()
		expect(queriesBy('due_date')).toHaveLength(3)
		expect(lastQuery().filter_include_nulls).toBe(false)
	})

	it('sorts by due date, then priority, then newest first', async () => {
		await mountUpcoming()
		await flushPromises()
		expect(lastQuery().sort_by).toEqual(['due_date', 'priority', 'id'])
		expect(lastQuery().order_by).toEqual(['asc', 'desc', 'desc'])
	})

	it('does not reload tasks when sidebar settings change', async () => {
		await mountUpcoming()
		await flushPromises()

		auth.settings = {frontend_settings: {filter_id_used_on_overview: undefined, sidebar_width: 300}}
		await flushPromises()
		expect(queriesBy('due_date')).toHaveLength(1)
	})

	it('asks for tasks planned from the start of today on, never for those without a date', async () => {
		const wrapper = await mountUpcoming()
		await wrapper.setProps({dateFrom: new Date(), dateTo: 'now+7d', showNulls: true, labelIds: ['3']})
		await flushPromises()

		const midnight = new Date()
		midnight.setHours(0, 0, 0, 0)
		expect(queriesBy('start_date').at(-1)).toMatchObject({
			filter: `done = false && start_date >= '${midnight.toISOString()}' && start_date < 'now+7d' && labels in 3`,
			filter_include_nulls: false,
		})
	})
})
