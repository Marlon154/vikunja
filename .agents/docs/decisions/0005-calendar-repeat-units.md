# 0005: Calendar repeat units

- **Status:** In prod
- **Date:** 2026-12-07
- **Branch:** `feat-repeat-calendar-units`
- **Upstream:** Upstream candidate, not offered. Large: a migration, new API fields and a redesigned editor.
- **Commits:** `cbee296`, `d712ace`, `dd9dc2c`, `90cfe6c`, `d92b1e3`, `b700439`, `2c3df45`, `e095ce5`, `81dbda9`,
  `762aadf`, `e6fc5a8`, `7552387`, `4aed028`, `4032d9e`, `46b29d4`, `8ea1a09`
- **Touches:**
  - **Migration `pkg/migration/20261207095036.go`:** adds `repeat_unit`, `repeat_interval`, `repeat_weekdays`,
    `repeat_from_completion` and `repeat_anchor_day` to tasks and `work_days` to users, and converts existing repeats.
  - New task fields: the five above, plus read-only `repeat_work_days`, `repeat_time_zone`, `repeat_subtasks_default`
    and writable `repeat_subtasks`. New user settings: `work_days`, `keep_subtasks_on_repeat`.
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

## Alternatives

Not recorded.

## Upstream impact

- **The migration is fork-only and cannot be undone by deploying plain upstream.** Back up the database before
  deploying it. The commit says it was tested on SQLite only; MySQL and PostgreSQL still need a run.
- Upstream migrations are ordered by their timestamp ID, so new upstream migrations run after ours; watch for upstream
  adding columns with the same names.
- Upstream changes to `task_repeat.go`, `tasks.go`, the repeat editor or the importers conflict with this.
- Planner projection ([0001](0001-planner-view.md)) depends on `helpers/repeat.ts`.
