# 0017: Import Outlook calendar events into projects

- **Status:** In prod
- **Date:** 2026-12-23
- **Branch:** `feature/outlook-calendar-import`, named `claude/cool-brown-42mf5g` until 2026-12-27 (Marlon154/vikunja#2)
- **Upstream:** Upstream candidate, not offered. Builds on the integrations of [0015](0015-github-issue-import.md).
- **Commits:** merge `8985434`; `26a0842` (sync: dates, full listings, renewed credentials), `ac59eef` (sign-in),
  `3ee7416` (Outlook), `dc03666` (API), `8924adf` (settings page), `c5d1a84` (e2e config); with [0028](0028-caldav-calendar-import.md):
  `ea9946c77`, `ac096287d`, `f50663f11`, `f61f97b6a`, `315bd2349`, `4edcb1f1e` and `3d9ec7a74`; with [0029](0029-caldav-accounts.md): `df8af3384`
- **Touches:** No migration. New config keys `integrations.outlook.tenantid`, `.clientid` and `.clientsecret`. New routes
  `POST /api/v2/projects/{project}/integrations/{integration}/connect` and `POST /api/v2/integrations/callback`,
  `integration_providers` in `/info`. New error codes 20002, 20003 and 20004. New frontend route
  `/integrations/outlook/callback`, which is registered at Microsoft and can't change.

## Context

Calendar events from Outlook could not be imported as tasks.

## Decision

- A project can import the events of an Outlook calendar as tasks. The calendar is only read, never changed.
- Users connect by signing in to Microsoft. The admin registers an app in Microsoft Entra ID first. Until the three config
  options are set, users don't see the feature.
- The sign-in is bound to the user who started it, works once and expires after 10 minutes. Whoever signs in becomes the
  owner. If someone else changes the settings, the saved access is dropped.
- A sign-in is refused (error code 20007) if the settings changed since it started. Before, someone else could turn on
  private events in the meantime.
- Every sync reads the whole period, 30 days by default and up to 90. An event that is missing from it is looked for in the
  year after it. If it was postponed, its task gets the new dates. If it is gone, its task is completed, and reopened
  when the event comes back. Cancelled and declined events complete their task too.
- The due date is the end of a meeting, or the end of the last day for all-day events. It was the start until 2027-01-01;
  with one rule for overdue ([0026](0026-deadline-and-plan.md)) a running meeting would have been overdue.
- Narrowing an import leaves tasks that no longer match open, see [0028](0028-caldav-calendar-import.md).
- Private events are skipped by default, because everyone with access to the project sees what is imported.

## Alternatives

- Asking Microsoft only for changes: works for a fixed period only, and there are reports of missed deletions.
- Known limits: only the main calendar of an account, only mailboxes hosted by Microsoft, at most 1000 events in the period.
  An event made private after its import keeps its open task with the old title, and is no longer updated.
- Merged without a test against a real Microsoft account, and without MySQL or MariaDB. Open to check: that all-day events
  land on the right day, and that `Calendars.ReadBasic` covers all requested fields.
- The texts are English only, unlike the rest of the fork's features ([0016](0016-quick-add-languages.md)).

## Upstream impact

Same as [0015](0015-github-issue-import.md): build after every sync, and the error codes could collide with upstream ones.
