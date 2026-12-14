<template>
	<Dropdown
		trigger-icon="cog"
		:trigger-label="$t('planner.settings.title')"
	>
		<div class="planner-settings">
			<label class="setting">
				<span>{{ $t('planner.settings.weekShape') }}</span>
				<div class="select">
					<select v-model="settings.week_shape">
						<option
							v-for="shape in PLANNER_WEEK_SHAPES"
							:key="shape"
							:value="shape"
						>
							{{ $t(`planner.settings.weekShapes.${shape}`) }}
						</option>
					</select>
				</div>
			</label>
			<label
				v-if="settings.week_shape === 'days'"
				class="setting"
			>
				<span>{{ $t('planner.settings.daysToShow') }}</span>
				<FormInput
					v-model.number="settings.days_to_show"
					type="number"
					min="1"
					max="31"
					step="1"
				/>
			</label>
			<label class="setting">
				<span>{{ $t('planner.settings.slotDuration') }}</span>
				<FormInput
					v-model.number="settings.slot_minutes"
					type="number"
					min="5"
					step="5"
				/>
			</label>
			<FancyCheckbox v-model="settings.show_done">
				{{ $t('planner.settings.showDone') }}
			</FancyCheckbox>
			<FancyCheckbox v-model="settings.show_overdue">
				{{ $t('planner.settings.showOverdue') }}
			</FancyCheckbox>
			<p class="settings-hint">
				<RouterLink :to="{name: 'user.settings.general'}">
					{{ $t('planner.settings.moreInSettings') }}
				</RouterLink>
			</p>
		</div>
	</Dropdown>
</template>

<script setup lang="ts">
import Dropdown from '@/components/misc/Dropdown.vue'
import FormInput from '@/components/input/FormInput.vue'
import FancyCheckbox from '@/components/input/FancyCheckbox.vue'
import {PLANNER_WEEK_SHAPES, useCalendarSettings} from './helpers/useCalendarSettings'

const {settings} = useCalendarSettings()
</script>

<style lang="scss" scoped>
.planner-settings {
	display: flex;
	flex-direction: column;
	gap: .6rem;
	min-inline-size: 14rem;
	padding: .25rem;
}

.setting {
	display: flex;
	flex-direction: column;
	gap: .2rem;
	font-size: .8rem;
}

.settings-hint {
	margin: 0;
	font-size: .8rem;
}
</style>
