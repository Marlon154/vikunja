# 0026: The due date is the deadline, start and end are the plan

- **Status:** In prod. Steps 1, 2 and 5 of the plan; steps 3 and 4 are open.
- **Date:** 2027-01-01
- **Branch:** `feature/planner-dates-keyboard`
- **Upstream:** Upstream candidate, not offered. Most of it depends on [0001](0001-planner-view.md) and
  [0013](0013-dashboard-focus-day-plan.md).
- **Commits:** merge `2f1ab64b5`; `dff0b63ce` (TickTick), `867f2949b` (task detail), `06959b420` (planner),
  `6b94a7844` (overdue rule), `c2f180f4f` (defer), `795e7f17e` (Upcoming, Coming up); review
  fixes `42e13321d`, `1c8eab19a`, `08471ed84`, `820f80409`, `822f31b94`, `87e2ff27d`, `3119efd7b`, `867455768` and
  `824e06808`
- **Touches:** No migration, no API change. New `frontend/src/helpers/taskDates.ts` with shared test cases in
  `pkg/models/testdata/task_date_vectors.json`; the planner, Focus, Day plan, Upcoming, Defer, bulk edit, the list and the
  board. `pkg/modules/migration/ticktick`. The planner's `helpers/overdue.ts` is gone.

## Context

Planning a task changed its due date, so a deadline could get lost by dragging. Every view had its own idea of
"overdue", and a task due today was red from midnight on.

## Decision

- `due_date` is the deadline. `start_date` and `end_date` are the plan. Planning writes only the plan.
- If a plan ends after the deadline, the planner says so and offers to move the deadline too.
- Only a passed deadline makes a task overdue, everywhere. A due date without a time counts until that day is over. Until
  step 3, 00:00 and 23:59 both mean "the whole day".
- A time slot that passed is a "missed plan", with a group of its own in the planner and its own text in Focus.
- Defer and the bulk due date move all dates of a task by the same number of days.
- Upcoming and "Coming up" list planned tasks too, each task once.
- A task with only a due date counts as unplanned. It is listed in the planner's sidebar, and "Plan the subtasks?" includes
  it.
- Saves of one task are sent one after the other, app-wide (`updateTaskMutationOptions`). The server reads and rewrites the
  whole task for each PATCH, so two at once could lose a change. Two tabs or devices still can. If the
  connection drops meanwhile, a waiting change is refused with a message or queued, never reported as saved.

## Alternatives

- One filter with "or" for Upcoming: `include_nulls` applies to every condition, so tasks lacking either date would
  match. Upcoming sends a second query instead.
- An API to shift many tasks by days: not needed yet. Bulk edit sends one request per planned task after the due dates,
  so it is not atomic.
- **Open:** steps 3 and 4, a `due_day` field of its own. That rewrites stored due dates, so it needs a backup and the
  owner's go-ahead. Until then the server (reminder mails, filters such as `due_date < now`) treats a day without a time as
  passed from midnight on.
- The Gantt chart still changes the due date of a task without an end date when its bar is dragged.

## Upstream impact

Upstream still has `shouldInitEndDateFromDueDate` in `helpers/task.ts`, called in `TaskDetailView.vue`, and sets
`EndDate` from the due date in `ticktick.go`. Any new "due date before now" check should use `isOverdue`.
