import {describe, it, expect, vi} from 'vitest'
import {shallowMount} from '@vue/test-utils'
import {createI18n} from 'vue-i18n'

import {normalizeTask, type TaskResponse} from '@/client/queries/tasks'
import {TASK_REPEAT_MODES} from '@/types/IRepeatMode'
import langEN from '@/i18n/lang/en.json'

vi.mock('@/composables/useProjects', () => ({useProjects: () => ({projects: {}})}))

import SingleTaskInlineReadonly from './SingleTaskInlineReadonly.vue'

function mountTask(task: Partial<TaskResponse>) {
	return shallowMount(SingleTaskInlineReadonly, {
		props: {task: normalizeTask({id: 1, title: 'Pay the rent', ...task})},
		global: {
			plugins: [createI18n({legacy: false, locale: 'en', messages: {en: langEN}})],
			directives: {tooltip: () => {}},
			stubs: {Icon: {props: ['icon'], template: '<i :data-icon="icon" />'}},
		},
	})
}

describe('SingleTaskInlineReadonly', () => {
	it.each([
		['every month', {repeat_after: 0, repeat_mode: TASK_REPEAT_MODES.REPEAT_MODE_MONTH}, true],
		['every day', {repeat_after: 86400, repeat_mode: TASK_REPEAT_MODES.REPEAT_MODE_DEFAULT}, true],
		['never', {repeat_after: 0, repeat_mode: TASK_REPEAT_MODES.REPEAT_MODE_DEFAULT}, false],
	])('shows the repeat icon only for a task that repeats (%s)', (_, repeat, shown) => {
		expect(mountTask(repeat).find('[data-icon="history"]').exists()).toBe(shown)
	})
})
