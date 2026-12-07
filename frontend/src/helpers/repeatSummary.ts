import {formatDate} from '@/helpers/time/formatDate'
import {REPEAT_UNITS, taskRepeat, weekdaysInOrder, type RepeatFields} from '@/helpers/repeat'

// 2024-01-07 was a Sunday, so day n of that week is weekday n.
export function weekdayName(day: number, format: 'dd' | 'ddd' | 'dddd' = 'ddd'): string {
	return formatDate(new Date(2024, 0, 7 + day), format)
}

type Translate = (key: string, named: Record<string, unknown>, plural?: number) => string

/**
 * Describes a task's repeat, e.g. "Every workday" or "Every 2 weeks on Mon, Thu".
 * Empty if the task does not repeat.
 */
export function repeatSummary(task: RepeatFields, t: Translate, weekStart = 1): string {
	const repeat = taskRepeat(task)
	const count = Math.max(repeat.interval, 1)

	let interval: string
	switch (repeat.unit) {
		case REPEAT_UNITS.None:
			return ''
		case REPEAT_UNITS.Weekday:
			interval = repeat.weekdays === 0
				? t('task.repeat.summary.workdays', {count}, count)
				: t('task.repeat.summary.weekdays', {
					count,
					days: weekdaysInOrder(repeat.weekdays, weekStart).map(day => weekdayName(day)).join(', '),
				}, count)
			break
		default:
			interval = t(`task.repeat.summary.${repeat.unit}s`, {count}, count)
	}

	return repeat.fromCompletion
		? t('task.repeat.summary.fromCurrentDate', {interval})
		: interval
}
