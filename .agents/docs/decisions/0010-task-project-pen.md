# 0010: Change a task's project from a pen in the breadcrumb

- **Status:** In prod
- **Date:** 2026-12-09
- **Branch:** `feat-task-project-pen`
- **Upstream:** Upstream candidate, not offered. Stands on its own.
- **Commits:** `ca3f72c`, `6c66021` (review fix, 2026-12-10: the task is fetched again after the move, so its bucket in
  the new project shows at once)
- **Touches:** frontend only: the project breadcrumb in `frontend/src/views/tasks/TaskDetailView.vue`.

## Context

Moving a task to another project from the task detail meant opening the "…" menu, choosing "Move" and then using a
search box further down the page. The owner called it a painful workflow and asked for a pen next to the project,
like the one next to the bucket.

## Decision

A pen button sits after the project breadcrumb, before the bucket, styled like the bucket's pen and shown only with
write access. It swaps the breadcrumb for a project search with the current project left out. Picking a project moves
the task right away; Esc or a click outside cancels. The "Move" entry in the "…" menu stays.

## Alternatives

Not recorded. Open follow-ups:

- No e2e test covers the pen yet.
- After a move the breadcrumb showed "No bucket" for the task. Not checked whether the old "Move" does the same.

## Upstream impact

Upstream changes to the breadcrumb or the "Move" section in `TaskDetailView.vue` can conflict. The planner also edits
that file (see [0001](0001-planner-view.md)).
