import {describe, it, expect, vi, beforeEach} from 'vitest'
import {mount} from '@vue/test-utils'
import {createI18n} from 'vue-i18n'

import type {Task} from '@/client/generated'
import Button from '@/components/input/Button.vue'
import {createTaskDraft} from '@/helpers/task'
import langEN from '@/i18n/lang/en.json'

const message = vi.hoisted(() => ({error: vi.fn(), success: vi.fn()}))
vi.mock('@/message', () => message)

const settings = vi.hoisted(() => ({
	week_start: 1,
	work_days: 0b0111110,
	keep_subtasks_on_repeat: false,
	timezone: 'Europe/Berlin',
	frontend_settings: {},
}))
vi.mock('@/stores/auth', () => ({useAuthStore: () => ({settings, info: {id: 1}})}))

import RepeatAfter from './RepeatAfter.vue'

function mountEditor(task: Partial<Task> = {}) {
	return mount(RepeatAfter, {
		props: {modelValue: createTaskDraft({id: 1, title: 'Task', ...task})},
		global: {
			plugins: [createI18n({legacy: false, locale: 'en', messages: {en: langEN}})],
			components: {XButton: Button},
		},
	})
}

function lastEmitted(wrapper: ReturnType<typeof mountEditor>): Task {
	const events = wrapper.emitted('update:modelValue')
	expect(events).toBeTruthy()
	return events!.at(-1)![0] as Task
}

function button(wrapper: ReturnType<typeof mountEditor>, text: string) {
	const found = wrapper.findAll('button').find(b => b.text() === text)
	expect(found, text).toBeTruthy()
	return found!
}

describe('RepeatAfter', () => {
	beforeEach(() => {
		message.error.mockClear()
		settings.work_days = 0b0111110
		settings.keep_subtasks_on_repeat = false
	})

	it('sets a workday repeat from its preset', async () => {
		const wrapper = mountEditor()
		await button(wrapper, 'Every workday').trigger('click')

		expect(lastEmitted(wrapper)).toMatchObject({
			repeat_unit: 'weekday',
			repeat_interval: 1,
			repeat_weekdays: 0,
			repeat_from_completion: false,
			repeat_after: 86400,
			repeat_mode: 0,
		})
	})

	it('sets a yearly repeat from its preset', async () => {
		const wrapper = mountEditor()
		await button(wrapper, 'Every year').trigger('click')

		expect(lastEmitted(wrapper)).toMatchObject({repeat_unit: 'year', repeat_interval: 1, repeat_after: 365 * 86400})
	})

	it('marks the preset that matches the task', () => {
		const wrapper = mountEditor({repeat_unit: 'month', repeat_interval: 1, repeat_mode: 1})
		expect(button(wrapper, 'Every month').attributes('aria-pressed')).toBe('true')
		expect(button(wrapper, 'Every day').attributes('aria-pressed')).toBe('false')
	})

	it('reads tasks that only carry the legacy fields', () => {
		const wrapper = mountEditor({repeat_after: 3 * 86400})
		expect((wrapper.find('#repeatInterval').element as HTMLInputElement).value).toBe('3')
		expect((wrapper.find('select').element as HTMLSelectElement).value).toBe('day')
	})

	it('shows the work week as chips, starting on the user\'s first weekday', () => {
		const wrapper = mountEditor({repeat_unit: 'weekday', repeat_interval: 1})
		const chips = wrapper.findAll('.weekday-chip')
		expect(chips).toHaveLength(7)
		expect(chips[0].attributes('aria-label')).toBe('Monday')
		expect(chips.map(chip => chip.attributes('aria-pressed'))).toEqual(['true', 'true', 'true', 'true', 'true', 'false', 'false'])
	})

	it('shows the creator\'s work week on someone else\'s task', () => {
		const wrapper = mountEditor({
			repeat_unit: 'weekday',
			repeat_interval: 1,
			// Sunday to Thursday
			repeat_work_days: 0b0011111,
			repeat_time_zone: 'Asia/Tokyo',
			created_by: {id: 2, username: 'bob', name: 'Bob'},
		})
		const chips = wrapper.findAll('.weekday-chip')
		expect(chips.map(chip => chip.attributes('aria-pressed'))).toEqual(['true', 'true', 'true', 'true', 'false', 'false', 'true'])
		expect(wrapper.text()).toContain('Use the work week of Bob')
	})

	it('calls the work week the user\'s own on their task', () => {
		const wrapper = mountEditor({repeat_unit: 'weekday', repeat_interval: 1, created_by: {id: 1, username: 'me'}})
		expect(wrapper.text()).toContain('Use my work week')
	})

	it('turns the work week into chosen days when a chip is toggled', async () => {
		const wrapper = mountEditor({repeat_unit: 'weekday', repeat_interval: 1})
		// Saturday
		await wrapper.findAll('.weekday-chip')[5].trigger('click')

		expect(lastEmitted(wrapper)).toMatchObject({repeat_unit: 'weekday', repeat_weekdays: 0b1111110})
	})

	it('keeps at least one day', async () => {
		const wrapper = mountEditor({repeat_unit: 'weekday', repeat_interval: 1, repeat_weekdays: 0b0000010})
		await wrapper.findAll('.weekday-chip')[0].trigger('click')

		expect(wrapper.emitted('update:modelValue')).toBeUndefined()
	})

	it('changes the interval and unit', async () => {
		const wrapper = mountEditor({repeat_unit: 'day', repeat_interval: 1})
		await wrapper.find('#repeatInterval').setValue('3')
		await wrapper.find('select').setValue('month')

		expect(lastEmitted(wrapper)).toMatchObject({repeat_unit: 'month', repeat_interval: 3, repeat_after: 90 * 86400, repeat_mode: 0})
	})

	it('rejects an interval below 1', async () => {
		const wrapper = mountEditor({repeat_unit: 'day', repeat_interval: 1})
		await wrapper.find('#repeatInterval').setValue('0')

		expect(wrapper.emitted('update:modelValue')).toBeUndefined()
		expect(message.error).toHaveBeenCalled()
	})

	it('repeats from the completion date', async () => {
		const wrapper = mountEditor({repeat_unit: 'week', repeat_interval: 1})
		await wrapper.find('.fancy-checkbox input[type="checkbox"]').setValue(true)

		expect(lastEmitted(wrapper)).toMatchObject({repeat_unit: 'week', repeat_from_completion: true, repeat_mode: 2})
	})

	it('does not start a repeat by ticking from completion alone', async () => {
		const wrapper = mountEditor()
		await wrapper.find('.fancy-checkbox input[type="checkbox"]').setValue(true)

		expect(wrapper.emitted('update:modelValue')).toBeUndefined()
	})

	describe('subtasks', () => {
		const reopenBox = (wrapper: ReturnType<typeof mountEditor>) => wrapper.find('[data-cy=repeatReopensSubtasks] input')

		it('only asks once the task repeats', () => {
			expect(reopenBox(mountEditor()).exists()).toBe(false)
		})

		it('reopens them by default', () => {
			const wrapper = mountEditor({repeat_unit: 'week', repeat_interval: 1})
			expect((reopenBox(wrapper).element as HTMLInputElement).checked).toBe(true)
		})

		it('follows the user\'s setting on a new task', () => {
			settings.keep_subtasks_on_repeat = true
			const wrapper = mountEditor({repeat_unit: 'week', repeat_interval: 1})
			expect((reopenBox(wrapper).element as HTMLInputElement).checked).toBe(false)
		})

		it('follows the creator\'s setting the server reports', () => {
			const wrapper = mountEditor({repeat_unit: 'week', repeat_interval: 1, repeat_subtasks_default: 'keep'})
			expect((reopenBox(wrapper).element as HTMLInputElement).checked).toBe(false)
		})

		it('shows the task\'s own choice over the default', () => {
			const wrapper = mountEditor({repeat_unit: 'week', repeat_interval: 1, repeat_subtasks: 'reopen', repeat_subtasks_default: 'keep'})
			expect((reopenBox(wrapper).element as HTMLInputElement).checked).toBe(true)
		})

		it('saves the choice on the task', async () => {
			const wrapper = mountEditor({repeat_unit: 'week', repeat_interval: 1})
			await reopenBox(wrapper).setValue(false)
			expect(lastEmitted(wrapper)).toMatchObject({repeat_subtasks: 'keep', repeat_unit: 'week'})
		})

		it('keeps the choice when the repeat changes', async () => {
			const wrapper = mountEditor({repeat_unit: 'week', repeat_interval: 1, repeat_subtasks: 'keep'})
			await button(wrapper, 'Every month').trigger('click')
			expect(lastEmitted(wrapper)).toMatchObject({repeat_subtasks: 'keep', repeat_unit: 'month'})
		})
	})

	it('previews the next occurrence', () => {
		const wrapper = mountEditor({
			repeat_unit: 'year',
			repeat_interval: 1,
			due_date: '2099-02-28T08:00:00Z',
		})
		expect(wrapper.find('.repeat-next').text()).toContain('2100')
	})

	it('asks for a date when there is none to repeat', () => {
		const wrapper = mountEditor({repeat_unit: 'day', repeat_interval: 1})
		expect(wrapper.find('.repeat-next').text()).toMatch(/^Set a due date/)
	})
})
