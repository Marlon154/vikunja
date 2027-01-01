# 0013: Overview dashboard with Focus and Day plan tabs

- **Status:** In prod
- **Date:** 2026-12-16
- **Branch:** worked on `prod` directly
- **Upstream:** Upstream candidate, not offered. The Day plan tab and the planner refactors depend on the planner
  ([0001](0001-planner-view.md), [0012](0012-planner-project-view.md)); the durations in both tabs come from
  [0011](0011-task-duration.md).
- **Commits:** `5fe63b4` and `238c91b` (planner refactors, mechanical), `d9b725e` (dashboard), `5f2c073` (merge with
  [0012](0012-planner-project-view.md): access checks, account settings), `6835e4c` (the planner board uses the
  composable, mechanical), `91ba488` (e2e: the rename test looks at the last viewed list)
- **Touches:** Frontend only. `src/views/Home.vue` rewritten, new `src/views/home/`, `usePlannerGridActions.ts` and
  `useQuickDoneToggle.ts` split out of the planner page (now `PlannerBoard.vue`) and `usePlannerTasks.ts`, new CSS
  variable `--warning-text`
  in `colors.scss`, new `home.dashboard`, `home.focus` and `home.dayPlan` strings. E2E: new
  `tests/e2e/home/dashboard.spec.ts`; `overview.spec.ts`, `read-only-checkbox-overview.spec.ts`,
  `sidebar-resize.spec.ts`, `project-history.spec.ts`, `project.spec.ts` and `openid-login.spec.ts` follow the new page.

## Context

The overview was a greeting, the quick add box, last viewed projects and one list of undone tasks sorted by due date.
It did not say what mattered: an overdue urgent task looked like any other row, and nothing showed whether the day was
full. The owner asked for dashboard designs; a design canvas with four concepts (Focus, Day plan, priority matrix,
projects and people) was made, and the owner picked Focus and Day plan to build, and asked for the quick add box on
the Day plan too.

## Decision

- The overview has three tabs: **Focus** (default), **Day plan** and **All tasks**. The choice is kept in
  localStorage (`home-dashboard-view`). A `?labels=` link opens All tasks. The date, greeting, a one-line summary
  (overdue, due today, work left, done today) and the quick add box sit above the tabs, so quick add is on every tab.
- **Focus** ranks the open tasks that need attention today, each with the reason (DO NOW, overdue, due or planned
  today). The tiers are: DO NOW priority; overdue (due date passed, or a time slot that ended before today); due today
  or a slot starting today; due within 3 days; urgent priority; due within the week; later. Within a tier: priority,
  with an unset priority counted as medium, then the earlier deadline. Below it, what is due over the next 7 days,
  grouped by day. To the side: today's remaining work (task durations) against the working hours left, taken from the
  planner's day start and end; last viewed projects; up to three unread notifications. Focus follows the saved filter
  chosen for the overview, as the old list did.
- **Day plan** shows one day on the planner's grid, with a bar of planned against working time, a ranked queue of
  tasks without a time slot (due this week or undated) that can be dragged or picked into the day, and a suggestion
  for the next free gap. It is not scoped by the overview filter, like the planner page. It applies the planner's
  access rules from [0012](0012-planner-project-view.md): tasks in projects the user may only read are left out of
  the queue and cannot be moved on the grid, and empty time only creates a task where the default project allows it.
  Working hours, slot length, default duration and "show done" are the planner's settings from the account.
- **All tasks** is the previous list, unchanged.
- "Today" is the browser's day. Focus sends its date filters as instants and no time zone, so its query keys do not
  change when the account's time zone loads.
- To reuse the planner's grid behaviour, the drop, resize, create and pick handlers moved out of the planner page into
  `usePlannerGridActions`, and the done toggle with its undo into `useQuickDoneToggle`. The moves are mechanical; the
  access checks come in as `canEdit` and `canCreate` options, `onDropTask` returns the update's promise and the grid
  actions also return `startDrag`. The handlers were first moved out of `PlannerView.vue`. The project view work moved
  that page into `PlannerBoard.vue` with access checks added; after merging it, the board calls the composable too.
- Since 2027-01-01: one rule for overdue, missed plans and planned tasks in "Coming up"
  ([0026](0026-deadline-and-plan.md)); progress of the last viewed projects, tasks done today and the Tomorrow card
  ([0027](0027-project-progress.md)); quick timers in the header ([0023](0023-quick-timers.md)). A passed time slot no
  longer ranks as overdue.
- Since 2026-12-21, tasks that wait for another one rank last in both tabs, see [0014](0014-task-relations.md).

## Alternatives

- Priority matrix and projects-and-people overview (concepts C and D on the canvas): not built, the owner chose A and B.
- Dropping the old list: not done, so links with `?labels=` and users who want everything in one list keep it.
- The ranking is fixed; there are no user-set weights.
- Open follow-ups: the Day plan uses the planner's task hook, which sends the account time zone, so it refetches once
  when that loads. The gap suggestion only looks at the next
  free gap that fits.

## Upstream impact

Upstream changes to `src/views/Home.vue` (greeting, deletion notice, import hint, quick add prefill, label filter,
last viewed projects) have to be carried into the rewritten page by hand. `ShowTasks.vue` is untouched and still
renders All tasks and `/tasks/by/upcoming`. Upstream e2e specs that open `/` and expect `[data-cy="showTasks"]` or
`.single-task` will fail here; set `home-dashboard-view` to `all` in localStorage, as `overview.spec.ts` does.

2026-12-18 sync: `Home.vue` switched to `useNow({scheduler: cb => useIntervalFn(cb, 60_000)})` for vueuse 15.
2026-12-25 sync: `migrate/csv.spec.ts` had been failing on `/` for the reason above; it now sets `home-dashboard-view`
(`f0b1675`).
