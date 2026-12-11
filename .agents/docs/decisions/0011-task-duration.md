# 0011: Task duration

- **Status:** In prod
- **Date:** 2026-12-10
- **Branch:** `ccr-e46d009a-7amndu`
- **Upstream:** Upstream candidate, not offered. The API field and migration stand on their own; the planner side
  depends on [0001](0001-planner-view.md).
- **Commits:** `961d1e9` (API and migration), `79c642e` (web test expectations), `0ab6620` (frontend and planner)
- **Touches:** **Migration** `20261210214823` (`tasks.duration`, bigint not null default 0). New API field
  `duration` on tasks (v1 and v2), sortable and filterable, copied on duplicate. `pkg/models/tasks.go`,
  `task_collection_sort.go`, `task_duplicate.go`, yaegi symbols. Frontend: generated client, task write and offline
  outbox fields, quick add magic, `TaskDetailView.vue`, the planner.

## Context

Tasks had no length of their own. The planner gave every task dropped on the grid the default slot length, so a
2-hour task blocked one hour until it was resized by hand. The owner asked for a duration so that adding a 2-hour task
blocks 2 hours in the planner.

## Decision

- `duration` is the planned length in seconds; 0 means none. The server validates it (0 to 10 years) and stores it as
  sent. It does not derive it from `start_date` and `end_date`. A full update with 0 clears it, like `percent_done`.
- The owner chose to keep duration and planned block in sync, and the frontend does that: dropping a task on the grid
  makes a block of its duration (or keeps the default as its duration when it has none), resizing a block updates the
  duration, unscheduling keeps the length. In the task detail, changing the duration moves the end date when the task
  has a slot or a start time, and changing the dates of a slot updates the duration.
- Quick add understands `for 2h`, `for 45 min`, `for 1h30`, `for an hour`, … The word `for` and a unit are required, so
  plain numbers in titles are left alone. The owner picked this syntax.
- The sidebar shows each task's duration and can sort by it.

## Alternatives

- Deriving the duration on the server from start and end: not done, so clients that do not know the field keep
  working and the field means the same with or without a slot.
- CalDAV is unchanged: it already maps end minus start to DURATION, and a CalDAV update keeps the stored duration.
- The Gantt chart does not use the duration. Open follow-up.

## Upstream impact

Upstream migrations dated after `20261210214823` are fine; one with the same name or another `tasks.duration` column
would conflict. Upstream changes to `validateTaskLimits`, the update column list in `tasks.go` or the sort field list
need the field carried along. `pkg/webtests/task_collection_test.go` hard-codes response JSON with `"duration":0`.
