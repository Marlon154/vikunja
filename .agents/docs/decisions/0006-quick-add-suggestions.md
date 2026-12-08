# 0006: Quick add suggestions

- **Status:** In prod
- **Date:** 2026-12-07
- **Branch:** `feat/quick-add-suggestions`
- **Upstream:** Upstream candidate, not offered
- **Commits:** `516c565`, `30d266d`, `ce331a3`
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
  users. Hint chips under the empty field insert a prefix; the help modal became a compact cheat sheet.
- A "Custom" mode lets users choose the character for each kind of magic.
- Weekday repeats from [0005](0005-calendar-repeat-units.md) appear in the suggestions and the cheat sheet.

## Alternatives

Not recorded.

## Upstream impact

The weekday-repeat suggestions (`30d266d`) depend on 0005; the rest stands on its own.
