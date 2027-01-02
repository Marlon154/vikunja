# 0030: Only the project owner manages integrations, unless they allow others to

- **Status:** In prod
- **Date:** 2027-01-02
- **Branch:** `feature/integrations-owner-only`
- **Upstream:** Upstream candidate, not offered. Builds on [0015](0015-github-issue-import.md) and
  [0021](0021-integration-accounts.md).
- **Commits:** merge `d13a9ab79`; `a9b2e445e`
- **Touches:** **Migration** `20270102160022` (new column `allow_member_integrations` in `projects`). New project field
  `allow_member_integrations` (v1 has it too, but not in its docs). Permissions of all routes below `/projects/{project}/integrations` and of the
  imports of an account. No new config key or error code.

## Context

Everyone with write access could add integrations to a project, and change or delete those of others. They could also turn an
integration back on which its owner had turned off, and it then used the owner's access again. The security review for
[0029](0029-caldav-accounts.md) found that. The owner decided for the stricter rule.

## Decision

- Only the owner of a project can add integrations. A switch in the integration settings of the project lets everyone with
  write access add their own. Only the owner can change it. Admins of the project can't, instance admins can.
- Only the owner of the project can sync, change, turn off or delete the integrations of others. Everyone with write access
  still sees them.
- Only the user whose access an integration uses can turn it on again, not even the owner of the project. If the owner enters
  their own access, the integration becomes theirs.
- The switch is off for existing projects. Integrations which others already added keep running. Without the permission,
  their owners can still sync, turn off or delete them, but not change them or turn them on again.
- A copy of a project starts with the switch off, because it can belong to someone else. Clients which don't send the field
  leave it unchanged.

## Alternatives

- Tested with SQLite, Postgres 16 and MariaDB 10.11. Not tested: MySQL.
- Known limit: who only has read access left can't delete their own integration. It stops syncing, and the owner of the
  project can delete it.

## Upstream impact

Same as [0015](0015-github-issue-import.md). `UpdateProject` in `pkg/models/project.go` was split because of the complexity
limit: the favorites are in `updateProjectFavorite` now. An upstream change to that part has to go there.
