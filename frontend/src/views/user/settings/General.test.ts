import {VueQueryPlugin} from '@tanstack/vue-query'
import {queryClient} from '@/client/queryClient'
import {accountKeys} from '@/client/queries/account'
import {describe, it, expect, beforeEach, afterEach, vi} from 'vitest'
import {mount, flushPromises, type VueWrapper} from '@vue/test-utils'
import {setActivePinia, createPinia} from 'pinia'
import {createI18n} from 'vue-i18n'
import {createRouter, createMemoryHistory} from 'vue-router'
import General from './General.vue'
import FormCheckbox from '@/components/input/FormCheckbox.vue'
import {AUTH_TYPES} from '@/constants/auth'
import {removeToken, saveToken} from '@/helpers/auth'
import testid from '@/directives/testid'
import {useAuthStore} from '@/stores/auth'
import en from '@/i18n/lang/en.json'

const sdk = vi.hoisted(() => ({
	userTimezones: vi.fn(async () => ({data: []})),
	patchUserSettingsRead: vi.fn(),
	userShow: vi.fn(),
	userGetAvatarProvider: vi.fn(),
}))
vi.mock('@/client/generated', () => sdk)

vi.mock('@/message', () => ({
	success: vi.fn(),
	error: vi.fn(),
}))

const i18n = createI18n({legacy: false, locale: 'en', messages: {en}})

let wrapper: VueWrapper | undefined
let errors: unknown[] = []

async function mountComponent() {
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [{path: '/user/settings/general', name: 'user.settings.general', component: General}],
	})
	await router.push('/user/settings/general')
	await router.isReady()

	return mount(General, {
		global: {
			plugins: [i18n, router, [VueQueryPlugin, {queryClient}]],
			directives: {cy: testid, focus: () => {}},
			stubs: {
				Card: {template: '<div><slot /></div>'},
				ProjectSearch: true,
				Multiselect: true,
				FormCheckbox: true,
				ShortcutRecorder: true,
				Reminders: true,
				CustomTransition: {template: '<div><slot /></div>'},
				XButton: {template: '<button><slot /></button>'},
			},
			config: {
				errorHandler(err) {
					errors.push(err)
				},
			},
		},
	})
}

describe('General user settings', () => {
	beforeEach(() => {
		vi.clearAllMocks()
		queryClient.clear()
		setActivePinia(createPinia())
		removeToken()
		errors = []
		sdk.userGetAvatarProvider.mockResolvedValue({data: {avatar_provider: 'default'}})
	})

	afterEach(() => {
		wrapper?.unmount()
		wrapper = undefined
	})

	// Logout cleared the user while this view was still the current route (FRONTEND-OSS-2CJ).
	it('renders without a logged in user', async () => {
		useAuthStore().setSession(null)

		wrapper = await mountComponent()
		await flushPromises()

		expect(errors).toEqual([])
		expect(wrapper.text()).not.toContain('managed by')
	})

	it('renders the week-start selector without runtime directive warnings', async () => {
		seedAccount()
		const warnings: string[] = []
		const warn = vi.spyOn(console, 'warn').mockImplementation(message => warnings.push(String(message)))
		try {
			wrapper = await mountComponent()
			await flushPromises()
			expect(warnings.filter(message => message.includes('Runtime directive'))).toEqual([])
			expect(wrapper.find('select[data-cy=weekStartSelect]').exists()).toBe(true)
		} finally {
			warn.mockRestore()
		}
	})

	it('saves the work week', async () => {
		seedAccount()
		sdk.patchUserSettingsRead.mockResolvedValue({data: {}, response: {status: 200}})
		wrapper = await mountComponent()
		await flushPromises()

		const days = wrapper.findAll('[data-cy=workWeekPicker] button')
		// The week starts on Sunday; the work week defaults to Monday to Friday.
		expect(days.map(day => day.attributes('aria-pressed'))).toEqual(['false', 'true', 'true', 'true', 'true', 'true', 'false'])
		await days[6].trigger('click')
		await wrapper.find('.sticky-save button').trigger('click')
		await flushPromises()

		expect(sdk.patchUserSettingsRead).toHaveBeenCalledOnce()
		expect(sdk.patchUserSettingsRead.mock.calls[0][0].body).toStrictEqual({work_days: 0b1111110})
	})

	it('saves keeping subtasks done when a task repeats', async () => {
		seedAccount()
		sdk.patchUserSettingsRead.mockResolvedValue({data: {}, response: {status: 200}})
		wrapper = await mountComponent()
		await flushPromises()

		const reopen = wrapper.findAllComponents(FormCheckbox).find(box => box.attributes('data-cy') === 'reopenSubtasksCheckbox')!
		expect(reopen.props('modelValue')).toBe(true)
		reopen.vm.$emit('update:modelValue', false)
		await flushPromises()
		expect(reopen.props('modelValue')).toBe(false)
		await wrapper.find('.sticky-save button').trigger('click')
		await flushPromises()

		expect(sdk.patchUserSettingsRead.mock.calls[0][0].body).toStrictEqual({keep_subtasks_on_repeat: true})
	})

	it('marks a non-local user as external', async () => {
		useAuthStore().setSession({
			id: 1,
			type: AUTH_TYPES.USER,
			exp: 0,
		})
		queryClient.setQueryData(accountKeys.user(1), {
			id: 1,
			username: 'user1',
			is_local_user: false,
			auth_provider: 'keycloak',
		})

		wrapper = await mountComponent()
		await flushPromises()

		expect(errors).toEqual([])
		expect(wrapper.text()).toContain('keycloak')
	})

	it('keeps edits made while a save is in flight', async () => {
		const {nameInput, release} = await startPendingSave()
		await nameInput.setValue('Newer')
		release()
		await flushPromises()

		expect((nameInput.element as HTMLInputElement).value).toBe('Newer')
		expect(wrapper?.find('.sticky-save button').exists()).toBe(true)
	})

	it('sends only what changed since the last save', async () => {
		const {nameInput, release} = await startPendingSave()
		await wrapper!.find('input[type="time"]').setValue('17:30')
		release()
		await flushPromises()

		await nameInput.trigger('keyup.enter')
		await flushPromises()

		expect(sdk.patchUserSettingsRead).toHaveBeenCalledTimes(2)
		expect(sdk.patchUserSettingsRead.mock.calls[1][0].body).toStrictEqual({frontend_settings: {default_due_time: '17:30'}})
	})

	it('ignores a submit while a save is in flight', async () => {
		const {nameInput, release} = await startPendingSave()
		await nameInput.setValue('Old')
		await nameInput.trigger('keyup.enter')
		await flushPromises()
		release()
		await flushPromises()

		expect(sdk.patchUserSettingsRead).toHaveBeenCalledOnce()
		expect((nameInput.element as HTMLInputElement).value).toBe('Old')
		expect(wrapper?.find('.sticky-save button').exists()).toBe(true)
	})
	it('saves the planner settings that changed, key by key', async () => {
		seedAccount()
		sdk.patchUserSettingsRead.mockResolvedValue({data: {}, response: {status: 200}})
		wrapper = await mountComponent()
		await flushPromises()

		const planner = wrapper.find('[data-cy=plannerSettings]')
		expect((planner.find('input[data-cy=plannerDayStart]').element as HTMLInputElement).value).toBe('08:00')
		expect(planner.find('[data-cy=plannerDaysToShow]').exists()).toBe(false)
		await planner.find('input[data-cy=plannerDayStart]').setValue('07:30')
		await planner.find('input[data-cy=plannerSlotMinutes]').setValue('15')
		await planner.find('select[data-cy=plannerWeekShape]').setValue('days')
		await planner.find('input[data-cy=plannerDaysToShow]').setValue('5')
		const showBusy = wrapper.findAllComponents(FormCheckbox).find(box => box.attributes('data-cy') === 'plannerShowBusy')!
		showBusy.vm.$emit('update:modelValue', true)
		await flushPromises()
		await wrapper.find('.sticky-save button').trigger('click')
		await flushPromises()

		expect(sdk.patchUserSettingsRead.mock.calls[0][0].body).toStrictEqual({
			frontend_settings: {
				planner: {
					day_start: '07:30',
					slot_minutes: 15,
					week_shape: 'days',
					days_to_show: 5,
					show_busy: true,
				},
			},
		})
	})

	it('holds back invalid planner values and keeps the working day in order', async () => {
		seedAccount()
		sdk.patchUserSettingsRead.mockResolvedValue({data: {}, response: {status: 200}})
		wrapper = await mountComponent()
		await flushPromises()
		const dayStart = wrapper.find('input[data-cy=plannerDayStart]')
		const dayEnd = wrapper.find('input[data-cy=plannerDayEnd]')
		const duration = wrapper.find('input[data-cy=plannerDefaultDuration]')

		// Half typed: left alone, but not saved.
		await dayStart.setValue('9')
		expect((dayStart.element as HTMLInputElement).value).toBe('9')
		expect(dayStart.attributes('aria-invalid')).toBe('true')
		expect(wrapper.find('.sticky-save button').attributes('disabled')).toBeDefined()
		await wrapper.find('input[type="text"]').trigger('keyup.enter')
		await flushPromises()
		expect(sdk.patchUserSettingsRead).not.toHaveBeenCalled()

		// A start after the end moves to the end once both are complete times.
		await dayStart.setValue('19:00')
		await flushPromises()
		expect((dayStart.element as HTMLInputElement).value).toBe('18:00')
		await dayEnd.setValue('06:00')
		await flushPromises()
		expect((dayEnd.element as HTMLInputElement).value).toBe('18:00')

		await duration.setValue('')
		expect(duration.attributes('aria-invalid')).toBe('true')
		expect(wrapper.find('.sticky-save button').attributes('disabled')).toBeDefined()
		await duration.setValue('45')
		expect(wrapper.find('.sticky-save button').attributes('disabled')).toBeUndefined()
		await wrapper.find('.sticky-save button').trigger('click')
		await flushPromises()

		expect(sdk.patchUserSettingsRead.mock.calls[0][0].body).toStrictEqual({
			frontend_settings: {planner: {day_start: '18:00', default_duration_minutes: 45}},
		})
	})

	it('saves the languages and the date order of quick add magic', async () => {
		seedAccount()
		sdk.patchUserSettingsRead.mockResolvedValue({data: {}, response: {status: 200}})
		wrapper = await mountComponent()
		await flushPromises()

		const languages = wrapper.find('[data-cy=quickAddLanguages]')
		const boxes = wrapper.findAllComponents(FormCheckbox).filter(box => languages.element.contains(box.element))
		const dateOrder = wrapper.find('select[data-cy=quickAddDateOrder]')
		const checked = () => boxes.map(box => box.props('modelValue'))

		// The interface is English and nothing is chosen yet.
		expect(boxes.map(box => box.props('label'))).toEqual(['Deutsch', 'English'])
		expect(checked()).toEqual([false, true])
		expect((dateOrder.element as HTMLSelectElement).value).toBe('monthFirst')

		boxes[0].vm.$emit('update:modelValue', true)
		await flushPromises()
		expect(checked()).toEqual([true, true])
		await dateOrder.setValue('dayFirst')
		await wrapper.find('.sticky-save button').trigger('click')
		await flushPromises()

		expect(sdk.patchUserSettingsRead.mock.calls[0][0].body).toStrictEqual({
			frontend_settings: {
				quick_add_magic_languages: ['de', 'en'],
				quick_add_magic_date_order: 'dayFirst',
			},
		})
	})

	it('hides the languages and the date order while quick add magic is off', async () => {
		seedAccount()
		wrapper = await mountComponent()
		await flushPromises()
		expect(wrapper.find('[data-cy=quickAddLanguages]').exists()).toBe(true)

		const modeSelect = wrapper.findAll('select').find(select => select.find('option[value="custom"]').exists())!
		await modeSelect.setValue('disabled')
		expect(wrapper.find('[data-cy=quickAddLanguages]').exists()).toBe(false)
		expect(wrapper.find('select[data-cy=quickAddDateOrder]').exists()).toBe(false)
	})

	it('maps the quick add magic characters and refuses a duplicate', async () => {
		seedAccount()
		sdk.patchUserSettingsRead.mockResolvedValue({data: {}, response: {status: 200}})
		wrapper = await mountComponent()
		await flushPromises()

		const modeSelect = wrapper.findAll('select').find(select => select.find('option[value="custom"]').exists())!
		await modeSelect.setValue('todoist')
		await modeSelect.setValue('custom')
		await flushPromises()

		// Starts from the characters of the mode chosen before.
		const characterSelects = wrapper.findAll('.quick-add-custom-prefixes select')
		expect(characterSelects.map(select => (select.element as HTMLSelectElement).value)).toEqual(['@', '#', '!', '+'])

		await characterSelects[1].setValue('@')
		expect(wrapper.find('.quick-add-custom-prefixes .help.is-danger').exists()).toBe(true)
		expect(wrapper.find('.sticky-save button').attributes('disabled')).toBeDefined()
		const nameInput = wrapper.find('input[type="text"]')
		await nameInput.trigger('keyup.enter')
		await flushPromises()
		expect(sdk.patchUserSettingsRead).not.toHaveBeenCalled()

		await characterSelects[1].setValue('/')
		expect(wrapper.find('.quick-add-custom-prefixes .help.is-danger').exists()).toBe(false)
		await nameInput.trigger('keyup.enter')
		await flushPromises()
		expect(sdk.patchUserSettingsRead.mock.calls[0][0].body).toStrictEqual({
			frontend_settings: {
				quick_add_magic_mode: 'custom',
				quick_add_magic_prefixes: {label: '@', project: '/', priority: '!', assignee: '+'},
			},
		})
	})
})

function seedAccount() {
	saveToken(`header.${btoa(JSON.stringify({id: 1, type: AUTH_TYPES.USER}))}.signature`, false)
	useAuthStore().setSession({
		id: 1,
		type: AUTH_TYPES.USER,
		exp: 0,
	})
	queryClient.setQueryData(accountKeys.user(1), {
		id: 1,
		username: 'user1',
		is_local_user: true,
		settings: {
			name: 'Old',
			frontend_settings: {sidebar_width: 376},
		},
	})
	sdk.userShow.mockResolvedValue({
		data: {
			id: 1,
			username: 'user1',
			is_local_user: true,
			settings: {name: 'Old'},
		},
	})
}

async function startPendingSave() {
	seedAccount()
	let release = () => {}
	sdk.patchUserSettingsRead.mockImplementation(() => new Promise(resolve => {
		release = () => resolve({
			data: {},
			response: {status: 200},
		})
	}))
	wrapper = await mountComponent()
	await flushPromises()

	const nameInput = wrapper.find('input[type="text"]')
	await nameInput.setValue('New')
	await nameInput.trigger('keyup.enter')
	await flushPromises()
	expect(sdk.patchUserSettingsRead).toHaveBeenCalledOnce()
	expect(sdk.patchUserSettingsRead.mock.calls[0][0].body).toStrictEqual({name: 'New'})
	return {
		nameInput,
		release: () => release(),
	}
}
