# 0028: Import CalDAV calendars into projects

- **Status:** In prod
- **Date:** 2027-01-01
- **Branch:** `feature/caldav-calendar-import`, ported from `claude/funny-albattani-i9zdgz`
- **Upstream:** Upstream candidate, not offered. Builds on the integrations of [0015](0015-github-issue-import.md).
- **Commits:** merge `da6fc1ca7`; `366e33728` (sync: changed settings), `ea9946c77` (the same for Outlook), `3c90173d9`
  (CalDAV), `1a115d2f4` (settings page); review fixes `a0c2e4d80`, `ac096287d`, `f50663f11`,
  `f61f97b6a`, `315bd2349`, `897d6e6ee`, `4edcb1f1e` and `3d9ec7a74`; with [0029](0029-caldav-accounts.md): `2d3df7a2e`
- **Touches:** No migration and no new route. `caldav` in `integration_providers` and as a provider of
  `/projects/{project}/integrations`. New package `pkg/modules/integrations/caldav`. Only the comment of
  `outgoingrequests.allownonroutableips` changed in the config.

## Context

Only Outlook calendars could be imported. Nextcloud and other CalDAV servers could not. Narrowing an import also marked
every task as done that no longer matched.

## Decision

- A project can import the open tasks, the upcoming events or both from one CalDAV calendar. The calendar is only read.
- Username and password are stored encrypted like the other credentials and never returned. Changing the address as
  another user drops the saved password. Since 2027-01-02 the owner has to enter it again too when the server changes.
- https is required, private addresses are blocked, and redirects are not followed, so the password goes to no other
  host. `outgoingrequests.allownonroutableips` lifts the first two. Vikunja's own `/dav` is refused.
- The server expands repeating events, so Vikunja needs no repeat logic for them.
- Private entries are skipped by default, as in [0017](0017-outlook-calendar-import.md).
- **When a task is completed:** only when its event is over, cancelled or gone, or the to-do is done. A missing event is
  looked for in the year after the period first, so a postponed one keeps its task. An entry that can't be read keeps its
  task too. Completing on "missing from the answer" alone marked both as done.
- The due date of an event with a time is its end, see [0026](0026-deadline-and-plan.md).
- For every integration: dates outside the years 1970 to 9998 and links over 2,000 characters are dropped, because one such
  event could stop the sync or the whole task list, depending on the database.
- **Changed settings:** when an import is narrowed, tasks that no longer match are detached and stay open. They are
  followed again when they come back. This applies to CalDAV and Outlook. Events that are over
  are completed anyway, because they never come back.

## Alternatives

- Tested against fake servers only. The source branch was tried with Radicale and sabre/dav; Nextcloud and iCloud are
  untested.
- Known limits: one calendar address per integration, the search for calendars came with [0029](0029-caldav-accounts.md); no Google, which needs OAuth; no labels,
  priorities, reminders or repeat rules; at most 1000 entries. An event postponed by more than a year past the period still
  completes its task. Entries that can't be read only show up in the server's log.
- If `service.publicurl` is empty or the instance is reached by another name, its own `/dav` is not recognized.

## Upstream impact

Same as [0015](0015-github-issue-import.md): build after every sync.
Marlon154/vikunja#5 (Mealie) changes the same form and provider lists. Mealie has the same problem with changed settings.
