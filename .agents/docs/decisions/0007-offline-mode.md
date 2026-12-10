# 0007: Offline app shell and a light offline mode

- **Status:** In prod
- **Date:** 2026-12-07
- **Branch:** `feat/pwa-offline`
- **Upstream:** Upstream candidate, not offered
- **Commits:** `e12775b`, `95f1b08`, `fc539dd`, `75f24c6` (review fixes, 2026-12-10)
- **Touches:** frontend only: the service worker, the PWA manifest, the TanStack Query cache persistence, an outbox
  in `frontend/src/client/offline/`, an offline banner.

## Context

The PWA did not start without a network, the manifest shortcuts pointed at routes that no longer exist, and the
service worker rule kept `/api/v1` out of the cache but not `/api/v2`.

## Decision

- Navigations go network first and fall back to the last served `index.html`, then to the precached build. API and
  DAV paths are never served from the cache.
- The app can start offline from the last `/info` answer and an expired session.
- The query cache of projects, tasks, Kanban, labels, filters and comments is kept in IndexedDB for seven days, per
  server and user, and cleared on logout.
- Creating tasks and changing title, description, done, dates, priority, progress and colour are queued and sent in
  order when back online. Other writes fail with a clear message. A banner shows the offline state and the number of
  pending changes.
- Manifest shortcuts open quick add (`/?new_task=1`), upcoming, the planner and the projects list.
- Review fixes (`75f24c6`): the cache restored at start is kept only for the account it was saved for (before, a
  different user logging in after an expired session got the previous user's cached data); edits made on a Kanban
  card queue offline instead of being refused as a move; an edit made online first sends older queued changes of the
  same task and reaches a task created offline under its real id; the banner counts only the current user's changes;
  only an HTML page can become the cached app shell.

## Alternatives

Deliberately light: only the listed edits work offline, there is no conflict resolution beyond sending the queue in
order. Other alternatives not recorded.

Known gaps, found in the review of 2026-12-10 and left open: two tabs do not coordinate the queue, so a change queued
in one tab can be sent twice when another tab loaded it too; the browser's online flag is trusted, so a captive portal
counts as online; logging out clears the saved `/info` answer along with everything else in local storage.

## Upstream impact

- The offline mode needs the app served over HTTPS, and each device has to open the app online once after a deploy.
- The planner shortcut in the manifest depends on [0001](0001-planner-view.md).
