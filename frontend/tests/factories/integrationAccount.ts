import {Factory} from '../support/factory'

export class IntegrationAccountFactory extends Factory {
	static table = 'integration_accounts'

	static factory() {
		const now = new Date().toISOString()
		return {
			id: '{increment}',
			provider: 'gitea',
			server: 'https://gitea.example.com',
			username: '',
			title: '',
			// Can't be decrypted, so nothing contacts the server.
			encrypted_credential: 'v1:invalid',
			user_id: 1,
			created: now,
			updated: now,
		}
	}
}
