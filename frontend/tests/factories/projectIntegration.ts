import {Factory} from '../support/factory'

// The `config` column is a JSON-serialized string in XORM; pass it pre-encoded.
export class ProjectIntegrationFactory extends Factory {
	static table = 'project_integrations'

	static factory() {
		const now = new Date()
		return {
			id: '{increment}',
			project_id: 1,
			provider: 'github',
			config: JSON.stringify({repository: 'owner/repo'}),
			// Can't be decrypted, so a sync stops before it contacts GitHub.
			encrypted_credential: 'v1:invalid',
			disabled: false,
			poll_interval_minutes: 10,
			owner_id: 1,
			next_sync_at: new Date(now.getTime() + 3600_000).toISOString(),
			last_synced_at: now.toISOString(),
			last_success_at: now.toISOString(),
			last_error: '',
			consecutive_failures: 0,
			created: now.toISOString(),
			updated: now.toISOString(),
		}
	}
}
