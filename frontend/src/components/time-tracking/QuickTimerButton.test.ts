import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {enableAutoUnmount, flushPromises, mount} from '@vue/test-utils'
import {createPinia, setActivePinia} from 'pinia'
import {QueryClient, VueQueryPlugin} from '@tanstack/vue-query'
import {createI18n} from 'vue-i18n'

const sdk = vi.hoisted(() => ({
	timeEntriesCreate: vi.fn(),
	timeEntriesList: vi.fn(),
	timeEntriesTimerStop: vi.fn(),
}))
vi.mock('@/client/generated', () => sdk)
vi.mock('@/message', () => ({
	error: vi.fn(),
	success: vi.fn(),
}))

import type {TimeEntry} from '@/client/generated'
import {timeEntryKeys} from '@/client/queries/timeEntries'
import XButton from '@/components/input/Button.vue'
import {AUTH_TYPES} from '@/constants/auth'
import {PRO_FEATURE} from '@/constants/proFeatures'
import langEN from '@/i18n/lang/en.json'
import {useAuthStore} from '@/stores/auth'
import {useConfigStore} from '@/stores/config'

import QuickTimerButton from './QuickTimerButton.vue'

enableAutoUnmount(afterEach)

const runningEntry: TimeEntry = {
	id: 4,
	user: {id: 1},
	task_id: 0,
	project_id: 0,
	comment: 'Code',
	start_time: '2026-06-07T09:00:00Z',
}

beforeEach(() => {
	vi.resetAllMocks()
	// The lists keep reloading for as long as the test runs, as on a slow connection.
	sdk.timeEntriesList.mockReturnValue(new Promise(() => {}))
})

function mountButton() {
	const pinia = createPinia()
	setActivePinia(pinia)
	useAuthStore().setSession({
		id: 1,
		type: AUTH_TYPES.USER,
		exp: 0,
	})
	useConfigStore().enabled_pro_features = [PRO_FEATURE.TIME_TRACKING]
	const queryClient = new QueryClient({defaultOptions: {queries: {staleTime: Infinity}}})
	queryClient.setQueryData(timeEntryKeys.active(1), null)
	return mount(QuickTimerButton, {
		props: {title: 'Code'},
		global: {
			plugins: [
				pinia,
				[VueQueryPlugin, {queryClient}],
				createI18n({
					legacy: false,
					locale: 'en',
					messages: {en: langEN},
				}),
			],
			directives: {
				tooltip: {},
				cy: {},
			},
			components: {XButton},
			stubs: {
				Icon: true,
				RouterLink: true,
			},
		},
	})
}

async function click(wrapper: ReturnType<typeof mountButton>) {
	await wrapper.get('button').trigger('click')
	await flushPromises()
}

it('stops a timer which was just started, while the lists are still reloading', async () => {
	sdk.timeEntriesCreate.mockResolvedValue({data: runningEntry})
	sdk.timeEntriesTimerStop.mockResolvedValue({data: {
		...runningEntry,
		end_time: '2026-06-07T09:01:00Z',
	}})
	const wrapper = mountButton()

	await click(wrapper)
	expect(wrapper.get('button').attributes('aria-pressed')).toBe('true')
	expect(sdk.timeEntriesList).toHaveBeenCalled()

	await click(wrapper)
	expect(sdk.timeEntriesTimerStop).toHaveBeenCalledOnce()
	expect(wrapper.get('button').attributes('aria-pressed')).toBe('false')
})

it('starts only one timer when clicked again before the server answered', async () => {
	sdk.timeEntriesCreate.mockReturnValue(new Promise(() => {}))
	const wrapper = mountButton()

	await click(wrapper)
	await click(wrapper)

	expect(sdk.timeEntriesCreate).toHaveBeenCalledOnce()
})

it('can be clicked again after a start that failed', async () => {
	sdk.timeEntriesCreate.mockRejectedValue(new Error('The server is away'))
	const wrapper = mountButton()

	await click(wrapper)
	await click(wrapper)

	expect(sdk.timeEntriesCreate).toHaveBeenCalledTimes(2)
})
