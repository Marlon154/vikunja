# 0019: Places

- **Status:** In prod
- **Date:** 2026-12-23
- **Branch:** `feat/places` (Marlon154/vikunja#3)
- **Upstream:** Upstream candidate, not offered. Quick add builds on the languages of
  [0016](0016-quick-add-languages.md) and the relations of [0014](0014-task-relations.md).
- **Commits:** merge `4c05611`; `e4dbafb` (config, address search), `effc41a` (models, filter, migration), `3dd49cb`
  (API), `89d3cf2` (dialogs on phones in right-to-left languages), `bee9b65`, `ae9f24f`, `5b43156`, `56e12bd` (web app),
  `9ffcde7` (e2e), `7311b03`, `9418206` (map server settings), `682a990`, `4c5ee33`, `1a63007`, `f2b8ecc` (fixes),
  `a7c5b6c` (German strings), `0ddcb34` (e2e)
- **Touches:** **Migration** `20261223220115` (new tables `places` and `task_places`). Config `places.geocoder.type`,
  `.url`, `places.map.tileurl` and `.attribution`. Routes `/places`, `/places/search` and `/tasks/{task}/places` on
  `/api/v2`, new task field and filter field `places`, `places` in `/info`. Error codes 21001 to 21005. New frontend
  dependency `leaflet`, loaded only with the map.

## Context

Tasks could not be tied to a location. The owner asked for location support with filters, and later for a hint like "you
are close to the supermarket, grab some …".

## Decision

- **Places** belong to a user. Each has one or more spots with a radius, so "Supermarket" can stand for several shops. A
  spot comes from the device's position, coordinates, a pasted map link, the address search or the map.
- **Tasks** get places in the task detail (shortcut `W`) or in quick add with `place:` and `ort:`. Filters know places by
  id and `null`.
- **Nearby**: `/nearby` lists the open tasks at the places near the user, and a banner shows them while Vikunja is open.
  Off until turned on, per device.
- **Only the owner** of a place can read, change or attach it, and only they get its coordinates, address and radius.
  Others who can see the task see its title, link shares see nothing. Coordinates leave the API only through `/places`.
- **The live position stays in the browser**, except when the user saves it as a spot. The browser compares it with the
  places itself and then asks for the tasks at the ones that match, so the server learns which saved places the user is
  near. The page says so.
- **External services** are off by default and can be self-hosted: Nominatim or Photon for the address search, any raster
  tile server for the map. The Vikunja server sends the address search, only when the user submits it. The browser loads
  the map, only after a click. A URL that cannot work stops the start.

## Alternatives

- Alerts while Vikunja is closed: not built, the owner chose nearby in the web app for now.
- Known limits: a shared view filtered by a place shows the matching tasks and the id of the place. Removing someone
  else's place from a task can't be undone. The desktop app needs a map server with https.
- Not tested: MySQL (MariaDB and PostgreSQL were), Firefox, Safari, the desktop app and a real screen reader.
- `task.spec.ts:980` (date picker) fails now and then, on `prod` without places too (2 of 100 runs there, 11 of 100 on
  the branch). It presses Enter right after Escape, while `Popup.vue` still ignores the trigger. Not fixed.

## Upstream impact

- If upstream adds error codes from 21001 on, or its own `places`, renumber or rename on the sync.
- `keywordParser.ts` reads relations and places in one pass. Its `KEYWORD_WORDS` replaced the `RELATION_WORDS` of
  [0016](0016-quick-add-languages.md); a new quick add language needs its words for both there.
- Crowdin updates of `de-DE.json` can drop the German strings, see [0016](0016-quick-add-languages.md).
- Everything that returns or copies tasks has to keep coordinates out: tasks carry only the id and title of a place.
