import type {IntegrationAccount} from '@/client/generated'

// The server of a GitHub account is only a host, because it always uses https.
function serverUrl({server = ''}: IntegrationAccount): string {
	return server.includes('://') ? server : `https://${server}`
}

export function integrationAccountName(account: IntegrationAccount): string {
	const server = serverUrl(account).replace(/^https?:\/\/|\/$/g, '')
	const name = account.title || account.username
	return name ? `${name} (${server})` : server
}

// Leaves out the server, which is the same for all repositories of an account.
export function shortRepositoryName(account: IntegrationAccount, repository: string): string {
	const prefix = `${serverUrl(account)}/`
	return repository.startsWith(prefix) ? repository.slice(prefix.length) : repository
}

// Turns what someone entered into the filter the API takes: an owner, a repository like owner/name, or its url.
export function repositoryFilter(account: IntegrationAccount, text: string): {owner?: string, repository?: string} {
	const value = text.trim().replace(/^\/+|\/+$/g, '')
	if (value === '') {
		return {}
	}
	const segments = shortRepositoryName(account, value).split('/')
	if (segments.length === 1) {
		return {owner: segments[0]}
	}
	if (segments.length === 2 && account.server !== 'github.com') {
		return {repository: `${serverUrl(account)}/${segments.join('/')}`}
	}
	return {repository: segments.length === 2 ? segments.join('/') : value}
}
