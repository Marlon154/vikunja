import type {Task as ITask} from '@/client/generated'

export interface TaskExternalLink {
	href: string
	host: string
}

const HTTP_URL_REGEX = /https?:\/\/[^\s<>"]+/gi
const TRAILING_PUNCTUATION_REGEX = /[.,;:!?']$/
const CLOSING_BRACKETS: Record<string, string> = {
	')': '(',
	']': '[',
	'}': '{',
}

// Brackets are only cut when unbalanced: `(see https://a.b/c)` ends before the `)`, `/wiki/Foo_(bar)` keeps it.
function trimSurroundingPunctuation(url: string): string {
	for (;;) {
		const last = url.slice(-1)
		const opening = CLOSING_BRACKETS[last]
		const isUnbalancedBracket = opening !== undefined
			&& url.split(last).length > url.split(opening).length
		if (!isUnbalancedBracket && !TRAILING_PUNCTUATION_REGEX.test(url)) {
			return url
		}
		url = url.slice(0, -1)
	}
}

function toExternalLink(href: string): TaskExternalLink | null {
	let url: URL
	try {
		url = new URL(href)
	} catch {
		return null
	}

	if (url.protocol !== 'http:' && url.protocol !== 'https:') {
		return null
	}

	return {
		href: url.href,
		host: url.host.replace(/^www\./, ''),
	}
}

function findLinkInText(text: string): TaskExternalLink | null {
	for (const [match] of text.matchAll(HTTP_URL_REGEX)) {
		const link = toExternalLink(trimSurroundingPunctuation(match))
		if (link !== null) {
			return link
		}
	}

	return null
}

function findLinkInHtml(html: string): TaskExternalLink | null {
	// Runs for every task in a list, so only pay for parsing when there can be a link.
	if (!/href=["']?https?:/i.test(html)) {
		return null
	}

	const doc = new DOMParser().parseFromString(html, 'text/html')
	for (const anchor of doc.querySelectorAll('a[href]')) {
		const link = toExternalLink(anchor.getAttribute('href') ?? '')
		if (link !== null) {
			return link
		}
	}

	return null
}

/** The first link in the title, or the first one in the description if the title has none. */
export function getTaskExternalLink(task: Pick<ITask, 'title' | 'description'>): TaskExternalLink | null {
	return findLinkInText(task.title ?? '') ?? findLinkInHtml(task.description ?? '')
}
