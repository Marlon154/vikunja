# 0027: Show how far projects are

- **Status:** In prod
- **Date:** 2027-01-01
- **Branch:** `feature/project-progress`
- **Upstream:** Upstream candidate, not offered. The Focus and Day plan parts depend on
  [0013](0013-dashboard-focus-day-plan.md).
- **Commits:** merge `af2c8a7e7`; `3788a596a` (`percent_done` check), `f0aad339d` (API), `c34978e19` (query), `0190ed738`
  (Tomorrow card), `2565bc89c` (done today), `daa16d2c6` (projects), `b31c85747` (subtasks), `4eb5219d8` and
  `cf24f4a5b` (progress bars); review fix `e83f06c13` (time zone of overdue tasks)
- **Touches:** New route `GET /api/v2/projects/progress`, no migration. `percent_done` outside 0 to 1 is refused when a
  task is created or the value changes. Frontend: Focus, Day plan, project cards, task detail, table, `ProgressBar.vue`.

## Context

Nothing showed how far a project is, and progress looked different in every view, down to "28.999999999999996%".

## Decision

- The route returns for many projects at once: all, done and overdue tasks, the planned time of open tasks and the next
  due date. Without ids it covers every project the user can read that is not archived. Projects they can't read are left
  out without an error, so the answer doesn't reveal that they exist. Subprojects are not added up.
- Focus ("Last viewed") and the project cards show "6 of 14" and a thin bar.
- The Day plan has a Tomorrow card that says how full the next day is. Focus can open the tasks done today and reopen one.
- `helpers/progress.ts` rounds for every view. 100% is kept for what is finished.
- The check of `percent_done` skips values that didn't change, so tasks that hold an old bad value stay editable.
  Imports are not checked.

## Alternatives

- `expand` on the project list: not done. That list is cached for long, and the counts change with every task.
- Two count requests per project from the browser: not done, too many requests.
- `minimum`/`maximum` on the API field: not done, it would break every PATCH of a task that holds a bad value.
- **Offered, not decided:** a week overview, a progress view per project with a forecast, one progress for a task that can
  come from its subtasks, and a weekly review. Concepts for all four are on a design canvas.

## Upstream impact

`validateTaskLimits` and `accessibleProjectIDsCond` are shared with upstream code. Regenerate the client and the yaegi
symbols instead of merging them.
