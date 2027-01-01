<template>
	<div
		v-if="isAvailable"
		v-cy="'projectQuickTimers'"
		class="project-quick-timers"
		role="group"
		:aria-label="$t('timeTracking.quickTimers.title')"
	>
		<div
			ref="inlineEl"
			class="project-quick-timers__inline"
		>
			<QuickTimerButton
				v-for="timer in timers"
				:key="timer.title"
				:title="timer.title"
				:project-id="projectId"
			/>
		</div>
		<Dropdown>
			<template #trigger="{toggleOpen, open}">
				<XButton
					v-tooltip="$t('task.detail.actions.timeTracking')"
					v-cy="'projectTimerMenu'"
					class="project-quick-timers__menu"
					variant="secondary"
					icon="stopwatch"
					:aria-label="$t('task.detail.actions.timeTracking')"
					:aria-expanded="open"
					@click="toggleOpen"
				/>
			</template>
			<template #default="{close}">
				<DropdownItem
					v-for="item in menuItems"
					:key="item.comment"
					v-cy="'projectTimerMenuItem'"
					:icon="item.running ? 'stop' : 'play'"
					@click="() => { toggle(item); close() }"
				>
					{{ item.label }}
				</DropdownItem>
				<hr class="dropdown-divider">
				<DropdownItem
					v-cy="'editQuickTimers'"
					icon="pen"
					@click="() => { editorOpen = true; close() }"
				>
					{{ $t('timeTracking.quickTimers.edit') }}
				</DropdownItem>
			</template>
		</Dropdown>
		<QuickTimersEditor
			v-if="editorOpen"
			@close="editorOpen = false"
		/>
	</div>
</template>

<script setup lang="ts">
import {computed, nextTick, onMounted, ref, watch} from 'vue'
import {useResizeObserver} from '@vueuse/core'
import {useI18n} from 'vue-i18n'

import Dropdown from '@/components/misc/Dropdown.vue'
import DropdownItem from '@/components/misc/DropdownItem.vue'
import QuickTimerButton from '@/components/time-tracking/QuickTimerButton.vue'
import QuickTimersEditor from '@/components/time-tracking/QuickTimersEditor.vue'

import {useQuickTimers, useTimerActions} from '@/composables/useQuickTimers'
import {useTimeTracking} from '@/composables/useTimeTracking'
import {quickTimersForProject} from '@/helpers/quickTimers'

const props = defineProps<{
	projectId: number
}>()

const {t} = useI18n({useScope: 'global'})
const {isAvailable} = useTimeTracking()
const {quickTimers} = useQuickTimers()
const {isRunning, toggle} = useTimerActions()

const editorOpen = ref(false)
const timers = computed(() => quickTimersForProject(quickTimers.value, props.projectId))
const menuItems = computed(() => ['', ...timers.value.map(({title}) => title)].map(comment => {
	const target = {
		projectId: props.projectId,
		comment,
	}
	const running = isRunning(target)
	return {
		...target,
		running,
		label: comment || t(running ? 'timeTracking.stop' : 'timeTracking.form.startTimer'),
	}
}))

// Buttons that don't fit wrap out of the one-line box. Hidden, not clipped, so they can't take focus;
// the menu has all of them.
const inlineEl = ref<HTMLElement | null>(null)
function hideOverflowing() {
	const container = inlineEl.value
	if (container === null) return
	const buttons = Array.from(container.children) as HTMLElement[]
	const firstLine = buttons[0]?.offsetTop
	for (const button of buttons) {
		const fits = button.offsetTop === firstLine && button.scrollWidth <= container.clientWidth
		button.style.visibility = fits ? '' : 'hidden'
	}
}
useResizeObserver(inlineEl, hideOverflowing)
onMounted(hideOverflowing)
watch(timers, () => nextTick(hideOverflowing))
</script>

<style lang="scss" scoped>
.project-quick-timers {
	flex: 1 1 0;
	display: flex;
	justify-content: flex-end;
	gap: .5rem;
}

// As high as the buttons beside it, so only the target grows.
.project-quick-timers__menu {
	position: relative;

	@media (pointer: coarse) {
		&::before {
			content: '';
			position: absolute;
			inset-block-start: 50%;
			inset-inline-start: 50%;
			block-size: 44px;
			inline-size: 44px;
			transform: translate(-50%, -50%);
		}
	}
}

.project-quick-timers__inline {
	flex: 1 1 0;
	min-inline-size: 0;
	// Otherwise the widest button counts as the minimum and pushes the other controls out.
	contain: inline-size;
	display: flex;
	flex-wrap: wrap;
	justify-content: flex-end;
	gap: .5rem;
	block-size: $button-height;

	@media screen and (max-width: $tablet) {
		display: none;
	}
}
</style>
