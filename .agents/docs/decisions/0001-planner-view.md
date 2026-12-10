# 0001: Cross-project planner view

- **Status:** In prod
- **Date:** 2026-06-23
- **Branch:** fork `main` (planner commits); later additions straight on `prod` via feature branches
- **Upstream:** Offered upstream as go-vikunja/vikunja#2957. Fork `main` is the head of that PR: never push to it while the PR is open.
- **Commits:** on fork `main`: `5809b51`, `96451e2`, `cc7c596`, `848833d`, `7866e11`, `b858607`, `9416d7b`, `47dca6c`, `8b0a662`, `b66b77d`. On `prod` only: `12ac193`, `a2a1b48`, `c0b5f7e`, `0c7f573`, `ccc5677`, `f4c2ee0` and `f123fae` (review fixes, 2026-12-10)
- **Touches:** frontend only, no API or DB change. `frontend/src/views/planner/`, plus shared files: `router/index.ts`, `Navigation.vue`, `ContentAuth.vue`, `stores/tasks.ts`, `stores/projects.ts`, `TaskDetailView.vue`, `FilterPopup.vue`, `Filters.vue`, `quickAddMagic/textCleanup.ts`, `i18n/lang/en.json`, `tests/e2e/planner/`

## Context

Vikunja had no view that schedules tasks from all projects on a time grid.

## Decision

A standalone `/planner` page built on the existing start, end and due dates and the v2 tasks endpoint:

- Week and day views with a zoomable hour grid, an all-day row and a month grid (`47dca6c`).
- Drag unscheduled tasks from a sidebar onto the grid; drag to move, resize or unschedule.
- Cross-project, using the standard task filter in the sidebar; an overdue list; view settings per device.
- `g c` opens the planner (`g l` is taken by the list view).

Added on `prod` only, after the PR was opened:

- Quick mark-as-done check on planner items (`a2a1b48`, `c0b5f7e`).
- Repeating tasks are projected with the shared repeat calculation from [0005](0005-calendar-repeat-units.md)
  (`12ac193`, `0c7f573`), including tasks with only a due date (`ccc5677`).
- Review fixes (`f4c2ee0`): dropping a sidebar task back on the sidebar no longer clears its dates; the month
  grid shows the whole last day; dragging an all-day chip to another day keeps the task's time and span; blocks sit
  at their clock time on days with a clock change; only the primary mouse button drags; scrolling during a drag
  counts; a second toggle of the same task waits for the first; undoing a repeating task's completion restores only
  what the completion changed.
- Second round of review fixes (`f123fae`):
  - Touch: holding a block still for 350 ms picks it up, moving first scrolls the grid as before. The resize handle
    never scrolls. Before, a finger on a block scrolled and the browser cancelled the drag.
  - Blocks shorter than a slot are drawn a slot tall and are now packed into columns by that height, so short
    back-to-back blocks no longer cover each other.
  - The grid's fetch bounds and the overdue cutoff are sent as instants of this browser's days. They were bare dates,
    which the API reads in the account's time zone, so with a different browser zone hours were missing at one edge.

## Alternatives

Not recorded.

Keyboard support for the planner (`dccd4d8`, branch `feat-planner-keyboard`) was written in August 2026 and is not
merged.

## Upstream impact

- If #2957 merges, upstream has the planner: sync fork `main` to upstream and drop the separate planner merge from
  `prod` (see the `sync-prod` skill). The `prod`-only additions above then need their own upstream PR or stay fork-only.
- The prod-only additions depend on 0005, so they cannot go upstream before it.
