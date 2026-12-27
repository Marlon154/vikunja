# 0016: Quick add in several languages

- **Status:** In prod
- **Date:** 2026-12-23
- **Branch:** `feature/quick-add-languages`, named `claude/inspiring-curie-yo8n26` in the merges until 2026-12-25
- **Upstream:** Upstream candidate, not offered. Builds on the suggestions ([0006](0006-quick-add-suggestions.md)), the
  weekday repeats ([0005](0005-calendar-repeat-units.md)), durations ([0011](0011-task-duration.md)) and relations
  ([0014](0014-task-relations.md)).
- **Commits:** merge `8e4f63f`; `f7b2546` (parsers, suggestions, settings), `91846b2` (German strings), `e458190`
  (e2e). Merge `de82f67` on 2026-12-24: `b37b6f3` (the fork's other German strings), `ab7e299` (planner dates on
  phones, all-day label), `2f332ed` (quotes in the suggestions). Merge `59fe036` on 2026-12-24: `b61d9a9` (view
  names), `8498548` (due date label).
  `b2c1d1e` (language names) on 2026-12-27
- **Touches:** Frontend only, no API or DB change. New keys `quick_add_magic_languages` and
  `quick_add_magic_date_order` in `frontend_settings`. New `languages.ts`, `dateOrder.ts`, `timeParser.ts`, `phrases.ts`
  and `german/` in `quickAddMagic/`, whose other parsers now take the languages. `de-DE.json`. `getProjectViewTitle` in
  `helpers/projectView.ts`, moved there from `ProjectWrapper.vue`. E2E: `quick-add-languages`, `planner`,
  `project-view-names`, `task`.

## Context

Quick add magic knew English words only, whatever the interface language. "7.12.", the way dates are written in German,
was not read at all, "7. 12." became January 12, and "7/12" always meant July 12. The owner asked for several languages
in the suggestions, German and English for example, with the German translations, and for a way to set that "7.12."
means December 7.

## Decision

- **Languages**: titles are read, and phrases suggested, in every chosen language at once, also mixed within one title
  ("Review tomorrow um 14 Uhr"). Settings > General has a checkbox per language,
  named in the interface language ("German", not "Deutsch", in English; `b2c1d1e`). Without a choice it is English and the
  interface language, so an English interface behaves as before.
- **German** covers days, dates, times of day, repeats, durations, the names of the priorities, and the relations
  `unter:`, `nach:`, `blockiert-von:` and `verwandt:`. It is read before English, whose words German titles borrow
  ("Daily vorbereiten jeden Montag").
- **Dates in numbers**: with dots the day comes first in every language ("7.12.", "7. 12.", "7.12.2027"). A second
  setting decides "7/12": the day or the month first. It follows the interface language until it is chosen.
- **Changed for everyone**: interface languages that write the day first now read "7/12" as December 7 by default.
  "august 2027" is no longer August 20, "17. - 19.12." is a range instead of a due date, and the comma before a repeat
  or duration goes with it.
- **German strings** are written straight into `de-DE.json`, against the rule to translate in Crowdin only: the owner
  asked for them, and upstream's Crowdin project has no strings that only exist in this fork. First those of quick add,
  then on 2026-12-24 the 229 others that were still English (planner, dashboard, GitHub integrations, offline messages,
  relations, repeats, settings).
- **Names of the default views**: the API stores them in English and only the tabs of a project translated them. The
  list of views in the project settings and the link shares do so now, too.
- The task page labels the due date "Fälligkeit": "Fälligkeitsdatum" ran into its value.

## Alternatives

- `blockiert:` for "blocked by" would read as this task blocking the other one, hence `blockiert-von:`.
- Known limits: "halb 9", "jeden Morgen" and "nächstes Wochenende" are not read and stay in the title. A number like
  "3.12" at the end of a title is still taken for a date, also in "Python 3.12".
- A label column wide enough for "Fälligkeitsdatum" breaks dates like "24-12-2026 18:30" into two lines in a 1345 px
  wide window, in English too. Hence the shorter label.

## Upstream impact

`dateParser.ts` is upstream's file. `parseDate` now tries German first and hands the rest to `parseEnglishDate` and
`parseNumericDate`, so upstream changes to `parseDate` belong in those two. A phrase upstream adds is only suggested
once it is in `phrases.ts`. Crowdin updates of `de-DE.json` can conflict with, or drop, the fork's keys: keep them. The
exception is `error.1042`, an upstream string translated here early: take upstream's text. Also keep "Fälligkeit"
(`task.detail.properties.dueDate`, in `de-DE.json` and `de-swiss.json`), which replaces an upstream translation. A
default view upstream adds to `getViewTitle` in `ProjectWrapper.vue` belongs in `getProjectViewTitle`. For another
language, add it to `QUICK_ADD_LANGUAGES`: the type checker then names what is missing, except the dates, which
`parseDate` calls by hand.
