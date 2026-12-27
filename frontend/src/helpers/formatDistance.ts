import {i18n} from '@/i18n'

/** Rounded, because a device rarely knows its position to the metre. */
export function formatDistance(meters: number): string {
	const tens = Math.max(10, Math.round(meters / 10) * 10)
	const inMeters = tens < 1000
	return new Intl.NumberFormat(i18n.global.locale.value, {
		style: 'unit',
		unit: inMeters ? 'meter' : 'kilometer',
		maximumFractionDigits: meters < 10_000 ? 1 : 0,
	}).format(inMeters ? tens : meters / 1000)
}
