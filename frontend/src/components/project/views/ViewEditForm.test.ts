import {shallowMount} from '@vue/test-utils'
import {defineComponent} from 'vue'
import {describe, expect, it, vi} from 'vitest'

vi.mock('vue-i18n', async importOriginal => ({
	...await importOriginal<typeof import('vue-i18n')>(),
	useI18n: () => ({t: (key: string) => key}),
}))

const FilterEditorStub = defineComponent({
	name: 'FilterEditor',
	props: {modelValue: {type: String, default: ''}},
	emits: ['update:modelValue'],
	template: '<div />',
})

import ViewEditForm from './ViewEditForm.vue'
import type {ProjectView} from '@/client/generated'

function mountForm(modelValue: ProjectView = {
	id: 1,
	project_id: 1,
	title: 'List',
	view_kind: 'kanban',
	bucket_configuration_mode: 'filter',
	filter: {filter: 'labels = 1', filter_include_nulls: false},
	bucket_configuration: [{
		title: 'Bucket',
		filter: {filter: 'labels = 1', filter_include_nulls: false},
	}],
}) {
	return shallowMount(ViewEditForm, {
		props: {
			modelValue,
		},
		global: {
			stubs: {FilterEditor: FilterEditorStub},
			mocks: {$t: (key: string) => key},
			directives: {focus: () => {}},
		},
	})
}

describe('ViewEditForm', () => {
	it('preserves model sorting when saving', async () => {
		const modelValue: ProjectView = {
			id: 1,
			project_id: 1,
			title: 'List',
			view_kind: 'kanban',
			bucket_configuration_mode: 'filter',
			filter: {
				sort_by: ['done', 'id'],
				order_by: ['asc', 'desc'],
				filter: 'done = false',
				filter_include_nulls: true,
				s: '',
			},
			bucket_configuration: [{
				title: 'Bucket',
				filter: {
					sort_by: ['position'],
					order_by: ['desc'],
					filter: 'done = false',
					filter_include_nulls: false,
					s: '',
				},
			}],
		}
		const wrapper = mountForm(modelValue)

		await wrapper.find('form').trigger('submit')

		const emitted = wrapper.emitted('update:modelValue')
		const saved = emitted?.[emitted.length - 1]?.[0] as ProjectView
		expect(saved.filter).toMatchObject({
			sort_by: ['done', 'id'],
			order_by: ['asc', 'desc'],
		})
		expect(saved.bucket_configuration?.[0].filter).toMatchObject({
			sort_by: ['position'],
			order_by: ['desc'],
		})
	})

	it('does not save while focus moves to another control in the form', async () => {
		const wrapper = mountForm({
			id: 1,
			project_id: 1,
			title: 'Board',
			view_kind: 'kanban',
			bucket_configuration_mode: 'manual',
		})
		const manualMode = wrapper.find<HTMLInputElement>('input[value="manual"]')
		const filterMode = wrapper.find<HTMLInputElement>('input[value="filter"]')

		await manualMode.trigger('focusout', {relatedTarget: filterMode.element})

		expect(wrapper.emitted('update:modelValue')).toBeUndefined()
		await filterMode.trigger('click')
		expect(filterMode.element.checked).toBe(true)
		expect(wrapper.emitted('update:modelValue')).toBeUndefined()
	})

	it('saves when focus leaves the form without explicit save buttons', async () => {
		const wrapper = mountForm()

		await wrapper.find('form').trigger('focusout', {relatedTarget: document.body})

		expect(wrapper.emitted('update:modelValue')).toHaveLength(1)
	})
})

describe('ViewEditForm busy time', () => {
	const FormFieldStub = defineComponent({
		name: 'FormField',
		template: '<div><slot id="field" /></div>',
	})

	function mountPlannerForm(plannerShowBusy: boolean | null, viewKind: ProjectView['view_kind'] = 'planner') {
		return shallowMount(ViewEditForm, {
			props: {
				modelValue: {
					id: 4,
					project_id: 1,
					title: 'Planner',
					view_kind: viewKind,
					planner_show_busy: plannerShowBusy,
					filter: {filter: '', filter_include_nulls: false},
				},
			},
			global: {
				stubs: {FilterEditor: FilterEditorStub, FormField: FormFieldStub},
				mocks: {$t: (key: string) => key},
				directives: {focus: () => {}, tooltip: () => {}},
			},
		})
	}

	async function saved(wrapper: ReturnType<typeof mountPlannerForm>) {
		await wrapper.find('form').trigger('submit')
		const emitted = wrapper.emitted('update:modelValue')
		return emitted?.[emitted.length - 1]?.[0] as ProjectView
	}

	it.each([
		[null, 'default'],
		[true, 'on'],
		[false, 'off'],
	] as const)('shows %s as %s', (stored, option) => {
		const select = mountPlannerForm(stored).findAll('select').find(s => s.find('option[value="default"]').exists())!
		expect((select.element as HTMLSelectElement).value).toBe(option)
	})

	it.each([
		['default', null],
		['on', true],
		['off', false],
	] as const)('saves %s as %s', async (option, expected) => {
		const wrapper = mountPlannerForm(expected === null ? true : null)
		const select = wrapper.findAll('select').find(s => s.find('option[value="default"]').exists())!
		await select.setValue(option)

		expect((await saved(wrapper)).planner_show_busy).toBe(expected)
	})

	it('offers busy time on planner views only', () => {
		const selects = mountPlannerForm(null, 'list').findAll('select')
		expect(selects.some(s => s.find('option[value="default"]').exists())).toBe(false)
	})
})
