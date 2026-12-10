# 0008: Changing a task's start date moves its end date

- **Status:** In prod
- **Date:** 2026-12-08
- **Branch:** `fix/start-date-moves-end-date`
- **Upstream:** Upstream candidate, not offered. Stands on its own.
- **Commits:** `1d5cb11`, `6c66021` (review fix, 2026-12-10: the end date keeps its clock time when the move crosses a
  clock change)
- **Touches:** frontend only: `frontend/src/views/tasks/TaskDetailView.vue` and its test.

## Context

The planner and Gantt drags move a task's start and end together, but the start date picker in the task detail
sidebar changed only `start_date`. Moving the start past the end left a task that ends before it starts, and the API
does not reject that.

## Decision

When a task has both a start and an end date, changing the start moves the end by the same amount, so the duration is
kept, as calendar apps do. Setting a first start date, or clearing it, leaves the end date alone.

## Alternatives

- **Also move the due date.** Not done: a due date is usually a fixed deadline that should not follow the work
  window. Open for the owner to revisit; it is a one-line change in `shiftEndDateWithStart`.
- **Only push the end date when the new start passes it.** Not done: it keeps an invalid-looking range from forming,
  but shrinks the duration silently, unlike the planner and Gantt.
- **Reject an end before the start in the API.** Not done: it would not keep the duration, and it changes the API for
  every client.

## Upstream impact

None expected. Upstream changes to the date pickers in `TaskDetailView.vue` can conflict.
