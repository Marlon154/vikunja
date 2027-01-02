import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {defineComponent, h, reactive} from 'vue'
import {flushPromises, mount, type VueWrapper} from '@vue/test-utils'
import {QueryClient, VueQueryPlugin} from '@tanstack/vue-query'
import {createPinia} from 'pinia'
import {createI18n} from 'vue-i18n'
import {createMemoryHistory, createRouter, RouterView} from 'vue-router'

import en from '@/i18n/lang/en.json'
import {error, success} from '@/message'
import IntegrationIssues from './IntegrationIssues.vue'

const sdk = vi.hoisted(() => ({
	integrationAccountsList: vi.fn(),
	integrationAccountsRepositories: vi.fn(),
	integrationAccountsIssues: vi.fn(),
	integrationAccountsImport: vi.fn(),
}))
vi.mock('@/client/generated', async importOriginal => ({...await importOriginal<object>(), ...sdk}))
vi.mock('@/message', () => ({
	success: vi.fn(),
	error: vi.fn(),
	getErrorText: () => 'general error',
}))
vi.mock('@/composables/useProjects', () => ({useProjects: () => ({projects: {}})}))

// Like the real one, it changes the object it once emitted.
const picked = reactive({id: 0})
const ProjectSearch = defineComponent({
	emits: ['update:modelValue'],
	setup: (_props, {emit}) => () => h('div', [1, 2].map(id => h('button', {
		class: `project-${id}`,
		onClick: () => {
			picked.id = id
			emit('update:modelValue', picked)
		},
	}))),
})

const issues = [1, 2].map(number => ({
	id: `id-${number}`,
	repository: 'me/garden',
	number,
	title: `Issue ${number}`,
	url: `https://github.com/me/garden/issues/${number}`,
	updated: '2026-01-01T12:00:00Z',
	imported: false,
}))

const wrappers: VueWrapper[] = []

async function mountPage() {
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{
				path: '/accounts/:accountId',
				component: IntegrationIssues,
				props: route => ({accountId: Number(route.params.accountId)}),
			},
			{
				path: '/',
				name: 'user.settings.integrations',
				component: {template: '<div />'},
			},
			{
				path: '/projects/:projectId',
				name: 'project.index',
				component: {template: '<div />'},
			},
		],
	})
	await router.push('/accounts/1')
	const wrapper = mount(RouterView, {
		global: {
			plugins: [
				createI18n({
					legacy: false,
					locale: 'en',
					messages: {en},
				}),
				router,
				createPinia(),
				[VueQueryPlugin, {queryClient: new QueryClient({defaultOptions: {queries: {retry: false}}})}],
			],
			stubs: {
				BaseButton: {template: '<a><slot /></a>'},
				Card: {template: '<div><slot /></div>'},
				FormCheckbox: {
					props: ['modelValue', 'label'],
					emits: ['update:modelValue'],
					template: '<button :class="{checked: modelValue}" @click="$emit(\'update:modelValue\', !modelValue)">{{ label }}</button>',
				},
				Message: {template: '<div class="message"><slot /></div>'},
				PaginationEmit: true,
				ProjectSearch,
				TimeDisplay: true,
				XButton: {template: '<button class="submit"><slot /></button>'},
			},
		},
	})
	wrappers.push(wrapper)
	await flushPromises()
	const click = async (selector: string) => {
		await wrapper.get(selector).trigger('click')
		await flushPromises()
	}
	return {
		wrapper,
		router,
		click,
		clickIssue: async (number: number) => {
			await wrapper.findAll('button').find(button => button.text() === `Issue ${number}`)!.trigger('click')
		},
	}
}

function delayImport() {
	let finish!: {resolve: (value: unknown) => void, reject: (cause: unknown) => void}
	sdk.integrationAccountsImport.mockReturnValue(new Promise((resolve, reject) => {
		finish = {
			resolve,
			reject,
		}
	}))
	return finish
}

beforeEach(() => {
	vi.clearAllMocks()
	picked.id = 0
	// The second account is on the second page.
	sdk.integrationAccountsList.mockImplementation(async ({query}) => ({
		data: {
			items: [{
				id: query.page,
				provider: 'github',
				server: 'github.com',
				title: `Account ${query.page}`,
			}],
			page: query.page,
			per_page: 1,
			total: 2,
			total_pages: 2,
		},
	}))
	sdk.integrationAccountsRepositories.mockResolvedValue({data: {repositories: []}})
	sdk.integrationAccountsIssues.mockResolvedValue({
		data: {
			items: issues,
			page: 1,
			per_page: 50,
			total: 2,
			total_pages: 1,
		},
	})
})
afterEach(() => wrappers.splice(0).forEach(wrapper => wrapper.unmount()))

describe('IntegrationIssues', () => {
	it('keeps what is selected during an import', async () => {
		const {wrapper, click, clickIssue} = await mountPage()
		const finish = delayImport()
		await click('.project-1')
		await clickIssue(1)
		await click('.submit')
		await clickIssue(2)

		finish.resolve({
			data: {
				imported: 1,
				skipped: 0,
			},
		})
		await flushPromises()

		expect(sdk.integrationAccountsImport).toHaveBeenCalledWith({
			path: {account: 1},
			body: {
				project_id: 1,
				issues: [{
					repository: 'me/garden',
					number: 1,
				}],
			},
		})
		expect(wrapper.get('.submit').text()).toBe('Import 1 issue')
		expect(wrapper.findAll('.checked').map(checkbox => checkbox.text())).toEqual(['Issue 2'])
	})

	it('opens the project of the import after another one was picked', async () => {
		const {router, click, clickIssue} = await mountPage()
		sdk.integrationAccountsImport.mockResolvedValue({data: {imported: 1}})
		await click('.project-1')
		await clickIssue(1)
		await click('.submit')
		await click('.project-2')

		const [, actions] = vi.mocked(success).mock.calls[0]
		actions![0].callback()
		await flushPromises()

		expect(router.currentRoute.value.fullPath).toBe('/projects/1')
	})

	it('tells about a failed import after leaving the page', async () => {
		const {router, click, clickIssue} = await mountPage()
		const finish = delayImport()
		await click('.project-1')
		await clickIssue(1)
		await click('.submit')
		await router.push('/projects/1')

		finish.reject({
			code: 20006,
			details: {reason: 'not_found'},
		})
		await flushPromises()

		expect(error).toHaveBeenCalledWith({message: expect.stringContaining('Nothing was found there')})
	})

	it('starts again with another account', async () => {
		const {wrapper, router, clickIssue} = await mountPage()
		await clickIssue(1)

		await router.push('/accounts/2')
		await flushPromises()

		expect(wrapper.text()).toContain('Account 2')
		expect(wrapper.findAll('.checked')).toHaveLength(0)
		expect(wrapper.get('.submit').text()).toBe('Import selected issues')
	})

	it('explains a repository of another server', async () => {
		sdk.integrationAccountsIssues.mockRejectedValue({
			code: 2002,
			errors: [{
				location: 'body.repository',
				message: 'The repository is not on the server of this account.',
			}],
		})
		const {wrapper} = await mountPage()

		expect(wrapper.get('.message').text()).toBe('This account is on another server than the repository.')
		expect(error).not.toHaveBeenCalled()
	})
})
