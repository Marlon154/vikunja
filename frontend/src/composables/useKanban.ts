import {computed, ref, toValue, watch, type MaybeRefOrGetter} from 'vue'
import {useQuery} from '@tanstack/vue-query'
import {klona} from 'klona/lite'
import {kanbanQuery, type BucketResponse} from '@/client/queries/kanban'
import {groupBuckets} from '@/helpers/kanbanSubtasks'
import type {TaskFilterParams} from '@/client/queries/tasks'

export function useKanban(
	project: MaybeRefOrGetter<number>,
	view: MaybeRefOrGetter<number>,
	params: MaybeRefOrGetter<TaskFilterParams>,
) {
	const query = useQuery(computed(() => kanbanQuery(toValue(project), toValue(view), toValue(params))))
	const dragBuckets = ref<BucketResponse[] | null>(null)
	const grouped = computed(() => groupBuckets(query.data.value?.buckets ?? []))
	const buckets = computed(() => dragBuckets.value ?? grouped.value)
	function startDrag() { dragBuckets.value = klona(grouped.value) }
	function endDrag() { dragBuckets.value = null }
	watch([() => toValue(project), () => toValue(view), () => toValue(params)], endDrag)
	return {...query, buckets, dragBuckets, startDrag, endDrag}
}
