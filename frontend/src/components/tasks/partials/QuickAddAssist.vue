<template>
	<div
		v-if="highlight && field && prefixes"
		ref="backdrop"
		class="quick-add-highlights"
		aria-hidden="true"
		:style="backdropStyle"
	>
		<!-- eslint-disable vue/singleline-html-element-content-newline -- white-space is significant here -->
		<span
			v-for="segment in segments"
			:key="segment.from"
			:class="segment.kind ? ['quick-add-token', `is-${segment.kind}`] : undefined"
		>{{ segment.text }}</span>
		<!-- Lets a trailing newline take up its line, like it does in the field. -->
		<span>&#8203;</span>
		<!-- eslint-enable vue/singleline-html-element-content-newline -->
	</div>
	<div
		ref="popover"
		popover="manual"
		class="quick-add-suggestions"
		:class="{'is-open': isOpen}"
		:style="popoverStyle"
		@mousedown.prevent
	>
		<div class="quick-add-suggestions__header">
			<span>{{ heading }}</span>
			<q
				v-if="token && token.query && !isPassive"
				class="quick-add-suggestions__query"
			>{{ token.query }}</q>
		</div>
		<ul
			:id="listId"
			role="listbox"
			class="quick-add-suggestions__list"
			:aria-label="heading"
		>
			<li
				v-for="(item, index) in items"
				:id="optionId(index)"
				:key="item.key"
				role="option"
				class="quick-add-suggestion"
				:class="{
					'is-selected': index === selectedIndex && !item.disabled,
					'is-disabled': item.disabled,
				}"
				:aria-selected="index === selectedIndex && !item.disabled"
				:aria-disabled="item.disabled || undefined"
				@click="select(index)"
				@mousemove="hover(index)"
			>
				<span
					v-if="kind === 'priority'"
					class="quick-add-suggestion__number"
				>{{ item.path }}</span>
				<span
					v-if="item.color"
					class="quick-add-suggestion__dot"
					:style="{backgroundColor: item.color}"
				/>
				<UserAvatar
					v-if="item.user"
					:user="item.user"
					:size="20"
				/>
				<span
					v-if="item.isCreate"
					class="quick-add-suggestion__create"
				>
					<Icon icon="plus" />
				</span>
				<span class="quick-add-suggestion__title">
					<span
						v-if="kind === 'project' && item.path"
						class="quick-add-suggestion__path"
					>{{ item.path }} › </span>{{ item.title }}
				</span>
				<span
					v-if="item.detail"
					class="quick-add-suggestion__detail"
				>{{ item.detail }}</span>
			</li>
		</ul>
		<div class="quick-add-suggestions__footer">
			<template v-if="isPassive">
				<span><kbd>Tab</kbd> {{ $t('task.quickAddMagic.suggestions.accept') }}</span>
				<span><kbd>↵</kbd> {{ $t('task.quickAddMagic.suggestions.createsAsTyped') }}</span>
			</template>
			<template v-else>
				<span><kbd>↑</kbd><kbd>↓</kbd> {{ $t('task.quickAddMagic.suggestions.move') }}</span>
				<span v-if="enterPicks"><kbd>↵</kbd> {{ $t('task.quickAddMagic.suggestions.pick') }}</span>
				<template v-else>
					<span><kbd>Tab</kbd> {{ $t('task.quickAddMagic.suggestions.pick') }}</span>
					<span><kbd>↵</kbd> {{ $t('task.quickAddMagic.suggestions.createsAsTyped') }}</span>
				</template>
			</template>
			<span><kbd>Esc</kbd> {{ $t('task.quickAddMagic.suggestions.close') }}</span>
		</div>
	</div>
</template>

<script setup lang="ts">
import {computed, onBeforeUnmount, ref, toRef, watch, watchEffect} from 'vue'
import {useI18n} from 'vue-i18n'
import {useEventListener, useResizeObserver} from '@vueuse/core'
import {autoUpdate, computePosition, flip, offset, shift, size} from '@floating-ui/dom'

import UserAvatar from '@/components/misc/UserAvatar.vue'
import {useQuickAddPrefixes} from '@/composables/useQuickAddPrefixes'
import {RELATION_LABELS, useQuickAddSuggestions} from '@/composables/useQuickAddSuggestions'
import {copyTextLayout, getCaretClientRect, type TextField} from '@/helpers/textFieldMirror'
import {getQuickAddTokens, type QuickAddTokenKind} from '@/modules/quickAddMagic'

const props = withDefaults(defineProps<{
	field: TextField | null | undefined,
	modelValue: string,
	/** The project a task lands in when the text names none. */
	projectId?: number,
	/** Tint the parts of the text quick add magic will pick up. */
	highlight?: boolean,
	/** Where key handling starts; defaults to the field's parent. */
	keyTarget?: HTMLElement | null,
	enabled?: boolean,
	/** Off for a field that already is a combobox for its own list. */
	combobox?: boolean,
}>(), {
	projectId: 0,
	highlight: true,
	keyTarget: null,
	enabled: true,
	combobox: true,
})

const emit = defineEmits<{
	'update:modelValue': [value: string],
	'update:caret': [caret: number | null],
}>()

const {t} = useI18n({useScope: 'global'})
const prefixes = useQuickAddPrefixes()
const field = toRef(props, 'field')

const {
	listId,
	optionId,
	caret,
	token,
	kind,
	items,
	isOpen,
	isPassive,
	enterPicks,
	selectedIndex,
	select,
	insert,
	readCaret,
} = useQuickAddSuggestions({
	field,
	keyTarget: toRef(props, 'keyTarget'),
	text: () => props.modelValue,
	setText: value => emit('update:modelValue', value),
	projectId: () => props.projectId,
	enabled: () => props.enabled && prefixes.value !== null,
})

watch(caret, value => emit('update:caret', value))

const headings: Record<QuickAddTokenKind, string> = {
	project: 'task.quickAddMagic.suggestions.project',
	label: 'task.quickAddMagic.suggestions.label',
	assignee: 'task.quickAddMagic.suggestions.assignee',
	priority: 'task.quickAddMagic.suggestions.priority',
	date: 'task.quickAddMagic.suggestions.date',
	repeat: 'task.quickAddMagic.suggestions.repeat',
	duration: 'task.attributes.duration',
	keyword: 'task.attributes.relatedTasks',
	relation: RELATION_LABELS.related,
	place: 'place.title',
}
function hover(index: number) {
	if (!items.value[index]?.disabled) {
		selectedIndex.value = index
	}
}

const heading = computed(() => {
	if (token.value?.keyword) {
		return t(RELATION_LABELS[token.value.keyword])
	}
	return kind.value ? t(headings[kind.value]) : ''
})

const COMBOBOX_ATTRIBUTES = ['aria-autocomplete', 'aria-controls', 'aria-expanded', 'aria-activedescendant']

// Combobox semantics on the field the suggestions belong to.
watchEffect(() => {
	const el = field.value
	if (!el || !props.combobox) return
	el.setAttribute('aria-autocomplete', 'list')
	el.setAttribute('aria-controls', listId)
	el.setAttribute('aria-expanded', String(isOpen.value))
	if (el.nodeName === 'INPUT') {
		el.setAttribute('role', 'combobox')
	}
	if (isOpen.value && !items.value[selectedIndex.value]?.disabled) {
		el.setAttribute('aria-activedescendant', optionId(selectedIndex.value))
	} else {
		el.removeAttribute('aria-activedescendant')
	}
})

/* Highlights */

const backdrop = ref<HTMLElement | null>(null)
const backdropStyle = ref<Record<string, string>>({})

const segments = computed(() => {
	const text = props.modelValue
	const result: {from: number, text: string, kind?: QuickAddTokenKind}[] = []
	let position = 0
	for (const token of getQuickAddTokens(text, prefixes.value)) {
		if (token.from > position) {
			result.push({from: position, text: text.slice(position, token.from)})
		}
		result.push({from: token.from, text: text.slice(token.from, token.to), kind: token.kind})
		position = token.to
	}
	if (position < text.length) {
		result.push({from: position, text: text.slice(position)})
	}
	return result
})

function syncBackdrop() {
	const el = field.value
	const layer = backdrop.value
	if (!el || !layer) return
	copyTextLayout(el, layer)
	// The field may sit deeper than the layer, inside another positioned element.
	const container = layer.offsetParent ?? document.documentElement
	const fieldRect = el.getBoundingClientRect()
	const containerRect = container.getBoundingClientRect()
	backdropStyle.value = {
		top: `${fieldRect.top - containerRect.top - container.clientTop + container.scrollTop}px`,
		left: `${fieldRect.left - containerRect.left - container.clientLeft + container.scrollLeft}px`,
		width: `${el.offsetWidth}px`,
		height: `${el.offsetHeight}px`,
	}
	layer.scrollTop = el.scrollTop
	layer.scrollLeft = el.scrollLeft
}

watch([backdrop, field, () => props.modelValue], () => requestAnimationFrame(syncBackdrop), {flush: 'post'})
useResizeObserver(field, syncBackdrop)
for (const event of ['scroll', 'input', 'keyup', 'click', 'select', 'focus']) {
	useEventListener(field, event, syncBackdrop)
}
useEventListener(window, 'resize', syncBackdrop)

/* Suggestions */

const popover = ref<HTMLElement | null>(null)
const popoverStyle = ref<Record<string, string>>({})
let stopAutoUpdate: (() => void) | null = null

function anchorRect() {
	const el = field.value
	return el && token.value ? getCaretClientRect(el, token.value.from) : new DOMRect()
}

async function updatePosition() {
	const el = popover.value
	if (!el || !field.value) return
	const {x, y} = await computePosition({getBoundingClientRect: anchorRect, contextElement: field.value}, el, {
		strategy: 'fixed',
		placement: 'bottom-start',
		middleware: [
			offset(6),
			flip({padding: 8}),
			shift({padding: 8}),
			size({
				padding: 8,
				apply({availableHeight}) {
					el.style.maxBlockSize = `${Math.max(availableHeight, 120)}px`
				},
			}),
		],
	})
	popoverStyle.value = {left: `${x}px`, top: `${y}px`}
}

function setPopoverOpen(open: boolean) {
	const el = popover.value
	if (!el || typeof el.showPopover !== 'function') return
	const shown = el.matches(':popover-open')
	if (open && !shown) {
		el.showPopover()
	} else if (!open && shown) {
		el.hidePopover()
	}
}

watch([isOpen, popover], ([open]) => {
	setPopoverOpen(open)
	stopAutoUpdate?.()
	stopAutoUpdate = null
	if (open && popover.value && field.value) {
		stopAutoUpdate = autoUpdate(field.value, popover.value, updatePosition)
	}
}, {flush: 'post'})

// The anchor follows the token, which moves without the field resizing.
watch(() => token.value?.from, () => isOpen.value && updatePosition(), {flush: 'post'})

watch(selectedIndex, index => {
	popover.value?.querySelector(`#${CSS.escape(optionId(index))}`)?.scrollIntoView({block: 'nearest'})
}, {flush: 'post'})

onBeforeUnmount(() => {
	stopAutoUpdate?.()
	setPopoverOpen(false)
	const el = field.value
	if (el && props.combobox) {
		COMBOBOX_ATTRIBUTES.forEach(name => el.removeAttribute(name))
		if (el.nodeName === 'INPUT') el.removeAttribute('role')
	}
})

defineExpose({
	insert,
	isOpen,
	readCaret,
})
</script>

<style lang="scss" scoped>
.quick-add-highlights {
	position: absolute;
	z-index: 5;
	box-sizing: border-box;
	margin: 0;
	overflow: hidden;
	color: transparent;
	pointer-events: none;
	background: transparent;
	scrollbar-width: none;
}

.quick-add-token {
	color: transparent;
	border-radius: 3px;
	background-color: hsla(var(--primary-h), var(--primary-s), var(--primary-l), .16);
	box-shadow: 0 1px 0 0 hsla(var(--primary-h), var(--primary-s), var(--primary-l), .55);

	&.is-project {
		background-color: hsla(var(--success-h), var(--success-s), var(--success-l), .18);
		box-shadow: 0 1px 0 0 hsla(var(--success-h), var(--success-s), var(--success-l), .6);
	}

	&.is-priority {
		background-color: hsla(var(--danger-h), var(--danger-s), var(--danger-l), .16);
		box-shadow: 0 1px 0 0 hsla(var(--danger-h), var(--danger-s), var(--danger-l), .6);
	}

	&.is-assignee {
		background-color: hsla(var(--warning-h), var(--warning-s), var(--warning-l), .2);
		box-shadow: 0 1px 0 0 hsla(var(--warning-h), var(--warning-s), var(--warning-l), .7);
	}

	&.is-date,
	&.is-repeat,
	&.is-duration,
	&.is-relation,
	&.is-place {
		background-color: hsla(var(--grey-500-hsl), .16);
		box-shadow: 0 1px 0 0 hsla(var(--grey-500-hsl), .6);
	}
}

.quick-add-suggestions {
	position: fixed;
	inset: auto;
	margin: 0;
	padding: 0;
	inline-size: min(22rem, calc(100vw - 1rem));
	overflow: auto;
	border: 1px solid var(--grey-200);
	border-radius: $radius;
	background: var(--white);
	color: var(--text);
	box-shadow: var(--shadow-md);
	font-size: .875rem;
	// Modals center their content; the list reads better left-aligned.
	text-align: start;

	// Without the Popover API the box stays in the page flow, so keep it out of sight when closed.
	&:not(.is-open) {
		display: none;
	}
}

.quick-add-suggestions__header {
	display: flex;
	justify-content: space-between;
	gap: .5rem;
	padding: .5rem .75rem;
	border-block-end: 1px solid var(--grey-100);
	color: var(--grey-600);
	font-size: .7rem;
	font-weight: 700;
	letter-spacing: .06em;
	text-transform: uppercase;
}

.quick-add-suggestions__query {
	overflow: hidden;
	font-weight: 600;
	letter-spacing: 0;
	text-overflow: ellipsis;
	text-transform: none;
	white-space: nowrap;
}

.quick-add-suggestions__list {
	margin: 0;
	padding: .25rem;
	list-style: none;
}

.quick-add-suggestion {
	display: flex;
	align-items: center;
	gap: .5rem;
	min-block-size: 2.25rem;
	padding: .25rem .5rem;
	border-radius: $radius;
	cursor: pointer;

	&.is-selected {
		background: var(--grey-100);
	}

	&.is-disabled {
		color: var(--grey-600);
		cursor: default;
	}
}

.quick-add-suggestion__number {
	inline-size: 1rem;
	color: var(--grey-600);
	font-variant-numeric: tabular-nums;
}

.quick-add-suggestion__dot {
	flex-shrink: 0;
	inline-size: .625rem;
	block-size: .625rem;
	border-radius: 50%;
}

.quick-add-suggestion__create {
	display: flex;
	flex-shrink: 0;
	align-items: center;
	justify-content: center;
	inline-size: 1.125rem;
	block-size: 1.125rem;
	border: 1px dashed var(--grey-400);
	border-radius: 50%;
	color: var(--grey-600);
	font-size: .6rem;
}

.quick-add-suggestion__title {
	flex: 1;
	min-inline-size: 0;
	overflow: hidden;
	font-weight: 600;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.quick-add-suggestion__path {
	color: var(--grey-600);
	font-weight: 400;
}

.quick-add-suggestion__detail {
	max-inline-size: 50%;
	overflow: hidden;
	color: var(--grey-600);
	font-size: .75rem;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.quick-add-suggestions__footer {
	display: flex;
	flex-wrap: wrap;
	gap: .25rem .75rem;
	padding: .375rem .75rem;
	border-block-start: 1px solid var(--grey-100);
	background: var(--grey-50);
	color: var(--grey-600);
	font-size: .75rem;

	kbd {
		margin-inline-end: .125rem;
		padding: 0 .3rem;
		border: 1px solid var(--grey-300);
		border-block-end-width: 2px;
		border-radius: 4px;
		background: var(--white);
		color: var(--grey-700);
		font-family: inherit;
		font-size: .7rem;
	}
}
</style>
