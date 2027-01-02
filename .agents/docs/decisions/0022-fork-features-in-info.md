# 0022: Fork features in `/info`

- **Status:** In prod
- **Date:** 2026-12-31, merged on 2027-01-02
- **Branch:** `claude/vigilant-johnson-lgqmv6`
- **Upstream:** Fork only
- **Commits:** merge `0d4940c10`; `f7d0a69c0`. Follow-up: merge `7457e774b`; `9b6621786` (default in the frontend's
  config, the type check failed without it)
- **Touches:** New field `fork_features` in `/api/v1/info` and `/api/v2/info`, left out of the v1 docs.
  `pkg/routes/api/shared/info.go`, the generated client. No migration, no config key.

## Context

The fork's Android app (Marlon154/vikunja-app) also works with an upstream server. `/api/v2` refuses a request with a
field it does not know, so the app must not send a task's `duration` or calendar repeat, for example, to a server
without them. The version does not say which of them a server has: it is whatever the build was given.

## Decision

- `/info` lists the features a client has to know about before it uses their fields and routes: `calendar_repeats`
  ([0005](0005-calendar-repeat-units.md)), `task_duration` ([0011](0011-task-duration.md)), `planner_views`
  ([0012](0012-planner-project-view.md)) and `places` ([0019](0019-places.md)).
- The names are fixed: the app looks for them, and `TestInfoForkFeatures` pins them. A new feature that adds fields or
  routes the app should use gets a name of its own.
- A server without the field counts as one without the features. The app then hides what needs them.

## Alternatives

- Telling the fork by its version string: not done, it says nothing about which features a build has.
- Trying a request and reading the error: not done, the app works offline and sends its changes later, when it is too
  late to offer something else.

## Upstream impact

`VikunjaInfos` and `BuildInfo` in `info.go` get one more field at the end of theirs, next to `places`. When upstream
takes over one of the features, its name has to stay in the list as long as the app asks for it.
