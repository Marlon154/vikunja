# Two-way time sync with solidtime

**Status:** paused on 2026-12-23. Designed, and only the API client is written. Nothing is wired up yet, so Vikunja
behaves as before. Branch: `claude/nice-curie-igohfu`.

| Part | State |
|---|---|
| API client `pkg/modules/integrations/solidtime/client.go` | Written and compiles. No tests, never run against a server |
| Config, migration, models, sync, API routes | Not started |
| Settings page, category picker, sync badge | Not started |

Next step: config key and migration, then the models. See "Notes for the implementation" at the end.

## Goal

The owner's self-hosted solidtime is the backbone for time tracking. Vikunja's time entries sync with it in both directions,
as broad entries (project, category, short description) instead of one entry per task name.

## Decisions by the owner (2026-12-23)

| Topic | Decision |
|---|---|
| Categories | Different per project, so they are solidtime **tasks** |
| Assignment | What you last picked for the task, else a mapped label, else the project's default. Can be changed on the entry |
| Description | The comment, else the title of the topmost parent task |
| Direction | Both ways |
| Conflicts | solidtime wins |
| Import of entries made in solidtime | Per-user setting: none, linked projects, everything |
| Deletions | Mirrored both ways |
| Timers | Running timers sync too. Starting one on one side stops the other |
| Users | Everyone has their own token and project links |
| Unlinked projects | Never sent, shown as not synced |
| Existing entries | A start date per project link, today by default |

## Proposed, not confirmed by the owner

- **The solidtime address is server configuration** (`integrations.solidtime.url`), not a user setting. Otherwise any
  user could make the server send requests into your internal network. Users only enter their token.
- **Conflicts are decided per field.** When the description changes in solidtime and the timer is stopped in Vikunja, both
  changes survive. solidtime only wins when the same field changed on both sides.
- **Only deleting an entry deletes it on the other side.** Deleting a task or project in Vikunja keeps its tracked time,
  so hours in solidtime are never lost that way.
- **An entry missing in solidtime is checked individually** before it is deleted in Vikunja, so a short or shifted list
  response can't delete time.
- **Entries which are identical on both sides** (same start, end and project) are matched instead of duplicated.
- **Unlinking a project, or moving an entry to an unlinked one, only pauses the sync.** Nothing is deleted.
- **Changing a link's target or labels only affects new entries**, so hours which were already invoiced don't move.
- **If several Vikunja projects link to one solidtime project**, imported entries go to the one linked first.
- Breaks and solidtime tags are ignored. Billable follows the solidtime project when an entry is created or moved.

## Limits

- solidtime has no webhooks. Changes made there arrive within about a minute; changes made in Vikunja go out right away.
- Changes in solidtime to entries older than 30 days are only noticed by a manual sync with a start date.
- The organization can't be changed later. Disconnect and connect again instead.

## How it works

solidtime does not say when an entry was changed. Vikunja therefore stores what each side looked like after the last
sync, and compares both sides against that (three-way merge). Events only trigger a sync, they are never the source
of truth, so a lost event or an outage can't lose time.

One sync of one user:

1. Fetch the entries of the last 30 days (or since the start date of a new link).
2. Send deletions.
3. Match identical, not yet connected entries.
4. If two different timers run, stop the one which started first, at the start of the other.
5. Merge connected entries: take over solidtime's changes, then send Vikunja's.
6. Import new entries from solidtime, then create new entries there.

## Parts

- **Client** `pkg/modules/integrations/solidtime`: the few API calls, with typed errors.
- **Tables** (one migration): `solidtime_connections` (one per user, token encrypted), `solidtime_project_links`,
  `solidtime_entries` (which entry belongs to which, last synced state, category, error).
- **Models and sync** `pkg/models/solidtime*.go`: cron every minute plus a listener on time entry events. A claim makes
  sure only one worker syncs a user.
- **API** under `/api/v2/solidtime`: `connection` (GET, PUT, DELETE), `connection/sync`, `organizations`, `projects`,
  `links` (CRUD), `entries` (state of given entries), `entries/{timeentry}/category`.
- **Frontend**: a "solidtime" page in the user settings (connection, import mode, project links with default category
  and labels), a category picker on the running timer, and a sync badge in the time entry list.

## Verification

- Go tests against a fake solidtime server for every decision above, with the failure cases (outage, rate limit,
  rejected entry, wrong token).
- Web tests for permissions: nobody sees or changes another user's connection, links or entries.
- Browser test of the settings page and the picker.
- **Open:** a check against the real solidtime server. It needs the owner's address and token.

## Notes for the implementation

### solidtime API

Read from its source code (`main`, 2026-12-23), because docs.solidtime.io is blocked in the cloud sessions.

- Entries have no `updated_at` in responses, and there is no filter for changes and no route to get a single entry.
  A `PUT` without fields returns the entry unchanged, or 404 if it is gone. The client uses that as `TimeEntry()`.
- The list filters `start` and `end` both apply to the start time. At most 500 entries per page, `meta.total` counts all.
- `GET /projects/{id}` needs a permission employees don't have. Use the project list to look up `is_billable`.
- `billable` is required on create and not taken from the project.
- A `task_id` is only accepted together with its `project_id`.
- One running timer per user, across all organizations. A second one fails with `time_entry_still_running`, so stop the
  old one first. A stopped entry can't be restarted, the same as in Vikunja.
- Organizations can forbid overlapping entries (`overlapping_time_entry`). That entry then needs a visible error and must
  not stop the others from syncing.
- Default rate limit: 200 requests per minute and user.

### Vikunja

- Deleting a task moves its time entries to the project, and purging a project detaches them. Both write to the table
  directly, without events. Only `TimeEntry.Delete` is a real deletion, so record it there, in the same transaction.
- `TimeEntry.Create` ends every entry which spans the start of a new timer, finished ones too. Imports must not go through it.
- Events carry the user in `TimeEntry.User`; `UserID` is not in the JSON.
- Entries in the trash are read-only: pause their sync.
- `project_integrations*.go` is the pattern for the claim, the backoff, the encrypted token and the cron. Its provider
  interface only imports tasks and does not fit time entries.
- Save an entry's link row before creating it in solidtime. If the answer gets lost, the next sync finds the identical entry
  and connects it instead of creating it twice.
- A change that arrives while a sync runs must not be lost: count the requests and sync again if the count moved.
- Clean up on user deletion (connection, links, entry rows) and on project purge (links).
- `/info` needs a flag for the UI. It is shared with v1, so CI asks for the `api-v1-change` label.
- When this is merged into `prod`, add a decision record and remove this file or reduce it to what the code doesn't say.
