import {describe, expect, it} from 'vitest'
import {
	integrationAccountName,
	repositoryFilter,
	shortRepositoryName,
} from './integrationRepository'

const github = {
	provider: 'github',
	server: 'github.com',
}
const enterprise = {
	provider: 'github',
	server: 'github.example.com',
}
const gitea = {
	provider: 'gitea',
	server: 'http://example.com/git',
}

describe('integrationAccountName', () => {
	it('contains the server and the title', () => {
		expect(integrationAccountName(github)).toBe('github.com')
		expect(integrationAccountName({...gitea, title: 'Work'})).toBe('Work (example.com/git)')
	})
	it('contains the user of a calendar server', () => {
		const caldav = {
			provider: 'caldav',
			server: 'https://cloud.example.com/',
			username: 'alice',
		}
		expect(integrationAccountName(caldav)).toBe('alice (cloud.example.com)')
		expect(integrationAccountName({...caldav, title: 'Work'})).toBe('Work (cloud.example.com)')
	})
})

describe('shortRepositoryName', () => {
	it('leaves out the server of the account', () => {
		expect(shortRepositoryName(github, 'me/garden')).toBe('me/garden')
		expect(shortRepositoryName(enterprise, 'https://github.example.com/me/garden')).toBe('me/garden')
		expect(shortRepositoryName(gitea, 'http://example.com/git/me/garden')).toBe('me/garden')
		expect(shortRepositoryName(gitea, 'http://other.example.com/me/garden')).toBe('http://other.example.com/me/garden')
	})
})

describe('repositoryFilter', () => {
	it.each([
		[github, '  ', {}],
		[github, 'me', {owner: 'me'}],
		[github, 'me/', {owner: 'me'}],
		[github, 'https://github.com/me', {owner: 'me'}],
		[github, 'me/garden', {repository: 'me/garden'}],
		[github, 'https://github.com/me/garden', {repository: 'me/garden'}],
		[github, 'https://github.com/me/garden/issues', {repository: 'https://github.com/me/garden/issues'}],
		[enterprise, 'me/garden', {repository: 'https://github.example.com/me/garden'}],
		[gitea, 'http://example.com/git/me', {owner: 'me'}],
		[gitea, 'me/garden', {repository: 'http://example.com/git/me/garden'}],
		[gitea, 'http://example.com/git/me/garden', {repository: 'http://example.com/git/me/garden'}],
		[gitea, 'https://other.example.com/me/garden', {repository: 'https://other.example.com/me/garden'}],
	])('on $server with "%s"', (account, text, expected) => {
		expect(repositoryFilter(account, text)).toEqual(expected)
	})
})
