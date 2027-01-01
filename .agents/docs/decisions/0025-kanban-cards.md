# 0025: Calmer Kanban cards with a completion circle and a timer

- **Status:** In prod
- **Date:** 2027-01-01
- **Branch:** `feature/board-card-timers`
- **Upstream:** Upstream candidate, not offered. The timer needs the time tracking feature.
- **Commits:** merge `7b05249f1`; `39ab36d0b` (timer button), `98cb279cf` (cards); review fixes `b8be513fe` and
  `6e22bf242`
- **Touches:** Frontend only. `KanbanCard.vue` largely rewritten, `ProjectKanban.vue`, `SubtaskCount.vue`,
  `SubtaskToggle.vue`; new `TaskTimerButton.vue` and `ElapsedTime.vue`.

## Context

Cards showed everything as grey boxes of the same weight, and a task could not be completed or timed from the board.
The owner asked for a redesign; the design canvas had the cards as its first part.

## Decision

- The title comes first. A circle beside it completes or reopens the task. With read-only access it only shows the state.
- A play button starts a timer on the task. While it runs, the card is outlined and the button shows the clock.
- Subtasks and the task's progress are thin bars. Everything else, now with the planned duration, is one quiet line.
- Only an overdue date and high priorities are red.
- Done cards are grey and struck through, keep their details, and can't start a timer.
- Completing a task doesn't stop its timer. The button stays, so the timer can still be stopped there.

## Alternatives

- From the same design, not built: quick filter pills, planned time in column heads (columns load in pages, so this needs
  the server), one column at a time on phones, and a Done column that starts folded.
- Marks for waiting tasks: the owner passed on them, see [0014](0014-task-relations.md).
- The clock shows the running timer only. The API has no total per task.

## Upstream impact

Every upstream change to the card will conflict. Move new information into the details line by hand. Most class names
are unchanged, but `.kanban-card__done` is gone; tests look for the checkbox.
