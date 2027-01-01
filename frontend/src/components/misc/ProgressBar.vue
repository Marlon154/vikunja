<template>
	<progress
		class="progress-bar"
		:class="{
			'is-small': isSmall,
			'is-thin': isThin,
			'is-primary': isPrimary,
		}"
		:value="percent"
		max="100"
		:aria-label="$t('task.attributes.percentDone')"
	>
		{{ percent === undefined ? '' : `${percent}%` }}
	</progress>
</template>

<script setup lang="ts">
import {computed} from 'vue'

import {toPercent} from '@/helpers/progress'

// an omitted value renders the browser's indeterminate bar
const props = withDefaults(defineProps<{
	value?: number
	isSmall?: boolean
	// A hairline across the full width, for a bar below the text it belongs to.
	isThin?: boolean
	isPrimary?: boolean
}>(), {
	value: undefined,
	isSmall: false,
	isThin: false,
	isPrimary: false,
})

const percent = computed(() => props.value === undefined ? undefined : toPercent(props.value / 100))
</script>

<style lang="scss" scoped>
.progress-bar {
	--progress-height: #{$size-normal};
	--progress-bar-background-color: var(--border-light, #{$border-light});
	--progress-value-background-color: var(--grey-500, #{$text});
	--progress-border-radius: #{$radius};
	--progress-indeterminate-duration: 1.5s;

	appearance: none;
	border: none;
	border-radius: var(--progress-border-radius);
	block-size: var(--progress-height);
	overflow: hidden;
	padding: 0;
	min-inline-size: 6vw;

	inline-size: 50px;
	margin: 0 .5rem 0 0;
	flex: 3 1 auto;

	&::-moz-progress-bar,
	&::-webkit-progress-value {
		background: var(--progress-value-background-color);
	}

	@media screen and (max-width: $tablet) {
		margin: 0.5rem 0 0;
		order: 1;
		inline-size: 100%;
	}

	&::-webkit-progress-bar {
		background-color: var(--progress-bar-background-color);
	}

	&::-webkit-progress-value {
		background-color: var(--progress-value-background-color);
	}

	&::-moz-progress-bar {
		background-color: var(--progress-value-background-color);
	}

	&::-ms-fill {
		background-color: var(--progress-value-background-color);
		border: none;
	}

	// Colors
	@each $name, $pair in $colors {
		// stylelint-disable-next-line function-no-unknown
		$color: nth($pair, 1);
		&.is-#{$name} {
			--progress-value-background-color: var(--#{$name}, #{$color});

			&:indeterminate {
				background-image: linear-gradient(
						to right,
						var(--#{$name}, #{$color}) 30%,
						var(--progress-bar-background-color) 30%
				);
			}
		}
	}

	&:indeterminate {
		animation-duration: var(--progress-indeterminate-duration);
		animation-iteration-count: infinite;
		animation-name: move-indeterminate;
		animation-timing-function: linear;
		background-color: var(--progress-bar-background-color);
		background-image: linear-gradient(
				to right,
				var(--text, #{$text}) 30%,
				var(--progress-bar-background-color) 30%
		);
		background-position: top left;
		background-repeat: no-repeat;
		background-size: 150% 150%;

		&::-webkit-progress-bar {
			background-color: transparent;
		}

		&::-moz-progress-bar {
			background-color: transparent;
		}

		&::-ms-fill {
			animation-name: none;
		}
	}

	&.is-small {
		--progress-height: #{$size-small};
	}

	&.is-thin {
		--progress-height: .375rem;
		--progress-border-radius: .1875rem;

		display: block;
		inline-size: 100%;
		min-inline-size: 0;
		margin: 0;
		order: 0;
	}
}

@keyframes move-indeterminate {
	from {
		background-position: 200% 0;
	}
	to {
		background-position: -200% 0;
	}
}
</style>
