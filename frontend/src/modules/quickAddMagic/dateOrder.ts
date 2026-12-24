export const DATE_ORDERS = ['dayFirst', 'monthFirst'] as const

/** Whether "7/12" is December 7 or July 12. With dots the day always comes first. */
export type DateOrder = typeof DATE_ORDERS[number]

export const DEFAULT_DATE_ORDER: DateOrder = 'monthFirst'

function orderOf(locale: string): DateOrder {
	try {
		const first = new Intl.DateTimeFormat(locale, {day: 'numeric', month: 'numeric'})
			.formatToParts()
			.find(({type}) => type === 'day' || type === 'month')
		return first?.type === 'day' ? 'dayFirst' : 'monthFirst'
	} catch {
		// The server hands out its default language unchecked, so it can be a malformed "de_DE".
		return DEFAULT_DATE_ORDER
	}
}

/** Until the user chooses an order, the one their interface language writes dates in. */
export function resolveDateOrder(chosen: string | null | undefined, locale: string): DateOrder {
	return DATE_ORDERS.find(order => order === chosen) ?? orderOf(locale)
}
