import {i18n} from '@/i18n'

// Explains the error codes a sync saves. Services can have their own text for the same code.
export function integrationErrorText(provider: string | undefined, code: string | undefined): string {
	const {t, te} = i18n.global
	const keys = [
		`project.integrations.${provider}.errors.${code}`,
		`project.integrations.errors.${code}`,
	]
	// A newer API can report an error this version does not know.
	return t(keys.find(key => te(key)) ?? 'project.integrations.errors.internal')
}
