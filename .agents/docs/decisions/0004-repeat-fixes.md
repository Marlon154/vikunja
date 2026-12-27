# 0004: Repeat bug fixes

- **Status:** In prod
- **Date:** 2026-12-07
- **Branch:** `fix-repeat-bugs` (merged into `prod` through `feat-repeat-calendar-units`)
- **Upstream:** Upstream candidate, not offered. The fixes stand on their own, without 0005.
- **Commits:** `fdedd99`, `67f0ebd`, `71dfc4d`, `adbfba9`, `e37d711`, `d27995f`. The same six patches are on `prod`
  a second time as `0ac30e8`, `4bf1623`, `6b063ce`, `4949856`, `7eb9761`, `f268f19`; the content is identical.
- **Touches:** `pkg/models/task_repeat.go`, `pkg/models/tasks.go`, `pkg/models/error.go`, the Microsoft To Do importer,
  quick add, `isRepeatingTask()` in the frontend. **New error code `ErrCodeInvalidTaskRepeatMode = 4046`** (was 4043 until the 2026-12-18 sync).

## Context

Several repeat bugs in upstream:

- Quick add dropped yearly and multi-month repeats ("yearly", "every 2 months"): the task was created due today and
  never repeated.
- In the default repeat mode, a task completed more than one interval late moved its start, end and reminders further
  than its due date, so the start could land after the new due date.
- The Microsoft To Do importer matched recurrence types the Graph API never sends, so monthly and yearly tasks lost
  their repeat.
- An unknown `repeat_mode` was stored as sent: the task counted as repeating but never repeated.
- Monthly tasks showed no repeat icon on Kanban cards and read-only rows.

## Decision

- Quick add counts months and years as 30 and 365 days, like the importers; a plain "every month" keeps the exact
  monthly mode. (0005 later replaced this with real month and year units.)
- Only the reference date (due, else start, else end, else the earliest reminder) is caught up past now; every other
  date moves by the same amount.
- The To Do importer reads `absoluteMonthly`, `relativeMonthly`, `absoluteYearly` and `relativeYearly`.
- Create and update reject `repeat_mode` values other than 0, 1 and 2 with error 4046.
- One shared `isRepeatingTask()` helper in the frontend mirrors the backend's `Task.isRepeating`.

## Alternatives

Not recorded.

## Upstream impact

- Error code 4043 was the next free task error code upstream when this was written. Upstream then took 4043
  (`ErrCodeBulkTaskUpdateTooManyTasks`), 4044 (`ErrCodeTaskReferenceDoesNotExist`) and 4045
  (`ErrCodeBulkTaskSelectionConflict`), so the 2026-12-18 sync renumbered ours to 4046, and
  `ErrCodeInvalidTaskRepeatRule` ([0005](0005-calendar-repeat-units.md)) from 4044 to 4047. If upstream adds 4046 or
  4047, renumber again on the sync. API clients that matched on the old numbers must follow.
- The duplicated commits are harmless, but expect both copies in `git log` and in conflicts.
- 2026-12-25 sync: `updateTaskBucket` had grown past the `gocyclo` limit and failed `mage check:golangci`. The choice of
  the bucket for the next repeat moved to `bucketForNextRepeat`, with no change in behaviour (`ce7387b`).
