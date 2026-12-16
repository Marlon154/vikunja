# 0012: Planner as a project view, settings in the account, work week

- **Status:** In prod
- **Date:** 2026-12-14
- **Branch:** `feat-planner-settings-views` (with `feat-planner-settings-sync`, `feat-planner-work-week` and
  `feat-planner-view-backend` merged into it)
- **Upstream:** Fork only. go-vikunja/vikunja#2957 offers only the standalone `/planner` page; the project view needs
  an API and DB change upstream has not asked for. Could be offered later as its own PR.
- **Commits:** `5fe7d18`, `0fc3e3d`, `4d6d520`, `3ff2b78`, `8b05ae8`, `2ce26c2`, `6b18c7c`, `7cbd0d6`, `10c87e1`,
  `89599f1`, `ed917fa`, `c49bd7b`, `05cf1f0`; merged into `prod` by `0ab188e`
- **Touches:**
  - **Migration** `20261214123341`: new nullable column `project_views.planner_show_busy`, and a Planner view
    inserted for every existing project and saved filter that has none.
  - New view kind `planner`, stored as **100** (`ProjectViewKindPlanner` in `pkg/models/project_view.go`), new view
    field `planner_show_busy` (v1 and v2), default views of new projects and saved filters gain Planner at position
    500 (`DefaultProjectViews`). Generated frontend client and yaegi symbols regenerated.
  - Account frontend settings gain `frontend_settings.planner` (no API change, the field is free JSON).
  - Frontend: `views/planner/` (page split into `PlannerView.vue` and `PlannerBoard.vue`), `components/project/views/ProjectPlanner.vue`,
    `ProjectView.vue`, `ProjectWrapper.vue`, `ViewEditForm.vue`, `ContentLinkShare.vue`, `GeneralSettingsForm.vue`,
    `AddTask.vue`, `client/offline/outbox.ts`, `client/queries/account.ts` and `settingsPatch.ts`,
    `helpers/plannerSettings.ts`, `helpers/userSettings.ts`, `constants/projectView.ts`, `i18n/lang/en.json`,
    e2e tests in `tests/e2e/planner/`.

## Context

The planner ([0001](0001-planner-view.md)) kept its settings per device and existed only as a cross-project page,
while List, Gantt, Table and Kanban are views of a project. Tasks from projects the user can only read could be
dragged, and the save then failed.

## Decision

Settled with the owner in a design interview on 2026-12-14.

- **Settings in the account** (`frontend_settings.planner`): working hours, default duration, slot length, week shape,
  days to show, show done, show overdue, sidebar sort and the busy-time default. Zoom, sidebar visibility and
  month/week/day mode stay per device. Settings → General has a Planner section with all of them; the planner's cog
  keeps only what is changed while planning (week shape, days, slot length, show done, show overdue, busy time) and
  saves 500 ms after the last change. The first device that opens the planner copies its old local values into the
  account; other devices drop theirs. Known gap: two devices opening it for the first time at the same moment can
  overwrite each other's import.
- **Offline:** account settings changes, including the Settings → General Save, join the offline queue
  ([0007](0007-offline-mode.md)), merged per key, sent in order when back online.
- **Work week** (week shape Full week / Work week / Number of days, from the account's work days): days off fold into
  30 px strips with bars at their tasks' times and a count. A click, the keyboard, or a dragged task held over a strip
  for 500 ms opens the day; it folds again on page turn, Today or a mode change. Phones show 3 work days with strips
  between them. The month draws non-work weekdays as narrow columns with bars and a count, widened by a click for the
  month shown. Day view unchanged. Design chosen from four mockups (variant A).
- **Planner project view**, kind `planner`. Scoped to the view's tasks (the view filter applies), sidebar, overdue
  list and day totals included; new tasks go into the project, on a saved filter into the default project (which
  also fixes add-task on saved filters, which threw before). Subprojects use the shared toggle of List and Gantt.
  Every project and saved filter gets one, placed last; imports that bring their own views and the Favorites pseudo
  project do not.
- **Busy time** in project views: the user's scheduled tasks from other projects show as faded, read-only blocks and
  count in the day totals. The account setting is the default; a view overrides it with Default / On / Off
  (`planner_show_busy` null/true/false) in the view's settings.
- **URL state** on `/planner` and in project views: `?date=YYYY-MM-DD&mode=month|week|day`, updated with
  `router.replace`; without it, today and the device's remembered mode.
- **Read-only tasks**, also on `/planner`: tasks whose project the user can only read (by the project's
  `max_permission`) or in a read-only link share cannot be dragged, resized, unscheduled, checked or picked; clicking
  opens them. A read-only view creates nothing on empty time.

## Alternatives

- Kind number: 4 would follow upstream's numbering, but a later upstream kind 4 would silently take over the stored
  rows; 100 avoids that. Name `planner` over `calendar`, so an upstream calendar view would not clash either.
- Planner views only by hand, or only for new projects: rejected by the owner in favour of every project.
- Busy time as a URL toggle, or only on the view: rejected for account default plus view override.
- Collapsed days: one strip for the whole weekend, strips only on days with tasks, or a chip above the grid (variants
  B–D): rejected for variant A.
- Settings only in the cog, or none in the cog: rejected; workday settings live on the settings page, view toggles in
  both.

Open follow-ups: the planner view's `include_subprojects` is not kept in the view filter store when switching views;
no e2e test for link shares or saved-filter planner views (unit tests only); the migration was tested on SQLite and
Postgres 16, not on MySQL/MariaDB; switching from the phone's work-day week to day view can land on a day off; other
`Dropdown` menus may share the hover-bridge click bug fixed for the cog in `c49bd7b`.

## Upstream impact

- Other clients (upstream frontend, mobile apps) receive `view_kind: "planner"` on every project and do not know it.
  If the fork is dropped, delete the views with `view_kind = 100` first; upstream marshals them as `null`.
- `DefaultProjectViews` and the view kind enum are upstream code: syncs touching `pkg/models/project_view.go` may
  conflict. Keep kind 100 and the Planner entry at position 500.
- If upstream adds its own planner or calendar view, map or migrate the fork's views to it instead of keeping both.
- If go-vikunja/vikunja#2957 merges, this record still applies on top of it.
