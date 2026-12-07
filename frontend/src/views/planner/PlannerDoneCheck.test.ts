import {describe, it, expect, vi, beforeEach} from 'vitest'
import {h} from 'vue'
import {mount} from '@vue/test-utils'
import {createI18n} from 'vue-i18n'

// The task helpers reach the app's i18n setup through @/message; keep it out.
vi.mock('@/message', () => ({error: vi.fn(), success: vi.fn()}))

import {normalizeTask, type TaskResponse} from '@/client/queries/tasks'
import langEN from '@/i18n/lang/en.json'
import PlannerDoneCheck from './PlannerDoneCheck.vue'
import {PLANNER_QUICK_DONE} from './helpers/types'

const toggle = vi.fn()
// Stand-ins for the block, chip or row the check sits on.
const parent = {
	onClick: vi.fn(),
	onPointerdown: vi.fn(),
	onKeydown: vi.fn(),
	onDblclick: vi.fn(),
}

function mountCheck(task: TaskResponse) {
	return mount({render: () => h('div', parent, [h(PlannerDoneCheck, {task})])}, {
		attachTo: document.body,
		global: {
			plugins: [createI18n({legacy: false, locale: 'en', messages: {en: langEN}})],
			provide: {[PLANNER_QUICK_DONE as symbol]: {toggle, isLeaving: () => false}},
		},
	})
}

const open = normalizeTask({id: 1, title: 'Write planner spec', done: false})

describe('PlannerDoneCheck', () => {
	beforeEach(() => {
		toggle.mockReset()
		Object.values(parent).forEach(handler => handler.mockReset())
	})

	it('toggles its task without opening it', async () => {
		const wrapper = mountCheck(open)
		const check = wrapper.get('button')

		expect(check.attributes('aria-label')).toBe('Mark \'Write planner spec\' as done')
		await check.trigger('click')

		expect(toggle).toHaveBeenCalledWith(open)
		expect(parent.onClick).not.toHaveBeenCalled()
	})

	it('never starts a drag or a create gesture on the item underneath', async () => {
		const check = mountCheck(open).get('button')

		await check.trigger('pointerdown')
		await check.trigger('dblclick')

		expect(parent.onPointerdown).not.toHaveBeenCalled()
		expect(parent.onDblclick).not.toHaveBeenCalled()
	})

	it('keeps Enter and Space for itself instead of opening the task', async () => {
		const check = mountCheck(open).get('button')

		await check.trigger('keydown', {key: 'Enter'})
		await check.trigger('keydown', {key: ' '})

		expect(parent.onKeydown).not.toHaveBeenCalled()
	})

	it('shows a done task as checked and offers to re-open it', () => {
		const check = mountCheck({...open, done: true}).get('button')

		expect(check.classes()).toContain('is-checked')
		expect(check.attributes('aria-label')).toBe('Mark as undone')
	})
})
