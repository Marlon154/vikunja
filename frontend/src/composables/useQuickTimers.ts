import {computed, ref} from 'vue'
import {useMutation, type MutationOptions} from '@tanstack/vue-query'
import {useI18n} from 'vue-i18n'

import {useUpdateFrontendSettingsMutation} from '@/client/queries/account'
import {
	createTimeEntryMutationOptions,
	stopTimerMutationOptions,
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
	const isSending = ref(false)

	// The mutation stays pending while the lists reload, but its button already shows the new state by then.
	function trackSending<TData, TInput, TContext>(
		{mutationFn, ...options}: MutationOptions<TData, Error, TInput, TContext>,
	): MutationOptions<TData, Error, TInput, TContext> {
		return {
			...options,
			mutationFn: async (input, context) => {
				isSending.value = true
				try {
					return await mutationFn!(input, context)
				} finally {
					isSending.value = false
				}
			},
		}
	}

	const createMutation = useMutation(trackSending(createTimeEntryMutationOptions()))
	const stopMutation = useMutation(trackSending(stopTimerMutationOptions()))
	const {activeTimer} = useTimeTracking()

	function isRunning({taskId = 0, projectId = 0, comment = ''}: TimerTarget): boolean {
		const timer = activeTimer.value
		return timer !== null
			&& timer.task_id === taskId
			&& timer.project_id === projectId
			&& timer.comment === comment
	}

	// The server ends whatever timer is still running.
	function start({taskId = 0, projectId = 0, comment = ''}: TimerTarget) {
		if (isSending.value) return
		createMutation.mutate({
			comment,
			start_time: new Date().toISOString(),
			...(taskId > 0 ? {task_id: taskId} : {}),
			...(taskId === 0 && projectId > 0 ? {project_id: projectId} : {}),
		})
	}

	function stop() {
		if (isSending.value) return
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
