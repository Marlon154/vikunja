import {computed} from 'vue'
import dayjs from 'dayjs'

import {useGlobalNow} from '@/composables/useGlobalNow'
import {hasTimeOfDay} from '@/helpers/taskDates'
import {formatDate} from '@/helpers/time/formatDate'
import {usePlannerTimeFormatter} from './usePlannerTimeFormatter'

/** "Thu 09:00", or "Thu" for a date which names a day. A day a week or more away gets its date. */
export function usePlannedDayFormatter() {
	const {now} = useGlobalNow()
	const formatTime = usePlannerTimeFormatter()
	return computed(() => (date: Date) => {
		const days = dayjs(date).startOf('day').diff(dayjs(now.value).startOf('day'), 'day')
		const day = formatDate(date, Math.abs(days) < 7 ? 'ddd' : 'll')
		return hasTimeOfDay(date) ? `${day} ${formatTime.value(date)}` : day
	})
}
