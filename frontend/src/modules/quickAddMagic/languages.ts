/**
 * The languages quick add magic knows words of, in the order they are tried. English is last, as
 * German titles borrow from it: "Daily vorbereiten jeden Montag" repeats on Mondays.
 */
export const QUICK_ADD_LANGUAGES = ['de', 'en'] as const

export type QuickAddLanguage = typeof QUICK_ADD_LANGUAGES[number]

/** In the interface language: "German", "Deutsch" or "Allemand". */
export function getQuickAddLanguageName(language: QuickAddLanguage, locale: string): string {
	const name = new Intl.DisplayNames([locale], {type: 'language'}).of(language) ?? language
	// Many languages write these in lower case, but here the name is a label.
	return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1)
}

export const DEFAULT_LANGUAGES: readonly QuickAddLanguage[] = ['en']

/**
 * The languages to read titles in, the interface language first, as suggestions are listed in this
 * order. Without a choice that is English and the interface language.
 */
export function resolveQuickAddLanguages(
	chosen: readonly string[] | null | undefined,
	locale: string,
): QuickAddLanguage[] {
	// "de-DE" and "de-swiss" are both German.
	const own = locale.split('-')[0]
	const active = Array.isArray(chosen) ? chosen : [...DEFAULT_LANGUAGES, own]
	return QUICK_ADD_LANGUAGES
		.filter(language => active.includes(language))
		.sort((a, b) => Number(b === own) - Number(a === own))
}

export function inParsingOrder(languages: readonly QuickAddLanguage[]): QuickAddLanguage[] {
	return QUICK_ADD_LANGUAGES.filter(language => languages.includes(language))
}
