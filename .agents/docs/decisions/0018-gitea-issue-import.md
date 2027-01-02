# 0018: Import Gitea issues into projects

- **Status:** In prod
- **Date:** 2026-12-24
- **Branch:** `feature/gitea-issue-import` (Marlon154/vikunja#4)
- **Upstream:** Upstream candidate, not offered. Builds on the integrations of [0015](0015-github-issue-import.md).
- **Commits:** merge `a095539`; `946d055` (code shared with GitHub), `2011683` (Gitea), `fed7d06` (settings page, English
  and German); with [0029](0029-caldav-accounts.md): `2d3df7a2e` (ask for the token again)
- **Touches:** No migration, no new config key. New sync error `host_not_allowed`. The code both issue trackers share moved
  from `pkg/modules/integrations/github` to `pkg/modules/integrations/issues`.

## Context

Only issues from GitHub could be imported ([0015](0015-github-issue-import.md)).

## Decision

- A project can import the issues of a Gitea repository, like those from GitHub. Gitea is only read, never written to.
- Every user can enter any server, so private addresses are blocked by default. `outgoingrequests.allownonroutableips`
  allows them, for all outgoing requests of the instance.
- A saved token stays with its server. Since 2027-01-02 a change to another server asks for the token again, also from the
  owner. Before, an API token which may only change integrations could have it sent to any server. This applies to all
  providers.
- Gitea can't sort issues by when they were changed. If issues are closed during an import, it goes back by as many pages as
  issues went missing.
- Labels are checked again after fetching, because Gitea ignores labels it doesn't know.
- The external id of a task contains the server. If a Gitea server moves to a new address, its open issues are imported again.
- The merge with [0017](0017-outlook-calendar-import.md) was resolved by hand in the settings form and list: the add buttons
  come from `integration_providers`, and the Gitea texts sit in the form that GitHub uses too.

## Alternatives

- A list of allowed hosts like the one for GitHub Enterprise: possible, not built.
- Known limits: if one issue is closed and an older one is reopened between two pages of an import, one can be missed until it
  changes again. Forgejo, and Gitea below a path or behind a reverse proxy, are not tested.

## Upstream impact

Same as [0015](0015-github-issue-import.md).
