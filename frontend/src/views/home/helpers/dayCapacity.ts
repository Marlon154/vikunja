// Spans are epoch milliseconds, end exclusive.
export interface Span {
	start: number
	end: number
}

/** Sorted, with overlapping and touching spans joined and empty ones dropped. */
export function mergeSpans(spans: Span[]): Span[] {
	const sorted = spans
		.filter(span => span.end > span.start)
		.sort((a, b) => a.start - b.start)
	const merged: Span[] = []
	for (const span of sorted) {
		const last = merged[merged.length - 1]
		if (last && span.start <= last.end) {
			last.end = Math.max(last.end, span.end)
		} else {
			merged.push({...span})
		}
	}
	return merged
}

export function clipSpans(spans: Span[], from: number, to: number): Span[] {
	return spans
		.map(span => ({start: Math.max(span.start, from), end: Math.min(span.end, to)}))
		.filter(span => span.end > span.start)
}

/** Milliseconds covered, counting overlaps once. */
export function coveredMs(spans: Span[]): number {
	return mergeSpans(spans).reduce((sum, span) => sum + span.end - span.start, 0)
}

/** The parts of [from, to) that no busy span covers. */
export function freeSpans(busy: Span[], from: number, to: number): Span[] {
	const free: Span[] = []
	let cursor = from
	for (const span of mergeSpans(clipSpans(busy, from, to))) {
		if (span.start > cursor) {
			free.push({start: cursor, end: span.start})
		}
		cursor = Math.max(cursor, span.end)
	}
	if (cursor < to) {
		free.push({start: cursor, end: to})
	}
	return free
}

export interface GapCandidate<T> {
	item: T
	seconds: number
}

export interface GapFill<T> {
	start: number
	end: number
	items: Array<GapCandidate<T> & {start: number}>
}

/**
 * The earliest free span that at least one candidate fits into, filled back to back with
 * candidates in the order given (most important first). A candidate too long for what is left
 * is skipped, so a shorter, less important one can still take the rest.
 */
export function suggestGapFill<T>(
	free: Span[],
	candidates: GapCandidate<T>[],
	{minSeconds = 15 * 60, maxItems = 3}: {minSeconds?: number, maxItems?: number} = {},
): GapFill<T> | null {
	for (const gap of free) {
		if (gap.end - gap.start < minSeconds * 1000) {
			continue
		}
		let cursor = gap.start
		const items: GapFill<T>['items'] = []
		for (const candidate of candidates) {
			if (items.length >= maxItems) {
				break
			}
			if (candidate.seconds <= 0 || cursor + candidate.seconds * 1000 > gap.end) {
				continue
			}
			items.push({...candidate, start: cursor})
			cursor += candidate.seconds * 1000
		}
		if (items.length > 0) {
			return {start: gap.start, end: gap.end, items}
		}
	}
	return null
}
