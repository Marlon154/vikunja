# 0015: Import GitHub issues into projects

- **Status:** In prod
- **Date:** 2026-12-22
- **Branch:** `feat/github-issue-import`. Same commits as `claude/intelligent-albattani-akdsp5`, the source of
  Marlon154/vikunja#1, which stays open against `main`.
- **Upstream:** Upstream candidate, not offered
- **Commits:** merge `e54301a`; `bfe80ed` (encryption), `2e27bf1` (tables, model, permissions), `1dc3a3a` and `644db40`
  (sync), `24ed42d` (GitHub), `40dbddc` (API), `61fcc21` (settings page), `448a93b` (timezone fix). Follow-up from
  2026-12-26: merge `dc24e21`; `cae6095` (full buckets), `de6bcb0` (typecheck of a test)
- **Touches:** **Migration** `20261221223821` (new tables `project_integrations` and `project_integration_items`). New
  config keys `integrations.enabled` (on by default) and `integrations.github.enterprisehosts`. New routes under
  `/api/v2/projects/{project}/integrations`, new API token scope `projects_integrations`, `integrations_enabled` in
  `/info`. New error code 20001.

## Context

Vikunja could not import issues from GitHub or keep tasks in step with them.

## Decision

- A project can import the issues of a GitHub repository as tasks. GitHub is only read, never written to.
- Every integration needs a personal access token, stored encrypted with a key derived from `service.secret`. Without a
  configured `service.secret` no token can be saved, and after changing it all tokens have to be entered again.
- An integration runs as the user who entered the token. Someone else who changes the repository, the filters or the
  token becomes the owner and has to enter their own.
- The sync ignores bucket limits when an issue is closed or reopened. It used to fail at a full bucket and never got past
  that issue. Moving a task by hand still respects the limit.
- It is deleted when its owner loses access to the project. Unlike webhooks, it can't be kept, because it uses their token.

## Alternatives

Known gap, found on 2027-01-02: when a project is moved below another one and the owner of an integration loses access that
way, the integration is only deleted if they also have a webhook, link share, subscription or assigned task there. Otherwise it
stays with its encrypted token.

The security review before the merge also suggested three smaller hardening changes: offered, not picked by the owner.

## Upstream impact

The sync calls `createTasks`, `lockViewsAndTasksForWrite` and `updateSingleTaskInViews` directly. Git does not report a
conflict when upstream changes their signatures, so build after every sync. Error code 20001 could collide with an
upstream one.
