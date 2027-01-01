import {computed} from 'vue'
import {useI18n} from 'vue-i18n'

import {useUpdateFrontendSettingsMutation} from '@/client/queries/account'
import {
	useCreateTimeEntryMutation,
	useStopTimerMutation,
} from '@/client/queries/timeEntries'
import {useTimeTracking} from '@/composables/useTimeTracking'
import {resolveQuickTimers, type QuickTimer} from '@/helpers/quickTimers'
import {useAuthStore} from '@/stores/auth'

export interface TimerTarget {
	taskId?: number
	projectId?: number
	comment?: string
}

export function useTimerActions() {
	const createMutation = useCreateTimeEntryMutation()
	const stopMutation = useStopTimerMutation()
	const {activeTimer} = useTimeTracking()
	const isPending = computed(() => createMutation.isPending.value || stopMutation.isPending.value)

	function isRunning({taskId = 0, projectId = 0, comment = ''}: TimerTarget): boolean {
		const timer = activeTimer.value
		return timer !== null
			&& timer.task_id === taskId
			&& timer.project_id === projectId
			&& timer.comment === comment
	}

	// The server ends whatever timer is still running.
	function start({taskId = 0, projectId = 0, comment = ''}: TimerTarget) {
		if (isPending.value) return
		createMutation.mutate({
			comment,
			start_time: new Date().toISOString(),
			...(taskId > 0 ? {task_id: taskId} : {}),
			...(taskId === 0 && projectId > 0 ? {project_id: projectId} : {}),
		})
	}

	function stop() {
		if (isPending.value) return
		stopMutation.mutate(undefined)
	}

	function toggle(target: TimerTarget) {
		if (isRunning(target)) {
			stop()
		} else {
			start(target)
		}
	}

	return {
		isPending,
		isRunning,
		start,
		stop,
		toggle,
	}
}

export function useQuickTimers() {
	const {t} = useI18n({useScope: 'global'})
	const authStore = useAuthStore()
	const updateMutation = useUpdateFrontendSettingsMutation()

	const quickTimers = computed<QuickTimer[]>(() =>
		resolveQuickTimers(authStore.settings.frontend_settings.quick_timers) ?? [
			{
				title: t('timeTracking.quickTimers.defaults.code'),
				project_id: 0,
			},
			{
				title: t('timeTracking.quickTimers.defaults.read'),
				project_id: 0,
			},
		])

	async function saveQuickTimers(timers: QuickTimer[]) {
		const session = authStore.session
		if (!session) return
		await updateMutation.mutateAsync({
			id: session.id,
			type: session.type,
			frontendSettings: {quick_timers: timers},
		})
	}

	return {
		quickTimers,
		saveQuickTimers,
		isSaving: updateMutation.isPending,
	}
}
