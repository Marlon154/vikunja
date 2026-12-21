# 0005: Calendar repeat units

- **Status:** In prod
- **Date:** 2026-12-07
- **Branch:** `feat-repeat-calendar-units`
- **Upstream:** Upstream candidate, not offered. Large: a migration, new API fields and a redesigned editor.
- **Commits:** `cbee296`, `d712ace`, `dd9dc2c`, `90cfe6c`, `d92b1e3`, `b700439`, `2c3df45`, `e095ce5`, `81dbda9`,
  `762aadf`, `e6fc5a8`, `7552387`, `4aed028`, `4032d9e`, `46b29d4`, `8ea1a09`; review fixes of 2026-12-10: `9056cd6`,
  `6c66021`, `1d3a801`, `394e596`
- **Touches:**
  - **Migration `pkg/migration/20261207095036.go`:** adds `repeat_unit`, `repeat_interval`, `repeat_weekdays`,
    `repeat_from_completion` and `repeat_anchor_day` to tasks and `work_days` to users, and converts existing repeats.
  - **Migration `pkg/migration/20261210164319.go`** (`394e596`): adds `repeat_clock_shifted` to tasks, a
    server-only column (not in the API).
  - New task fields: the five above, plus read-only `repeat_work_days`, `repeat_time_zone`, `repeat_subtasks_default`
    and writable `repeat_subtasks`. New user settings: `work_days`, `keep_subtasks_on_repeat` (optional in requests
    since `394e596`: a client that does not send it leaves it unchanged).
  - `repeat_unit` can be filtered and sorted on.
  - `pkg/models/task_repeat*.go`, CalDAV RRULE export, Todoist, Microsoft To Do and Kaneo importers, the repeat editor,
    quick add, general settings, `frontend/src/helpers/repeat.ts`, shared test vectors in
    `pkg/models/testdata/repeat_vectors.json`.

## Context

Upstream repeats are a number of seconds (`repeat_after`) plus a mode for "monthly" and "from current date". That
cannot express workdays, chosen weekdays or yearly repeats; day repeats drift by an hour across daylight saving
changes; and "every 2 months" is 60 days.

## Decision

- Repeats are a calendar unit and an interval, computed by one pure function in Go with a TypeScript port that runs
  the same test vectors, so the two cannot drift apart.
  - Day and week units keep the time of day across daylight saving changes.
  - Month and year units clamp to the month's last day and return to the anchor day afterwards.
  - Weekday repeats use a bitmask every N weeks; no days set means the creator's work week.
  - Missed occurrences are skipped; "from completion" counts from the completion day.
- Repeats are computed in the task creator's time zone and work week, and tasks tell clients which ones apply.
- Users get a work week setting (Monday to Friday by default).
- Older clients keep working: requests without `repeat_unit` (API v1, older apps, CalDAV) are read through
  `repeat_after` and `repeat_mode`, and calendar writes keep those legacy fields in sync.
- When a repeating task repeats, its subtasks reopen and move with it, unless the task or the creator's setting says
  to keep them.
- CalDAV exports RRULEs; the importers map recurrences to calendar units.
- Review fixes of 2026-12-10:
  - `9056cd6`: a full update that echoes the stored calendar repeat but changes `repeat_after` or `repeat_mode` is a
    legacy edit (API v2 PATCH sends the merged task); a subtask in an archived or inaccessible project no longer
    blocks completing its repeating parent; moving a task to another project while marking it done repeats it once,
    not twice; an anchor day that no longer fits the date is replaced; duplicating a task or project keeps the anchor
    day and drops repeat settings that would fail validation.
  - `6c66021`: the task detail follows dates and repeat settings that changed on the server instead of saving its
    stale copy back; lists, details and boards are fetched again after a task repeated or moved buckets.
  - `1d3a801`: the CalDAV week start of a weekday repeat moves with its days; the Todoist importer reads dates
    without a time or zone in the importing user's time zone.
  - `394e596`:
    - A time that falls into the hour the clocks skip in spring sits after the gap for that one occurrence and
      returns to its own time on the next. `repeat_clock_shifted` remembers which of a task's dates were moved that
      way; before, the time stayed an hour late for good. Absolute reminders are not covered.
    - A subtask reopened by its parent's repeat goes back to its default bucket even when that bucket is full. The
      bucket limit used to fail the whole completion.
    - A settings update without `keep_subtasks_on_repeat` keeps the stored choice. Older clients reset it to off.
    - CalDAV: a monthly or yearly repeat whose day differs between the creator's zone and UTC is exported exactly
      where an RRULE can say it (`BYMONTHDAY` on the shifted day, or counted from the month's end). A repeat on the
      29th to 31st seen a day off has no exact RRULE and stays the closest one that never skips a month.

## Alternatives

Not recorded.

## Upstream impact

- **Both migrations are fork-only and cannot be undone by deploying plain upstream.** Back up the database before
  deploying them. The first one's commit says it was tested on SQLite only; the second was run on SQLite only too.
  MySQL and PostgreSQL still need a run.
- Upstream migrations are ordered by their timestamp ID, so new upstream migrations run after ours; watch for upstream
  adding columns with the same names.
- Upstream changes to `task_repeat.go`, `tasks.go`, the repeat editor or the importers conflict with this.
- Planner projection ([0001](0001-planner-view.md)) depends on `helpers/repeat.ts`.
- Error code `ErrCodeInvalidTaskRepeatRule` was 4044 until the 2026-12-18 sync, when upstream took 4044
  (`ErrCodeTaskReferenceDoesNotExist`); it is 4047 now.
- The 2026-12-18 sync brought upstream's `isRecurringTask()` (repeat_after/monthly only); its callers
  (`useTaskCompletion`, `KanbanCard`, `SingleTaskInProject`) use our `isRepeatingTask()` instead, so calendar units count.
- 2026-12-21 sync: upstream's new Todoist storage-budget test called `convertTodoistToVikunja` without our
  `*time.Location` argument; fixed in the test (`5785a06`).
