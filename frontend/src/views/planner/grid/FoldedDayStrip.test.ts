import {describe, it, expect, vi, beforeEach} from 'vitest'
import {ref} from 'vue'
import {mount} from '@vue/test-utils'
import {createI18n} from 'vue-i18n'
import dayjs from 'dayjs'

vi.mock('@/composables/useProjects', () => ({useProjects: () => ({projects: {}})}))
vi.mock('@/helpers/time/formatDate', () => ({
	formatDate: (date: Date, format: string) => dayjs(date).format(format),
}))

import type {TaskResponse} from '@/client/queries/tasks'
import langEN from '@/i18n/lang/en.json'
import FoldedDayStrip from './FoldedDayStrip.vue'
import type {AllDayItem, TimedBlock} from '../helpers/dayLayout'
import {PLANNER_FOLD_HOVER, PLANNER_PLACEMENT} from '../helpers/types'

const saturday = new Date('2026-12-19T00:00:00')
const hover = vi.fn()
const picked = ref<TaskResponse | null>(null)

function task(id: number, hexColor = ''): TaskResponse {
	return {
		id,
		title: `Task ${id}`,
		hex_color: hexColor,
		project_id: 1,
	} as TaskResponse
}

function block(id: number, topMinutes: number, durationMinutes: number, col = 0, cols = 1): TimedBlock {
	return {
		occurrence: {
			key: String(id),
			task: task(id, 'ff0000'),
			start: saturday,
			end: saturday,
			isGhost: false,
		},
		col,
		cols,
		topMinutes,
		durationMinutes,
	}
}

function mountStrip(
	part: 'head' | 'all-day' | 'body',
	blocks: TimedBlock[] = [],
	allDayItems: AllDayItem[] = [],
) {
	return mount(FoldedDayStrip, {
		props: {
			part,
			day: saturday,
			dayKey: '2026-12-19',
			blocks,
			allDayItems,
			pxPerMinute: 1,
			slotMinutes: 30,
		},
		global: {
			plugins: [createI18n({
				legacy: false,
				locale: 'en',
				messages: {en: langEN},
			})],
			provide: {
				[PLANNER_FOLD_HOVER as symbol]: {
					hovered: ref(null),
					hover,
				},
				[PLANNER_PLACEMENT as symbol]: {picked},
			},
		},
	})
}

describe('FoldedDayStrip', () => {
	beforeEach(() => {
		hover.mockReset()
		picked.value = null
	})

	it('is a button that names its day and what is planned on it', async () => {
		const empty = mountStrip('head').get('button')
		expect(empty.attributes('aria-label')).toBe('Open Saturday, nothing planned')
		expect(empty.find('.folded-count').exists()).toBe(false)

		const busy = mountStrip('head', [block(1, 600, 60)], [{
			task: task(2),
			isGhost: false,
		}])
		expect(busy.get('button').attributes('aria-label')).toBe('Open Saturday, 2 tasks')
		expect(busy.get('.folded-count').text()).toBe('2')
		expect(busy.get('.folded-name').text()).toBe('Sa')

		await busy.get('button').trigger('click')
		expect(busy.emitted('open')).toHaveLength(1)
	})

	it('draws a bar per timed task on the scale of the grid', () => {
		const bars = mountStrip('body', [block(1, 600, 90), block(2, 720, 10)]).findAll('.folded-bar')
		expect(bars).toHaveLength(2)
		expect(bars[0].attributes('style')).toContain('top: 600px')
		expect(bars[0].attributes('style')).toContain('height: 90px')
		// As tall as the shortest block the grid draws.
		expect(bars[1].attributes('style')).toContain('height: 30px')
	})

	it('keeps its other parts out of the accessibility tree', async () => {
		const body = mountStrip('body')
		expect(body.attributes('aria-hidden')).toBe('true')
		await body.trigger('click')
		expect(body.emitted('open')).toHaveLength(1)
	})

	it('reports a native drag over it and away from it', async () => {
		const strip = mountStrip('body')
		await strip.trigger('dragover')
		expect(hover).toHaveBeenLastCalledWith('2026-12-19')
		await strip.trigger('dragleave', {relatedTarget: document.body})
		expect(hover).toHaveBeenLastCalledWith(null)
	})

	it('reports a mouse over it only while a task is picked', async () => {
		const strip = mountStrip('body')
		await strip.trigger('pointermove', {pointerType: 'mouse'})
		expect(hover).not.toHaveBeenCalled()

		picked.value = task(3)
		await strip.trigger('pointermove', {pointerType: 'mouse'})
		expect(hover).toHaveBeenLastCalledWith('2026-12-19')
	})
})
