import {describe, expect, it} from 'vitest'

import {getTaskExternalLink} from './taskExternalLink'

describe('getTaskExternalLink', () => {
	it.each([
		['https://example.com/a?b=c#d', 'https://example.com/a?b=c#d'],
		['Read https://example.com/a before Thursday', 'https://example.com/a'],
		['Read https://example.com/a.', 'https://example.com/a'],
		['Read this (https://example.com/a).', 'https://example.com/a'],
		['Read https://example.com/wiki/Foo_(bar)', 'https://example.com/wiki/Foo_(bar)'],
		['[Docs](https://example.com/a)', 'https://example.com/a'],
		['HTTPS://example.com/a', 'https://example.com/a'],
		['https://first.example/ https://second.example/', 'https://first.example/'],
		['„https://example.com“', 'https://example.com/'],
		['“https://example.com/a”, by Ada', 'https://example.com/a'],
		['»https://example.com«', 'https://example.com/'],
		['‹https://example.com/a›', 'https://example.com/a'],
		['‚https://example.com/a‘', 'https://example.com/a'],
		['‘https://example.com/a’', 'https://example.com/a'],
		['`https://example.com/a`', 'https://example.com/a'],
		['[https://example.com/a](https://example.com/a)', 'https://example.com/a'],
		['**https://example.com**', 'https://example.com/'],
		['*Read https://example.com/a*', 'https://example.com/a'],
		['~~https://example.com/a~~', 'https://example.com/a'],
		['__https://example.com/a__.', 'https://example.com/a'],
		['_https://youtu.be/abcdefghij__', 'https://youtu.be/abcdefghij_'],
		['https://youtu.be/abcdefghij_', 'https://youtu.be/abcdefghij_'],
		['Read https://example.com/a…', 'https://example.com/a'],
		['https://first.example/x,https://second.example', 'https://first.example/x'],
		['https://archive.example/2020/https://example.com/a,b', 'https://archive.example/2020/https://example.com/a,b'],
		['broken https:// then https://example.com/a', 'https://example.com/a'],
	])('finds the link in the title "%s"', (title, href) => {
		expect(getTaskExternalLink({title})?.href).toBe(href)
	})

	it.each([
		['https://www.example.com/a', 'example.com'],
		['http://localhost:8080/a', 'localhost:8080'],
		['https://github.com@evil.example/a', 'evil.example'],
	])('shows the host the link in "%s" really points to', (title, host) => {
		expect(getTaskExternalLink({title})?.host).toBe(host)
	})

	it('falls back to the first web link in the description', () => {
		expect(getTaskExternalLink({
			title: 'Book tickets',
			description: '<p><a href="mailto:a@example.com">Mail</a> or '
				+ '<a href="https://example.com/?a=1&amp;b=2">book</a> or <a href="https://other.example">x</a></p>',
		})).toEqual({
			href: 'https://example.com/?a=1&b=2',
			host: 'example.com',
		})
	})

	it('prefers the title over the description', () => {
		expect(getTaskExternalLink({
			title: 'https://title.example/',
			description: '<a href="https://description.example/">x</a>',
		})?.host).toBe('title.example')
	})

	it.each([
		{title: 'Water the plants'},
		{title: 'Read example.com', description: '<p>Nothing here</p>'},
		{title: 'javascript:alert(1)', description: '<a href="javascript:alert(\'https://example.com\')">x</a>'},
		{title: 'Look', description: '<img src="https://example.com/a.png">'},
		{},
	])('finds no link in %j', task => {
		expect(getTaskExternalLink(task)).toBeNull()
	})
})
