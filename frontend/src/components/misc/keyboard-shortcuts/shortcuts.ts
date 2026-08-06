import type {RouteLocation} from 'vue-router'

import {isAppleDevice} from '@/helpers/isAppleDevice'

const ctrl = isAppleDevice() ? '⌘' : 'ctrl'
const reminderModifier = isAppleDevice() ? 'shift' : 'alt'
const deleteKey = isAppleDevice() ? 'backspace' : 'delete'

export interface Shortcut {
	title: string
	keys: string[]
	combination?: 'then'
}

export interface ShortcutGroup {
	title: string
	available?: (route: RouteLocation) => boolean
	shortcuts: Shortcut[]
}

export const KEYBOARD_SHORTCUTS: ShortcutGroup[] = [
	{
		title: 'keyboardShortcuts.general',
		shortcuts: [
			{
				title: 'keyboardShortcuts.toggleMenu',
				keys: [ctrl, 'e'],
			},
			{
				title: 'keyboardShortcuts.quickSearch',
				keys: [ctrl, 'k'],
			},
		],
	},
	{
		title: 'keyboardShortcuts.navigation.title',
		shortcuts: [
			{
				title: 'keyboardShortcuts.navigation.overview',
				keys: ['g', 'o'],
				combination: 'then',
			},
			{
				title: 'keyboardShortcuts.navigation.upcoming',
				keys: ['g', 'u'],
				combination: 'then',
			},
			{
				title: 'keyboardShortcuts.navigation.planner',
				keys: ['g', 'c'],
				combination: 'then',
			},
			{
				title: 'keyboardShortcuts.navigation.projects',
				keys: ['g', 'p'],
				combination: 'then',
			},
			{
				title: 'keyboardShortcuts.navigation.labels',
				keys: ['g', 'a'],
				combination: 'then',
			},
			{
				title: 'keyboardShortcuts.navigation.teams',
				keys: ['g', 'm'],
				combination: 'then',
			},
		],
	},
	{
		title: 'keyboardShortcuts.list.title',
		available: (route) => route.name === 'project.view',
		shortcuts: [
			{
				title: 'keyboardShortcuts.list.navigateDown',
				keys: ['j'],
			},
			{
				title: 'keyboardShortcuts.list.navigateUp',
				keys: ['k'],
			},
			{
				title: 'keyboardShortcuts.list.open',
				keys: ['enter'],
			},
		],
	},
	{
		title: 'project.kanban.title',
		available: (route) => route.name === 'project.view',
		shortcuts: [
			{
				title: 'keyboardShortcuts.task.done',
				keys: [ctrl, 'click'],
			},
		],
	},
	{
		title: 'keyboardShortcuts.project.title',
		available: (route) => (route.name as string)?.startsWith('project.'),
		shortcuts: [
			{
				title: 'keyboardShortcuts.project.switchToListView',
				keys: ['g', 'l'],
				combination: 'then',
			},
			{
				title: 'keyboardShortcuts.project.switchToGanttView',
				keys: ['g', 'g'],
				combination: 'then',
			},
			{
				title: 'keyboardShortcuts.project.switchToTableView',
				keys: ['g', 't'],
				combination: 'then',
			},
			{
				title: 'keyboardShortcuts.project.switchToKanbanView',
				keys: ['g', 'k'],
				combination: 'then',
			},
		],
	},
	{
		title: 'keyboardShortcuts.gantt.title',
		available: (route) => route.name === 'project.view',
		shortcuts: [
			{
				title: 'keyboardShortcuts.gantt.moveTaskLeft',
				keys: ['←'],
			},
			{
				title: 'keyboardShortcuts.gantt.moveTaskRight',
				keys: ['→'],
			},
			{
				title: 'keyboardShortcuts.gantt.expandTaskLeft',
				keys: ['shift', '←'],
			},
			{
				title: 'keyboardShortcuts.gantt.expandTaskRight',
				keys: ['shift', '→'],
			},
			{
				title: 'keyboardShortcuts.gantt.shrinkTaskLeft',
				keys: [ctrl, '←'],
			},
			{
				title: 'keyboardShortcuts.gantt.shrinkTaskRight',
				keys: [ctrl, '→'],
			},
		],
	},
	{
		title: 'keyboardShortcuts.planner.title',
		available: (route) => route.name === 'planner.index',
		shortcuts: [
			{
				title: 'keyboardShortcuts.planner.prevPeriod',
				keys: ['←'],
			},
			{
				title: 'keyboardShortcuts.planner.nextPeriod',
				keys: ['→'],
			},
			{
				title: 'keyboardShortcuts.planner.open',
				keys: ['enter'],
			},
			{
				title: 'keyboardShortcuts.planner.unfocus',
				keys: ['esc'],
			},
			{
				title: 'keyboardShortcuts.planner.sidebarPrev',
				keys: ['↑'],
			},
			{
				title: 'keyboardShortcuts.planner.sidebarNext',
				keys: ['↓'],
			},
			{
				title: 'keyboardShortcuts.planner.cursorMove',
				keys: ['↑ ↓ ← →'],
			},
			{
				title: 'keyboardShortcuts.planner.cursorGrow',
				keys: ['shift', '↓'],
			},
			{
				title: 'keyboardShortcuts.planner.cursorShrink',
				keys: ['shift', '↑'],
			},
			{
				title: 'keyboardShortcuts.planner.openAtCursor',
				keys: ['enter'],
			},
			{
				title: 'keyboardShortcuts.planner.createAtCursor',
				keys: ['a'],
			},
			{
				title: 'keyboardShortcuts.planner.insertAtCursor',
				keys: ['i'],
			},
			{
				title: 'keyboardShortcuts.planner.moveEarlier',
				keys: ['↑'],
			},
			{
				title: 'keyboardShortcuts.planner.moveLater',
				keys: ['↓'],
			},
			{
				title: 'keyboardShortcuts.planner.movePrevDay',
				keys: ['←'],
			},
			{
				title: 'keyboardShortcuts.planner.moveNextDay',
				keys: ['→'],
			},
			{
				title: 'keyboardShortcuts.planner.growStart',
				keys: ['shift', '↑'],
			},
			{
				title: 'keyboardShortcuts.planner.growEnd',
				keys: ['shift', '↓'],
			},
			{
				title: 'keyboardShortcuts.planner.shrinkStart',
				keys: [ctrl, '↑'],
			},
			{
				title: 'keyboardShortcuts.planner.shrinkEnd',
				keys: [ctrl, '↓'],
			},
			{
				title: 'keyboardShortcuts.planner.unschedule',
				keys: [deleteKey],
			},
		],
	},
	{
		title: 'keyboardShortcuts.task.title',
		available: (route) => route.name === 'task.detail',
		shortcuts: [
			{
				title: 'keyboardShortcuts.task.done',
				keys: ['t'],
			},
			{
				title: 'keyboardShortcuts.task.assign',
				keys: ['a'],
			},
			{
				title: 'keyboardShortcuts.task.labels',
				keys: ['l'],
			},
			{
				title: 'keyboardShortcuts.task.dueDate',
				keys: ['d'],
			},
			{
				title: 'keyboardShortcuts.task.attachment',
				keys: ['f'],
			},
			{
				title: 'keyboardShortcuts.task.related',
				keys: ['r'],
			},
			{
				title: 'keyboardShortcuts.task.move',
				keys: ['m'],
			},
			{
				title: 'keyboardShortcuts.task.color',
				keys: ['c'],
			},
			{
				title: 'keyboardShortcuts.task.reminder',
				keys: [reminderModifier, 'r'],
			},
			{
				title: 'keyboardShortcuts.task.description',
				keys: ['e'],
			},
			{
				title: 'keyboardShortcuts.task.priority',
				keys: ['p'],
			},
			{
				title: 'keyboardShortcuts.task.delete',
				keys: [deleteKey],
			},
			{
				title: 'keyboardShortcuts.task.favorite',
				keys: ['s'],
			},
			{
				title: 'keyboardShortcuts.task.openProject',
				keys: ['u'],
			},
			{
				title: 'keyboardShortcuts.task.save',
				keys: [ctrl, 's'],
			},
			{
				title: 'keyboardShortcuts.task.copyIdentifier',
				keys: ['.'],
			},
			{
				title: 'keyboardShortcuts.task.copyIdentifierAndTitle',
				keys: ['.', '.'],
				combination: 'then',
			},
			{
				title: 'keyboardShortcuts.task.copyIdentifierTitleAndUrl',
				keys: ['.', '.', '.'],
				combination: 'then',
			},
			{
				title: 'keyboardShortcuts.task.copyUrl',
				keys: [ctrl, '.'],
			},
		],
	},
] as const
