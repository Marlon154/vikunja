# 0007: Offline app shell and a light offline mode

- **Status:** In prod
- **Date:** 2026-12-07
- **Branch:** `feat/pwa-offline`
- **Upstream:** Upstream candidate, not offered
- **Commits:** `e12775b`, `95f1b08`, `fc539dd`, `75f24c6` and `e4c85d3` (review fixes, 2026-12-10)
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
  order when back online. Since 2026-12-14 the account's settings changes are queued too, merged per key
  ([0012](0012-planner-project-view.md), `3ff2b78`). Other writes fail with a clear message. A banner shows the offline state and the number of
  pending changes.
- Manifest shortcuts open quick add (`/?new_task=1`), upcoming, the planner and the projects list.
- Review fixes (`75f24c6`): the cache restored at start is kept only for the account it was saved for (before, a
  different user logging in after an expired session got the previous user's cached data); edits made on a Kanban
  card queue offline instead of being refused as a move; an edit made online first sends older queued changes of the
  same task and reaches a task created offline under its real id; the banner counts only the current user's changes;
  only an HTML page can become the cached app shell.
- Second round of review fixes (`e4c85d3`), closing the gaps the first review left open:
  - Tabs share the queue. Each queued change is its own IndexedDB record (a queue saved as one list by the earlier
    version is taken over in its order), tabs tell each other over a `BroadcastChannel` what they queued, sent or
    dropped, the saved queue is read again before every send, and with the Web Locks API only one tab sends at a
    time. Before, a tab that queued a change wrote over what another tab had queued, and two tabs sent the same
    change.
  - The browser's online flag is no longer the last word. A request that got no answer makes the app ask the
    server's `/info`; while that stays silent (or a login page or a proxy error answers in its place) the app counts
    as offline, shows the banner, queues edits and asks again after 5 s, doubling up to 60 s, until the server
    answers. The saved `/info` answer is used whenever the server itself did not turn the request down, and a token
    refresh that got no answer from the server keeps the session instead of showing the user as logged out.
  - Logging out keeps the saved `/info` answer and the API URL in local storage; everything else there still goes.

## Alternatives

Deliberately light: only the listed edits work offline, there is no conflict resolution beyond sending the queue in
order. Other alternatives not recorded.

Still open after `e4c85d3`: without the Web Locks API (plain http, old browsers) two tabs that send in the very same
moment can still both send a change; a change that is being sent while another tab edits the same task offline loses
that later edit.

## Upstream impact

- The offline mode needs the app served over HTTPS, and each device has to open the app online once after a deploy.
- The planner shortcut in the manifest depends on [0001](0001-planner-view.md).
- 2026-12-18 sync: conflicts in `package.json`/`pnpm-lock.yaml` (kept `@tanstack/query-persist-client-core`, bumped
  to 5.108.7 to match upstream's `vue-query`; lockfile regenerated), `stores/auth.ts`, `client/queries/taskMutations.ts`
  and `BottomBanners.vue` (upstream's actions slot first, then `OfflineBanner`). All resolved by keeping both sides.
  `stores/auth.ts` max-depth violations are recorded in `frontend/eslint-suppressions.json`.
- 2026-12-21 sync (upstream v2.9.1): conflict in `sw.ts`. Upstream moved the runtime routes into
  `helpers/runtimeCache.ts` (all `/api/` requests network-only) and clears the runtime cache on activate and logout.
  Our own `api/v[12]` network-only route was dropped as redundant; the app-shell `NavigationRoute`, its
  `escapeRegExp` helper and the `app-shell` cache cleanup on activate are kept after upstream's routes.
- 2026-12-25 sync: conflicts in `package.json`/`pnpm-lock.yaml` (kept `@tanstack/query-persist-client-core`, took
  `@sentry/vue` 11.28.0) and `stores/config.ts` with its test. Upstream now drops a late `/info` answer only when the API
  URL changed, not when the session did; our cached `/info` fallback is kept around that.
- Restoring the saved cache delays the first mount. Upstream e2e tests that write to localStorage right after
  `page.goto()` can lose the race; wait for something on the page first, as `email-confirmation.spec.ts` does (`f0b1675`).
