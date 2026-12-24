import {computed, ref} from 'vue'
import {mount} from '@vue/test-utils'
import {createPinia} from 'pinia'
import {createI18n} from 'vue-i18n'
import {QueryClient, VueQueryPlugin} from '@tanstack/vue-query'
import {beforeEach, describe, expect, it, vi} from 'vitest'

import {normalizePlace} from '@/client/queries/places'
import en from '@/i18n/lang/en.json'
import {PrefixMode, toSyntax, type QuickAddLanguage} from '@/modules/quickAddMagic'

vi.mock('@/client/generated', () => ({
	labelsList: vi.fn(async () => ({data: {items: [], total_pages: 1}})),
	projectsList: vi.fn(async () => ({data: {items: [], total_pages: 1}})),
}))

const isPending = ref(false)
vi.mock('@/composables/usePlaces', () => ({
	usePlaces: () => ({
		places: computed(() => ['Aldi', 'Home', 'home'].map((title, index) => normalizePlace({
			id: index + 1,
			title,
			spots: [],
		}))),
		isPending,
	}),
}))

const languages = ref<QuickAddLanguage[]>(['en'])
vi.mock('@/composables/useQuickAddPrefixes', () => ({
	useQuickAddPrefixes: () => computed(() => ({
		...toSyntax(PrefixMode.Default)!,
		languages: languages.value,
	})),
}))

import QuickAddPreview from './QuickAddPreview.vue'

function preview(text: string) {
	const wrapper = mount(QuickAddPreview, {
		props: {text},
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
	return {
		title: wrapper.find('.quick-add-preview__title').exists()
			? wrapper.get('.quick-add-preview__title').text()
			: null,
		chips: wrapper.findAll('.quick-add-preview__chip').map(chip => [
			chip.classes().find(name => name.startsWith('is-')),
			chip.text(),
		]),
	}
}

describe('places in the quick add preview', () => {
	beforeEach(() => {
		isPending.value = false
		languages.value = ['en']
	})

	it('reads the word of every active language', () => {
		expect(preview('Milch ort:aldi ')).toEqual({
			title: null,
			chips: [],
		})
		languages.value = ['de', 'en']
		expect(preview('Milch ort:aldi ort:Rewe ')).toEqual({
			title: '“Milch ort:Rewe”',
			chips: [
				['is-ok', 'PlaceAldi'],
				['is-warn', 'Placeno place “Rewe”, stays in the title'],
			],
		})
	})

	it('shows each place once, by its own title', () => {
		expect(preview('Milk place:aldi place:1 place:"ALDI" now')).toEqual({
			title: '“Milk now”',
			chips: [['is-ok', 'PlaceAldi']],
		})
	})

	it('says which names stay in the title and why', () => {
		expect(preview('Milk place:Rewe place:Home now')).toEqual({
			title: '“Milk now place:Rewe place:Home”',
			chips: [
				['is-warn', 'Placeno place “Rewe”, stays in the title'],
				['is-warn', 'Placeseveral places are called “Home”, stays in the title'],
			],
		})
	})

	it('claims nothing before the places are loaded', () => {
		isPending.value = true
		expect(preview('Milk place:Aldi !3 now')).toMatchObject({
			title: '“Milk now”',
			chips: [['is-ok', 'PriorityHigh']],
		})
	})

	it('warns when the text is nothing but a place', () => {
		expect(preview('place:Aldi ')).toEqual({
			title: '“place:Aldi”',
			chips: [['is-warn', 'Only magic: the text becomes the title as typed']],
		})
	})
})
