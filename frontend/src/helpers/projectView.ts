import type {ProjectView} from '@/client/generated'
import {DEFAULT_PROJECT_VIEW_SETTINGS, type DefaultProjectViewKind} from '@/constants/projectView'
import {i18n} from '@/i18n'

export type ProjectViewSettings = Record<number, number>

const SETTINGS_KEY_PROJECT_VIEW = 'projectView'

export function getDefaultProjectView(views: readonly ProjectView[], preferredKind: DefaultProjectViewKind | undefined) {
	return (preferredKind !== DEFAULT_PROJECT_VIEW_SETTINGS.FIRST
		? views.find(view => view.view_kind === preferredKind)
		: undefined) ?? views[0]
}

export function getProjectViewTitle(view: ProjectView) {
	switch (view.title) {
		case 'List':
			return i18n.global.t('project.list.title')
		case 'Gantt':
			return i18n.global.t('project.gantt.title')
		case 'Table':
			return i18n.global.t('project.table.title')
		case 'Kanban':
			return i18n.global.t('project.kanban.title')
		case 'Planner':
			return i18n.global.t('project.planner.title')
	}

	return view.title ?? ''
}

/**
 * Save the current project view to local storage
 */
export function saveProjectView(projectId: number, viewId: number) {
	if (!projectId || !viewId) {
		return
	}

	// We use local storage and not the store here to make it persistent across reloads.
	const savedProjectView = localStorage.getItem(SETTINGS_KEY_PROJECT_VIEW)
	let savedProjectViewSettings: ProjectViewSettings | false = false
	if (savedProjectView !== null) {
		savedProjectViewSettings = JSON.parse(savedProjectView) as ProjectViewSettings
	}

	let projectViewSettings: ProjectViewSettings = {}
	if (savedProjectViewSettings) {
		projectViewSettings = savedProjectViewSettings
	}

	projectViewSettings[projectId] = viewId
	localStorage.setItem(SETTINGS_KEY_PROJECT_VIEW, JSON.stringify(projectViewSettings))
}

export function getProjectViewId(projectId: number): number {
	const projectViewSettingsString = localStorage.getItem(SETTINGS_KEY_PROJECT_VIEW)
	if (!projectViewSettingsString) {
		return 0
	}

	const projectViewSettings = JSON.parse(projectViewSettingsString) as ProjectViewSettings
	if (isNaN(projectViewSettings[projectId])) {
		return 0
	}
	return projectViewSettings[projectId]
}
