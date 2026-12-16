<template>
	<button
		v-if="part === 'head'"
		type="button"
		class="folded-day folded-head"
		:class="{'is-hovered': isHovered}"
		:data-folded-day="dayKey"
		:aria-label="label"
		:title="label"
		v-on="hoverListeners"
		@click="emit('open')"
	>
		<span class="folded-name">{{ formatDate(day, 'dd') }}</span>
		<span
			v-if="count > 0"
			class="folded-count"
		>{{ count }}</span>
	</button>
	<div
		v-else
		class="folded-day"
		:class="[`folded-${part}`, {'is-hovered': isHovered}]"
		:data-folded-day="dayKey"
		:title="label"
		aria-hidden="true"
		v-on="hoverListeners"
		@click="emit('open')"
	>
		<template v-if="part === 'all-day'">
			<span
				v-for="item in allDayItems"
				:key="item.task.id"
				class="folded-bar"
				:class="{'is-ghost': item.isGhost || access.isBusy(item.task)}"
				:style="{backgroundColor: taskColor(item.task)}"
			/>
		</template>
		<template v-else>
			<span
				v-for="block in blocks"
				:key="block.occurrence.key"
				class="folded-bar"
				:class="{'is-ghost': block.occurrence.isGhost || access.isBusy(block.occurrence.task)}"
				:style="barStyle(block)"
			/>
		</template>
	</div>
</template>

<script setup lang="ts">
// One part of a day folded into a strip, which spans the grid's header, all-day row and body. The
// header is the strip's button; the other parts only repeat its click for a pointer, so they stay
// out of the tab order and the accessibility tree.
import {computed, inject} from 'vue'
import {useI18n} from 'vue-i18n'

import type {TaskResponse} from '@/client/queries/tasks'
import {useProjects} from '@/composables/useProjects'
import {formatDate} from '@/helpers/time/formatDate'
import type {AllDayItem, TimedBlock} from '../helpers/dayLayout'
import {plannerTaskColor} from '../helpers/taskColor'
import {PLANNER_FOLD_HOVER, PLANNER_PLACEMENT} from '../helpers/types'
import {usePlannerAccess} from '../helpers/usePlannerAccess'

const props = defineProps<{
	part: 'head' | 'all-day' | 'body'
	day: Date
	dayKey: string
	blocks: TimedBlock[]
	allDayItems: AllDayItem[]
	pxPerMinute: number
	slotMinutes: number
}>()

const emit = defineEmits<{
	open: []
}>()

const {t} = useI18n({useScope: 'global'})
const projectList = useProjects()
const foldHover = inject(PLANNER_FOLD_HOVER, null)
const placement = inject(PLANNER_PLACEMENT, null)
const access = usePlannerAccess()

const count = computed(() => props.blocks.length + props.allDayItems.length)
const label = computed(() => t(
	'planner.fold.open',
	{
		day: formatDate(props.day, 'dddd'),
		count: count.value,
	},
	count.value,
))
const isHovered = computed(() => foldHover?.hovered.value === props.dayKey)

function taskColor(task: TaskResponse): string {
	return plannerTaskColor(task.hex_color, projectList.projects[task.project_id]?.hex_color)
}

// On the same scale as the day columns, and as tall as their blocks are drawn.
function barStyle(block: TimedBlock) {
	const cols = Math.max(block.cols, 1)
	return {
		top: `${block.topMinutes * props.pxPerMinute}px`,
		height: `${Math.max(block.durationMinutes, props.slotMinutes) * props.pxPerMinute}px`,
		insetInlineStart: cols === 1
			? 'calc(50% - 2px)'
			: `calc(3px + (100% - 10px) * ${block.col / (cols - 1)})`,
		backgroundColor: taskColor(block.occurrence.task),
	}
}

// Whether the pointer went to another part of this same strip.
function staysOnStrip(related: EventTarget | null): boolean {
	return (related as HTMLElement | null)?.closest?.<HTMLElement>('[data-folded-day]')?.dataset.foldedDay === props.dayKey
}

// A native drag (a sidebar row, an all-day chip) and a task picked for placing, held over by a
// mouse, open the day after a moment. Block drags report themselves, see CalendarBlock. The strip
// does not take drops: the day opens first and takes it.
const hoverListeners = {
	dragenter: () => foldHover?.hover(props.dayKey),
	dragover: () => foldHover?.hover(props.dayKey),
	dragleave: (event: DragEvent) => {
		if (!staysOnStrip(event.relatedTarget)) {
			foldHover?.hover(null)
		}
	},
	pointermove: (event: PointerEvent) => {
		if (placement?.picked.value && event.pointerType === 'mouse') {
			foldHover?.hover(props.dayKey)
		}
	},
	pointerleave: (event: PointerEvent) => {
		if (placement?.picked.value && !staysOnStrip(event.relatedTarget)) {
			foldHover?.hover(null)
		}
	},
}
</script>

<style lang="scss" scoped>
// About the width of the two letters in the header.
$strip-width: 30px;

.folded-day {
	position: relative;
	flex: 0 0 $strip-width;
	inline-size: $strip-width;
	min-inline-size: 0;
	padding: 0;
	border: 0;
	border-inline-start: 1px solid var(--grey-200);
	border-radius: 0;
	background-color: var(--grey-100);
	color: var(--grey-500);
	font: inherit;
	cursor: pointer;
	transition: background-color $transition;

	&:hover,
	&.is-hovered {
		background-color: var(--grey-200);
	}
}

.folded-head {
	display: flex;
	flex-direction: column;
	align-items: center;
	justify-content: flex-start;
	gap: .2rem;
	padding-block: .3rem;

	&:focus-visible {
		outline: 2px solid var(--primary);
		outline-offset: -2px;
	}
}

.folded-name {
	font-size: .75rem;
	font-weight: 600;
	line-height: 1.2;
	text-transform: uppercase;
}

.folded-count {
	min-inline-size: 1.1rem;
	padding: 0 .25rem;
	border-radius: 1rem;
	background: var(--primary);
	color: var(--white);
	font-size: .65rem;
	font-weight: 700;
	line-height: 1.1rem;
	text-align: center;
}

.folded-all-day {
	display: flex;
	flex-wrap: wrap;
	align-content: flex-start;
	justify-content: center;
	gap: 2px;
	padding: 4px 2px;
	overflow: hidden;

	.folded-bar {
		inline-size: 4px;
		block-size: 12px;
	}
}

.folded-body {
	background-image: repeating-linear-gradient(
		-45deg,
		transparent 0,
		transparent 6px,
		var(--grey-200) 6px,
		var(--grey-200) 7px
	);

	.folded-bar {
		position: absolute;
		inline-size: 4px;
	}
}

.folded-bar {
	display: block;
	border-radius: 2px;
	pointer-events: none;

	&.is-ghost {
		opacity: .5;
	}
}
</style>
