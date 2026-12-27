# 0014: Relate tasks by dragging, and use the relations

- **Status:** In prod
- **Date:** 2026-12-21
- **Branch:** worked on `prod` directly
- **Upstream:** Upstream candidate, not offered. The list, Kanban and quick add parts stand on their own; the rest
  depends on the planner ([0001](0001-planner-view.md), [0012](0012-planner-project-view.md)) and the dashboard
  ([0013](0013-dashboard-focus-day-plan.md)).
- **Commits:** `1cd5d90` (hold gesture, Kanban display, settings), `c382b16` (planner), `65644b5` (waiting tasks, next
  task), `bf3a00a` (quick add), `71f56d5` (e2e follow-up),
  `bb718fe` (names past a space and the keywords in the suggestions, 2026-12-27)
- **Touches:** Frontend only, no API or DB change. New key `task_drag` in `frontend_settings`. New
  `useTaskRelationHold.ts`, `useTaskRelationDrop.ts`, `nextTask.ts`, `taskRelations.ts`, `kanbanSubtasks.ts`,
  `taskDragSettings.ts`, `namedTask.ts`, `quickAddMagic/relationParser.ts`, `plannerRelations.ts` and
  `usePlannerRelations.ts`; edits in the list and Kanban views, the planner, Focus, Day plan, the quick add field and the
  general settings. E2E: `drag-to-relate`, `next-task`, `quick-add-relations` and `planner/relations`.

## Context

Relations could only be set in the task detail, one at a time, and nothing outside it used them. The owner asked for a
task to become a subtask when it is dragged onto another one and held there, and for ideas on using relations better,
also in the planner. They picked from a list of ideas and tried the hold timings on a prototype first.

## Decision

- **Hold to relate** (list and Kanban): holding a dragged task on the middle of another one for 400 ms makes it a
  subtask on drop; after 800 ms the drop can also mean "Do after", "Blocked by" or "Related". Moving more than 20 px
  starts the hold over, and only the middle 50 % of a task counts, its edges sort. The owner set these four numbers after
  trying the prototype, and wanted every user to be able to change them: Settings > General > Dragging tasks, where the
  gesture can be switched off too. Every such drop can be undone.
- **A task with subtasks** asks whether only the picked task or all of it moves; a setting fixes the answer. With "only
  this task" its subtasks stay with the parent it had, or become tasks of their own if it had none. Dragging a
  subtask out of its group detaches it.
- **Kanban** shows subtasks indented and connected below their parent when both are in the same column. In another
  column the card names its parent. Parents show how many subtasks are done.
- **Planner**: blocks, chips and rows name the parent and what a task waits for, and pointing at one outlines the tasks
  linked to it. Placing a parent on the time grid offers to plan its open subtasks back to back, in the order their
  relations ask for. A task planned before the end of one it waits for gets a warning that moves it behind on click.
- **Waiting tasks** (an open "blocked by" or "follows" task) come last in Focus and in the Day plan's queue, say what
  they wait for, and are never suggested for a free gap.
- **Next task**: completing a task names one that waited for it and now waits for nothing else, with buttons to open it
  or to choose a time for it (`/planner?plan=<id>`).
- **Quick add**: `under:`, `after:`, `blocked:` and `related:` with a title (quoted if it has spaces), an identifier or
  an id. Suggestions list open tasks. A name no task has stays in the title, at its end, and the preview says so.
- **Quick add, names past a space** (`bb718fe`): the list closed at the first space, and nothing offered the keywords.
  Now `related:Buy pa` and `related: buy` list tasks too, as long as an open task matches all that was typed; a pick
  puts the name in quotes. Right after a space Enter still creates the task, as the title may go on there. The keywords
  complete like dates do: Tab accepts, Enter creates. What is parsed did not change, so without a pick an unquoted name
  still ends at the space.

## Alternatives

- Moving the tasks that follow along when one is moved in the planner, marks for waiting tasks in the list and on
  Kanban, and dropping onto tasks in the planner's sidebar or calendar: offered, not picked by the owner.
- Known limits: planning subtasks does not work around blocks already there and runs on into the next work day. Dropping
  a parent on a whole day (all-day row, month) plans only the parent. Moving a parent to another Kanban column leaves
  its subtasks where they are. Quick add looks at the 50 best matches for a name, open and recently changed first. The
  quick add keywords were English in every language until [0016](0016-quick-add-languages.md) added German ones.

## Upstream impact

Upstream changes to dragging in `ProjectList.vue`, `SingleTaskInProject.vue` and `ProjectKanban.vue` need care: Kanban
buckets are regrouped before they are shown, so a card's index there is not its index in the stored bucket. Relations
are written into the cached lists and boards by `setRelationsEverywhere` in `taskCache.ts`. `parseTaskText` returns
`relations`, which new callers have to handle or ignore.
2026-12-25 sync: conflicts in `useKanban.ts` and `ProjectKanban.vue`. Upstream's `endDrag(snapshot)` only releases the
order that belongs to the finished drop. Our grouping stays, relating by drop passes the snapshot too, and a drop on a
held card takes a new snapshot after `dropOnHeldCard`, because that replaces the order on screen.
