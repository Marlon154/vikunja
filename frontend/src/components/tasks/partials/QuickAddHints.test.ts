import {computed, ref} from 'vue'
import {mount} from '@vue/test-utils'
import {createPinia, setActivePinia} from 'pinia'
import {createI18n} from 'vue-i18n'
import {beforeEach, describe, expect, it, vi} from 'vitest'

import {normalizePlace} from '@/client/queries/places'
import {AUTH_TYPES} from '@/constants/auth'
import en from '@/i18n/lang/en.json'
import {PrefixMode, toSyntax, type QuickAddLanguage} from '@/modules/quickAddMagic'
import {useAuthStore} from '@/stores/auth'

vi.mock('@/client/generated', () => ({
	userShow: vi.fn(async () => ({data: {id: 1}})),
}))

const places = ref([normalizePlace({
	id: 1,
	title: 'Aldi',
	spots: [],
})])
vi.mock('@/composables/usePlaces', () => ({
	usePlaces: () => ({places}),
}))

const languages = ref<QuickAddLanguage[]>([])
vi.mock('@/composables/useQuickAddPrefixes', () => ({
	useQuickAddPrefixes: () => computed(() => ({
		...toSyntax(PrefixMode.Default)!,
		languages: languages.value,
	})),
}))

import QuickAddHints from './QuickAddHints.vue'
import QuickAddMagic from './QuickAddMagic.vue'

const i18n = createI18n({
	legacy: false,
	locale: 'en',
	messages: {en},
})

const hints = () => mount(QuickAddHints, {global: {plugins: [i18n]}})

describe('the quick add hints', () => {
	it.each([
		[['en', 'de'], ['*', '+', '!', '@', 'under:', 'after:', 'place:']],
		[['de', 'en'], ['*', '+', '!', '@', 'unter:', 'nach:', 'ort:']],
		[[], ['*', '+', '!', '@']],
	] satisfies [QuickAddLanguage[], string[]][])('use the words of the first of %j', async (active, expected) => {
		languages.value = active
		const wrapper = hints()

		expect(wrapper.findAll('kbd').map(hint => hint.text())).toEqual(expected)
		await wrapper.findAll('.quick-add-hint').at(-1)!.trigger('click')
		expect(wrapper.emitted('insert')).toEqual([[expected.at(-1)]])
	})

	it('leave places out for someone who has none', () => {
		languages.value = ['de']
		const saved = places.value
		places.value = []
		expect(hints().text()).not.toContain('ort:')
		places.value = saved
	})
})

describe('the quick add cheat sheet', () => {
	beforeEach(() => {
		setActivePinia(createPinia())
	})

	function examples(type: typeof AUTH_TYPES[keyof typeof AUTH_TYPES] = AUTH_TYPES.USER) {
		const authStore = useAuthStore()
		authStore.setSession({
			id: 1,
			type,
		} as Parameters<typeof authStore.setSession>[0])
		authStore.setAuthenticated(true)
		return mount(QuickAddMagic, {
			global: {
				plugins: [i18n],
				directives: {tooltip: {}},
				stubs: {
					Popup: {template: '<div><slot name="content" /></div>'},
					RouterLink: true,
				},
			},
		}).findAll('code').map(example => example.text())
	}

	it('shows places and relations in every active language', () => {
		languages.value = ['de', 'en']
		const shown = examples()
		expect(shown.filter(example => /^(ort|place):/.test(example))).toEqual([
			'ort:Supermarkt',
			'ort:"Alte Post"',
			'place:Supermarket',
			'place:"Post office"',
		])
		expect(shown).toContain('unter:"Wände streichen"')
		expect(shown).toContain('blockiert-von:HOME-12')
		expect(shown).toContain('under:"Paint walls"')
	})

	it('has no words without a language, and no places for link shares', () => {
		languages.value = []
		expect(examples().filter(example => /^[a-z-]+:/.test(example))).toEqual([])
		languages.value = ['en']
		expect(examples(AUTH_TYPES.LINK_SHARE).filter(example => /^place:/.test(example))).toEqual([])
	})
})
