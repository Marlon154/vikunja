# 0024: Open the link of a task with one click

- **Status:** In prod
- **Date:** 2027-01-01
- **Branch:** `feature/board-card-timers`, ported from `claude/zen-ritchie-5ezw9s` (`6ade99684`)
- **Upstream:** Upstream candidate, not offered
- **Commits:** merge `7b05249f1`; `8e4db158c` (feature), `854978db1` (German), `cdb5b78d6` (touch), `c6c67a8ff` (Focus);
  review fixes `b48ff90d5` and `59bd4aef1`
- **Touches:** Frontend only. New `TaskExternalLink.vue` and `helpers/taskExternalLink.ts`; `KanbanCard.vue`,
  `SingleTaskInProject.vue`, `Heading.vue`, `FocusTaskRow.vue`.

## Context

Many tasks are a saved link. Opening it meant opening the task first, or hitting the link inside a title that is itself
a link to the task.

## Decision

- A chip with the site's name opens the first web link of the title, or else the first one of the description, in a new
  tab. It is in the list, on Kanban cards, in the task detail and in Focus. Phones and tablets show only its icon in the
  list.
- Only `http` and `https` links count. The chip names the host the link really goes to. Long hosts are cut
  at the start, because the end says whose site it is.
- A link in a title ends at quotes of any kind, Markdown brackets and a comma followed by another link. A trailing
  underscore stays unless one also opens the link, because YouTube ids can end in one.

## Alternatives

- An icon without the site's name, or a shortened title (options B and C of the design): not built.
- Not in the table, Gantt and planner views or in related tasks.

## Upstream impact

The chip is a plain `<a>`: `BaseButton` emits no click for links, so the click could not be kept from opening the task.
On touch devices it needs to lie above the card's drag handle.
