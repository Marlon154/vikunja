/**
 * A share from 0 to 1 as a whole percentage. Clamped, because importers may store a
 * `percent_done` outside of 0 to 1. Only something finished reads 100%.
 */
export function toPercent(share: number | null | undefined): number {
	if (!share || share < 0) {
		return 0
	}
	return share >= 1 ? 100 : Math.min(Math.round(share * 100), 99)
}

export function percentOf(done: number, total: number): number {
	return total > 0 ? toPercent(done / total) : 0
}
