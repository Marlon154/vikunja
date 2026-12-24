# 0006: Quick add suggestions

- **Status:** In prod
- **Date:** 2026-12-07
- **Branch:** `feat/quick-add-suggestions`
- **Upstream:** Upstream candidate, not offered
- **Commits:** `516c565`, `30d266d`, `ce331a3`, `003b6b1` (same patch as `ce331a3`, came in with the branch merge),
  `6030d5c`, `cbfe26b`, `2a0b16e` and `a68e77f` (review fixes, 2026-12-10)
- **Touches:** frontend only: the quick add field, Ctrl+K new task, the Kanban bucket input, the related tasks field,
  the quick add help modal, a new "Custom" quick add magic mode in the user settings.

## Context

Quick add magic gave no help while typing: a mistyped project silently fell back to the current one, and the syntax
lived in a separate help modal.

## Decision

- A suggestion list opens at the caret for the prefix being typed: projects (with the parent path and the closest
  match for a typo), labels (with an explicit "create" row), assignees with access to the target project, priorities,
  date and repeat phrases.
- Enter or Tab picks, Esc dismisses. Date phrases only take Tab, so Enter still creates the task as typed, and Enter on
  a token that already matches the highlighted suggestion creates the task.
- Parsed parts are tinted and a preview row shows what the task will get, with warnings for unresolved projects or
  users. The help modal became a compact cheat sheet.
- Hint chips that insert a prefix show only under the empty Ctrl+K new task field. The add task field had them too
  until `cbfe26b`: the owner found them redundant next to the cheat sheet behind the field's `?`.
- The suggestion list is left-aligned, also inside modals such as the planner's new task modal, which center their
  text (`6030d5c`).
- A "Custom" mode lets users choose the character for each kind of magic.
- Weekday repeats from [0005](0005-calendar-repeat-units.md) appear in the suggestions and the cheat sheet.
- Review fixes (`2a0b16e`): picking a suggestion after an opening quote that is never closed replaces only the word
  at the caret; a date or repeat phrase that is typed out no longer opens the list, so the arrow keys and Tab are
  free again; the caret stays on its line after a pick at the end of a line; an exactly named assignee is listed
  first, so Enter creates the task; an unknown `+project` falls back to the current project outside project routes
  too, as the preview says.
- Second round of review fixes (`a68e77f`):
  - The add task field follows text that an input method is still composing (Android keyboards compose every
    word). It used `v-model`, which waits for the composition to end.
  - A project can be named by its path, `+Parent/Title`. That is what a pick inserts for a project that shares its
    title with another one and has no identifier. A namesake nothing typed could lead back to (same title, same
    parent, no identifier) is listed but cannot be picked. A project a task can go into wins over an archived one or
    a saved filter of the same name. Title, identifier and path are resolved by one function for the suggestions,
    the preview and task creation.
  - Enter after a prefix with nothing typed creates the task as typed, unless a row was moved to with the arrow
    keys. Tab still picks the first row. Before, Enter picked the first project, label or assignee, which turned a
    plain `+` at the end of a title into a move.
- Relations to other tasks (`after:"Buy paint"`) came with [0014](0014-task-relations.md).
- German phrases, and the choice of languages, came with [0016](0016-quick-add-languages.md).

## Alternatives

Not recorded.

## Upstream impact

The weekday-repeat suggestions (`30d266d`) depend on 0005; the rest stands on its own.
