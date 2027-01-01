# 0023: Quick timers

- **Status:** In prod
- **Date:** 2027-01-01
- **Branch:** `feature/board-card-timers`, ported from `claude/relaxed-allen-6iq8g2` (`6ebe49732`, `ee4e6a4ad`)
- **Upstream:** Upstream candidate, not offered. Needs the time tracking feature, see
  [0002](0002-no-license-pro-features.md).
- **Commits:** merge `7b05249f1`; `e31c4e23a` (feature), `5088f78c9` and `2f9dc4cbf` (project header), `123462f43`
  (place on the overview), `bb3018efb` and `f10685c16` (German), `4a9503a83` (label), `52cbd6b55` (e2e);
  review fixes `5e09b98d5` and `6bd56ad51`
- **Touches:** Frontend only. New key `quick_timers` in `frontend_settings`. `ProjectWrapper.vue`, `Home.vue`,
  `TimeEntryList.vue`, `ProjectSettingsDropdown.vue`, `useTimeTracking.ts`, `client/queries/account.ts`.

## Context

Starting a timer took a form. The owner wanted one click for things they do often, such as coding and reading, also
without a task.

## Decision

- A quick timer is a name and, if wanted, a project. One click starts it, a second click stops it, and starting another
  one ends the first. The defaults are Code and Read; an emptied list stays empty.
- The buttons are below the quick add box on the overview, on the time tracking page and in the header of every project,
  where the time is booked on that project. Phones show a stopwatch menu in the header instead.
- A project's menu can start a timer, and every finished entry has a "Start again" button.
- The list is `[{title, project_id}]`; `project_id` 0 means any project.
- A timer keeps its project while that is in the trash or no longer shared. The button is hidden meanwhile and the editor
  says "Project not available".
- Hidden without the time tracking feature and for link shares.

## Alternatives

- A row of its own between the greeting and the tabs, as on the source branch: not done, it pushed the tabs down.
- Inside one tab: not done, the timers should work on all of them.
- Known limits: the default names follow the interface language until the list is edited for the first time. In a narrow
  header the timer buttons give way first; the stopwatch menu always has all of them.

## Upstream impact

`ProjectWrapper.vue` has a `.switch-view-actions` box around the header slot, and `checkOverflow` measures the view
buttons instead of the whole switcher. Take care there when upstream changes the header.
