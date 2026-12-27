# 0020: Collapse subtasks, and hide done ones where done tasks are hidden

- **Status:** In prod
- **Date:** 2026-12-27
- **Branch:** worked on `prod` directly
- **Upstream:** Upstream candidate, not offered. The server fix stands on its own. The Kanban part builds on
  [0014](0014-task-relations.md), and the list part on the fork's `listViewTaskTree.ts`.
- **Commits:** `ce6716d` (done subtasks, server), `075b9f5` (collapsing)
- **Touches:** `pkg/models/task_search.go`: `expand=subtasks` returns fewer tasks when the filter only matches open ones,
  on `/api/v1` and `/api/v2`. No migration, no config key. New `SubtaskToggle.vue` and `useCollapsedSubtasks.ts`; edits in
  the list and Kanban views, `listViewTaskTree.ts` and `kanbanSubtasks.ts`. E2E: `collapse-subtasks`.

## Context

The owner found that subtasks take up much vertical space, and that done subtasks stayed in the list although done tasks
are hidden there. The list view filters by `done = false`, but expanding subtasks fetched every one of them whatever the
filter said.

## Decision

- **Collapsing**: a task with subtasks shown below it in the list, or below its card in the same Kanban column, has a
  button with the number of done subtasks that folds away everything below it. What is collapsed is kept in the browser
  (`collapsedSubtasks` in localStorage) and shared by the list and the board.
- Collapsed subtasks can't be selected, so a range across them doesn't bulk edit tasks nobody sees.
- On the board they are hidden but stay in the column's order, so dropping a card next to a collapsed parent keeps its
  group together. A column that gets too short to scroll loads its next cards.
- **Done subtasks**: when no done task can match the filter, expanding leaves done subtasks out. Any other filter still
  brings all subtasks along, also those that don't match it. An open task below a hidden done one is a row of its own, as
  it already was below a done top-level task.

## Alternatives

- **Hiding done subtasks in the frontend.** Not done: it doesn't know the whole filter, which the server puts together from
  the view, the saved filter and the request.
- **Applying the whole filter to subtasks.** Not done: showing subtasks that don't match, below a parent that does, is
  intended and tested.
- Known limits: the planner's sidebar stacks subtasks too and can't collapse them. The collapsed state doesn't follow the
  user to another device. A task made a subtask of a collapsed one disappears into it; only the count shows it.

## Upstream impact

Upstream changes to `fetchAccessibleSubtasks` or the root condition in `task_search.go` need care: open tasks below a
hidden done one only show up because the root condition returns them. For the views, see [0014](0014-task-relations.md).
