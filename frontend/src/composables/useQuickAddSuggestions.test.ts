import {defineComponent, h, nextTick, ref} from 'vue'
import {flushPromises, mount} from '@vue/test-utils'
import {createPinia} from 'pinia'
import {createI18n} from 'vue-i18n'
import {QueryClient, VueQueryPlugin} from '@tanstack/vue-query'
import {beforeEach, describe, expect, it, vi} from 'vitest'

const sdk = vi.hoisted(() => ({
	labelsList: vi.fn(async () => ({data: {items: [], total_pages: 1}})),
	projectsList: vi.fn(async () => ({data: {items: [], total_pages: 1}})),
	placesList: vi.fn(),
	projectTasksList: vi.fn(),
	tasksList: vi.fn(),
	userShow: vi.fn(),
}))
vi.mock('@/client/generated', () => sdk)

import {AUTH_TYPES} from '@/constants/auth'
import {findPlaces} from '@/modules/quickAddMagic'
import {findNamedPlace} from '@/helpers/namedPlace'
import {normalizePlace} from '@/client/queries/places'
import en from '@/i18n/lang/en.json'
import {useAuthStore} from '@/stores/auth'
import {useQuickAddSuggestions} from './useQuickAddSuggestions'

const PLACES = [
	[1, 'Aldi'],
	[2, 'Lidl (Nord)'],
	[3, 'Home', 'Main street 1'],
	[4, 'home'],
	[5, 'My home office'],
	[6, 'Joe\'s "Best"'],
	[7, '3'],
].map(([id, title, address]) => normalizePlace({
	id: Number(id),
	title: String(title),
	spots: address
		? [
			{
				latitude: 1,
				longitude: 2,
			},
			{
				address: String(address),
				latitude: 1,
				longitude: 2,
			},
		]
		: [],
}))

type Suggestions = ReturnType<typeof useQuickAddSuggestions>

async function typing(initial: string) {
	let suggestions!: Suggestions
	const text = ref(initial)
	const wrapper = mount(defineComponent({
		setup() {
			const authStore = useAuthStore()
			authStore.setSession({
				id: 1,
				type: AUTH_TYPES.USER,
			} as Parameters<typeof authStore.setSession>[0])
			authStore.setAuthenticated(true)
			const field = ref<HTMLInputElement | null>(null)
			suggestions = useQuickAddSuggestions({
				field,
				text,
				setText: value => text.value = value,
				projectId: 1,
			})
			return () => h('div', [h('input', {
				ref: field,
				value: text.value,
			})])
		},
	}), {
		attachTo: document.body,
		global: {plugins: [
			createPinia(),
			createI18n({
				legacy: false,
				locale: 'en',
				messages: {en},
			}),
			[VueQueryPlugin, {queryClient: new QueryClient()}],
		]},
	})
	const input = wrapper.get('input').element
	input.focus()
	input.setSelectionRange(initial.length, initial.length)
	suggestions.readCaret()
	await flushPromises()
	return {
		wrapper,
		text,
		suggestions,
	}
}

describe('places in quick add suggestions', () => {
	beforeEach(() => {
		sdk.userShow.mockResolvedValue({data: {id: 1}})
		sdk.placesList.mockReset()
		sdk.placesList.mockResolvedValue({data: {
			items: PLACES,
			total_pages: 1,
		}})
	})

	it('lists every place before a name is typed, each with a value that leads back to it', async () => {
		const {suggestions, text, wrapper} = await typing('Milk place:')

		expect(suggestions.kind.value).toBe('place')
		expect(suggestions.items.value).toHaveLength(PLACES.length)
		for (const [index, item] of suggestions.items.value.entries()) {
			text.value = 'Milk place:'
			suggestions.caret.value = text.value.length
			await nextTick()
			suggestions.select(index)
			const [{name}] = findPlaces(text.value)
			expect(`place-${findNamedPlace(PLACES, name)?.id}`).toBe(item.key)
			await nextTick()
		}
		wrapper.unmount()
	})

	it('puts the closest name first and tells namesakes apart', async () => {
		const {suggestions, wrapper} = await typing('Milk place:home')

		expect(suggestions.items.value.map(({title, value, detail}) => [title, value, detail])).toEqual([
			['home', '4', '#4'],
			['Home', '3', 'Main street 1'],
			['My home office', 'My home office', undefined],
		])
		wrapper.unmount()
	})

	it('quotes a name with spaces', async () => {
		const {suggestions, text, wrapper} = await typing('Milk place:li')

		suggestions.select()
		expect(text.value).toBe('Milk place:"Lidl (Nord)" ')
		wrapper.unmount()
	})

	it('says when no place matches', async () => {
		const {suggestions, wrapper} = await typing('Milk place:Rewe')

		expect(suggestions.items.value).toEqual([expect.objectContaining({
			title: 'No place matches “Rewe”',
			disabled: true,
		})])
		expect(suggestions.select()).toBe(false)
		wrapper.unmount()
	})

	it('says so while the places are loading', async () => {
		sdk.placesList.mockReturnValue(new Promise(() => {}))
		const {suggestions, wrapper} = await typing('Milk place:Al')

		expect(suggestions.items.value.map(({title}) => title)).toEqual(['Searching…'])
		wrapper.unmount()
	})

	it('stays closed for someone without places', async () => {
		sdk.placesList.mockResolvedValue({data: {
			items: [],
			total_pages: 1,
		}})
		const {suggestions, wrapper} = await typing('Milk place:')

		expect(suggestions.isOpen.value).toBe(false)
		wrapper.unmount()
	})

	it('suggests them for the word of another language and keeps that word', async () => {
		sdk.userShow.mockResolvedValue({data: {
			id: 1,
			settings: {frontend_settings: {quick_add_magic_languages: ['de', 'en']}},
		}})
		const {suggestions, text, wrapper} = await typing('Milch ort:')

		expect(suggestions.items.value).toHaveLength(PLACES.length)
		// The title is enough, no number is needed.
		expect(suggestions.items.value.map(({value}) => value)).toEqual(
			expect.arrayContaining(['Aldi', 'Lidl (Nord)', 'My home office']))
		for (const [index, item] of suggestions.items.value.entries()) {
			text.value = 'Milch ort:'
			suggestions.caret.value = text.value.length
			await nextTick()
			suggestions.select(index)
			expect(text.value).toMatch(/^Milch ort:/)
			const [{name}] = findPlaces(text.value, ['de'])
			expect(`place-${findNamedPlace(PLACES, name)?.id}`).toBe(item.key)
			await nextTick()
		}
		wrapper.unmount()
	})

	it('suggests nothing for the word of a language that is not active', async () => {
		const {suggestions, wrapper} = await typing('Milch ort:')

		expect(suggestions.token.value).toBeNull()
		wrapper.unmount()
	})
})

describe('related tasks in quick add suggestions', () => {
	const TASKS = [
		[1, 'Buy paint'],
		[2, 'Renovate'],
		[3, 'Buy brushes'],
	].map(([id, title]) => ({
		id,
		title,
		identifier: `#${id}`,
		project_id: 1,
		done: id === 3,
	}))

	beforeEach(() => {
		sdk.userShow.mockResolvedValue({data: {id: 1}})
		sdk.placesList.mockResolvedValue({data: {
			items: [],
			total_pages: 1,
		}})
		sdk.projectTasksList.mockResolvedValue({data: {items: TASKS}})
		// Like some databases, finds tasks by a single word, too.
		sdk.tasksList.mockImplementation(async ({query}) => ({data: {
			items: TASKS.filter(({title}) => String(query.q).toLowerCase().split(' ')
				.some(word => String(title).toLowerCase().includes(word))),
		}}))
	})

	async function suggestionsFor(initial: string) {
		const mounted = await typing(initial)
		// The search is debounced.
		await new Promise(resolve => setTimeout(resolve, 200))
		await flushPromises()
		return mounted
	}
	const titles = ({items}: Suggestions) => items.value.map(({title}) => title)

	it.each([
		'Paint walls after:Buy pa',
		'Paint walls after:Buy paint',
		'Paint walls after: buy',
		'Paint walls after: Buy pa',
		'Paint walls after: "Buy pa',
	])('finds the task in "%s"', async initial => {
		const {suggestions, text, wrapper} = await suggestionsFor(initial)

		expect(titles(suggestions)).toEqual(['Buy paint'])
		expect(suggestions.enterPicks.value).toBe(true)
		suggestions.select()
		expect(text.value).toBe('Paint walls after:"Buy paint" ')
		wrapper.unmount()
	})

	it('lists recent tasks after the colon and a space, without taking Enter', async () => {
		const {suggestions, wrapper} = await suggestionsFor('Paint walls after: ')

		expect(titles(suggestions)).toEqual(['Buy paint', 'Renovate'])
		expect(suggestions.enterPicks.value).toBe(false)
		wrapper.unmount()
	})

	it('lets the title go on after a space', async () => {
		const {suggestions, wrapper} = await suggestionsFor('Paint after:Buy ')

		expect(titles(suggestions)).toEqual(['Buy paint'])
		expect(suggestions.enterPicks.value).toBe(false)
		wrapper.unmount()
	})

	it.each([
		'Paint walls under:Renovate ',
		'Paint under:Renovate walls',
		'Paint after:Buy bru',
	])('stays closed when no open task has such a name in "%s"', async initial => {
		const {suggestions, wrapper} = await suggestionsFor(initial)

		expect(suggestions.isOpen.value).toBe(false)
		wrapper.unmount()
	})

	it('still completes a date after a relation', async () => {
		const {suggestions, wrapper} = await suggestionsFor('Paint under:Renovate tom')

		expect(titles(suggestions)).toEqual(['tomorrow'])
		wrapper.unmount()
	})

	it('stays closed for the rest of the name once it was closed', async () => {
		const {suggestions, text, wrapper} = await suggestionsFor('Paint after:Buy')
		expect(suggestions.isOpen.value).toBe(true)
		suggestions.close()

		for (const more of [' ', 'p', 'a']) {
			text.value += more
			suggestions.caret.value = text.value.length
			await flushPromises()
		}
		expect(titles(suggestions)).toEqual(['Buy paint'])
		expect(suggestions.isOpen.value).toBe(false)
		wrapper.unmount()
	})

	it('suggests the word itself and goes on with the tasks', async () => {
		const {suggestions, text, wrapper} = await suggestionsFor('Paint rela')

		expect(suggestions.items.value).toEqual([expect.objectContaining({
			title: 'related:',
			detail: 'Related to',
		})])
		expect(suggestions.enterPicks.value).toBe(false)
		suggestions.select()
		await flushPromises()
		expect(text.value).toBe('Paint related:')
		expect(titles(suggestions)).toEqual(['Buy paint', 'Renovate'])
		wrapper.unmount()
	})
})
