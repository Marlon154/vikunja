# 0001: Cross-project planner view

- **Status:** In prod
- **Date:** 2026-06-23
- **Branch:** fork `main` (planner commits); later additions straight on `prod` via feature branches
- **Upstream:** Offered upstream as go-vikunja/vikunja#2957. Fork `main` is the head of that PR: never push to it while the PR is open.
- **Commits:** on fork `main`: `5809b51`, `96451e2`, `cc7c596`, `848833d`, `7866e11`, `b858607`, `9416d7b`, `47dca6c`, `8b0a662`, `b66b77d`. On `prod` only: `12ac193`, `a2a1b48`, `c0b5f7e`, `0c7f573`, `ccc5677`, `f4c2ee0` and `f123fae` (review fixes, 2026-12-10), `0ab6620` (task duration, see [0011](0011-task-duration.md)), `034e0c4`, `57b44f1` and `b655261` (undo, phones, 2026-12-11); settings in the account, work week, project view, URL state and read-only tasks: see [0012](0012-planner-project-view.md); `5fe63b4`, `238c91b` and `6835e4c` (grid actions and done toggle moved into composables shared with the dashboard, see [0013](0013-dashboard-focus-day-plan.md)); merge `2f1ab64b5` with `3aff00d3b`, `357885484`, `1023e8e62`, `79d01d4c7`, `dab2b62b7` and `8195ba553` (month view and drag fixes), and `9c4c58156` (keyboard), with the review fixes `d529ce3e8`, `1e347329a`, `420d046dc`, `609180278` and `b54cd15f3` (2027-01-01)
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

- Undo, phones and load (`034e0c4`, `57b44f1`, `b655261`, branch `ccr-e46d009a-7amndu`):
  - Saves made by dragging, resizing or unscheduling offer Undo, which puts back the dates and duration they changed.
    One toast at a time (shared `success()` in `message/index.ts` gained an optional toast `id` for that).
  - Phones (≤ 768 px): the week shows 3 days from the anchor day, whatever the full-week setting (the owner left the
    number to us). The task list is a bottom sheet. A task can be picked in the list with a button and placed with a tap
    on a time or a day, on every screen size. A quick sideways swipe on the grid turns the page. "Today" scrolls to
    the current time. The grid and sheet keep clear of the bottom banners.
  - Every day header shows the time planned on it, red when it is more than the working hours. The sidebar shows what
    the unscheduled tasks add up to.
  - Dragging or resizing near the top or bottom of the grid scrolls it. Short blocks show time and title on one line,
    narrow ones drop the project, the resize grip shows on hover or touch only. Month chips on phones drop the done
    check.

- Month view and dragging (2027-01-01): an opened day stays open when something changes, a task that ends at midnight
  stays on its own day, a task dropped on a day keeps its time, and short repeats are shown to the end of a six-week
  month. Dragged tasks have a data type of their own, so other dragged text is no longer read as a task id.
- Keyboard (`9c4c58156`, ported from `dccd4d8`, branch `feat-planner-keyboard`): on a focused block the arrows move it,
  Shift and Ctrl change its length, and Delete unschedules it. A cursor on the grid creates a task in a free slot or
  places one from the sidebar. All keys are in the shortcuts dialog. A run of key presses is one save and one Undo. Unlike
  the original, it saves through `usePlannerGridActions`, so the rules for access, duration and the deadline
  ([0026](0026-deadline-and-plan.md)) apply. All-day tasks and month chips can only be opened by keyboard, and
  the overview's Day plan only has the cursor.

## Alternatives

Not recorded for the original planner.

Since 2026-12-14 ([0012](0012-planner-project-view.md)): the settings live in the account, there is a work week
mode, the planner is also a project view, date and mode are in the URL, and read-only tasks can't be dragged. That
closes "no URL state" and, through planner views on saved filters, mostly "the grid ignores the sidebar filter".

Since 2026-12-21 ([0014](0014-task-relations.md)): the planner shows task relations, plans a parent's subtasks and
warns about the wrong order.

Open follow-ups noted on 2026-12-11: the grid ignores the sidebar filter; no conflict warning, free-slot search or
auto-scheduling; no shading of hours outside the working day; single occurrences of a repeating task cannot be moved;
no planned-versus-tracked time; no date picker and no URL state for date and view; no bulk move; no project chooser in
the create modal; the month view shows no times and has no swipe; no calendar export of the plan.

## Upstream impact

- Since 2027-01-01 planning no longer changes the due date, see [0026](0026-deadline-and-plan.md).
- If #2957 merges, upstream has the planner: sync fork `main` to upstream and drop the separate planner merge from
  `prod` (see the `sync-prod` skill). The `prod`-only additions above then need their own upstream PR or stay fork-only.
- The prod-only additions depend on 0005, so they cannot go upstream before it.
- 2026-12-18 sync: upstream's vueuse 15 dropped `useNow({interval})`; `CalendarDayColumn.vue` now uses a
  `useIntervalFn` scheduler. Upstream's new `max-depth` lint rule flags `helpers/dayLayout.ts`; it is recorded in
  `frontend/eslint-suppressions.json`.
