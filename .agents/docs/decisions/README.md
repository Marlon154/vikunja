# Fork decisions

Fork-private (Marlon154/vikunja). Never contribute this directory upstream.

One file per decision that makes this fork differ from upstream
[go-vikunja/vikunja](https://github.com/go-vikunja/vikunja), or that shapes how the fork is run. Together they are the
answer to "how is this fork different from upstream, and why?".

## Rules

- Every change that lands on `prod` and is not in upstream gets a record, or extends an existing one. A follow-up fix to
  a feature goes into that feature's record, under its commits and, if it changed a decision, under the decision.
- A record is written in the same session that merges the change into `prod`, and committed on `prod`. Feature branches
  stay free of it, so they can still be offered upstream as they are.
- Records are never deleted. When upstream takes a change over, or the fork drops it, set **Status** accordingly and
  update the table below.
- Write down only what is known. If the alternatives or the reason for an older decision were not recorded, say so
  instead of reconstructing them.

## Format

File name: `NNNN-kebab-case-title.md`, numbered in the order the decisions were made.

```markdown
# NNNN: Title

- **Status:** In prod | Not in prod (branch `x`) | Upstreamed (upstream PR or commit) | Dropped (date, why)
- **Date:** YYYY-MM-DD the decision was made
- **Branch:** the feature branch it came from
- **Upstream:** Fork only | Offered upstream (link) | Upstream candidate, not offered
- **Commits:** short SHAs on prod
- **Touches:** the areas it changes; call out migrations, config keys, API fields and error codes

## Context
What was wrong or missing.

## Decision
What the fork does now.

## Alternatives
What was considered and not done, and why. Open follow-ups go here too.

## Upstream impact
What to watch for when syncing upstream into prod.
```

## Diff to upstream

As of 2027-01-02: `prod` is based on upstream `main` at `12ff9fa` (2026-12-25, 20 non-merge commits after the previous
base `69a5f97`, v2.9.1); upstream had nothing beyond it at the sync on 2026-12-25.
`prod` carries the 275 non-merge commits counted on 2026-12-18 plus the post-sync fix-up `5785a06`, the five
commits of [0014](0014-task-relations.md), the ten commits of [0015](0015-github-issue-import.md), the eight commits
of [0016](0016-quick-add-languages.md), the six commits of [0017](0017-outlook-calendar-import.md), the three of
[0018](0018-gitea-issue-import.md), the 17 of [0019](0019-places.md), `b2c1d1e` ([0016](0016-quick-add-languages.md)) and `bb718fe`
([0014](0014-task-relations.md)), `91ba488` ([0013](0013-dashboard-focus-day-plan.md)), the two of [0020](0020-collapse-subtasks.md), the four of
[0021](0021-integration-accounts.md), the 2026-12-25 sync's fix-ups `ce7387b` and `f0b1675`,
the 71 commits of 2027-01-01 ([0023](0023-quick-timers.md) to [0028](0028-caldav-calendar-import.md), with additions to
[0001](0001-planner-view.md), [0013](0013-dashboard-focus-day-plan.md), [0017](0017-outlook-calendar-import.md) and
[0020](0020-collapse-subtasks.md)), `f7d0a69` ([0022](0022-fork-features-in-info.md)), the four of
[0029](0029-caldav-accounts.md), `e9b3919` ([0015](0015-github-issue-import.md)), `9b66217` ([0022](0022-fork-features-in-info.md)),
`a9b2e44` ([0030](0030-integrations-owner-only.md)), and this log's commits (not
re-counted: the clone used for the 2026-12-21 sync was shallow).
All fork features are listed in the records below.

| Record | What | Upstream | Schema / config / API |
|---|---|---|---|
| [0001](0001-planner-view.md) | Cross-project planner view (`/planner`) | Offered: go-vikunja/vikunja#2957 | Frontend only |
| [0002](0002-no-license-pro-features.md) | All pro features on when `license.key` is empty | Fork only | Changes `pkg/license/` |
| [0003](0003-prod-branch-and-deploy.md) | `prod` branch layout, upstream sync and deploy pin | Fork only | README section, agent skills |
| [0004](0004-repeat-fixes.md) | Repeat bug fixes | Candidate | New error code 4046 (was 4043) |
| [0005](0005-calendar-repeat-units.md) | Calendar repeat units, work week, reopening subtasks | Candidate | **Migrations** `20261207095036` and `20261210164319`, new task and user fields |
| [0006](0006-quick-add-suggestions.md) | Quick add suggestions and custom magic mode | Candidate | Frontend only |
| [0007](0007-offline-mode.md) | PWA app shell offline and a light offline mode | Candidate | Frontend only |
| [0008](0008-start-date-moves-end-date.md) | Changing a task's start date moves its end date | Candidate | Frontend only |
| [0009](0009-decision-log.md) | This decision log | Fork only | `.agents/docs/decisions/` |
| [0010](0010-task-project-pen.md) | Change a task's project from a pen in the breadcrumb | Candidate | Frontend only |
| [0011](0011-task-duration.md) | Task duration; the planner blocks as long as a task lasts | Candidate | **Migration** `20261210214823`, new task field `duration` |
| [0012](0012-planner-project-view.md) | Planner as a project view (kind 100), settings in the account, work week, busy time | Fork only | **Migration** `20261214123341`, new view kind `planner`, view field `planner_show_busy`, `frontend_settings.planner` |
| [0013](0013-dashboard-focus-day-plan.md) | Overview dashboard: Focus, Day plan and All tasks tabs | Candidate | Frontend only |
| [0014](0014-task-relations.md) | Relate tasks by dragging; relations in Kanban, planner, dashboard and quick add | Candidate | Frontend only, `frontend_settings.task_drag` |
| [0015](0015-github-issue-import.md) | Import GitHub issues into projects and keep them up to date | Candidate | **Migration** `20261221223821` (two new tables), config `integrations.*`, routes `/projects/{project}/integrations`, error code 20001 |
| [0016](0016-quick-add-languages.md) | Quick add in German and English at once; day or month first for "7/12"; German texts for the fork's features and the default views | Candidate | Frontend only, `frontend_settings.quick_add_magic_languages` and `.quick_add_magic_date_order` |
| [0017](0017-outlook-calendar-import.md) | Import Outlook calendar events into projects | Candidate | Config `integrations.outlook.*`, routes `/projects/{project}/integrations/{integration}/connect` and `/integrations/callback`, `integration_providers` in `/info`, error codes 20002 to 20004 |
| [0018](0018-gitea-issue-import.md) | Import Gitea issues into projects and keep them up to date | Candidate | New sync error `host_not_allowed` |
| [0019](0019-places.md) | Places on tasks, filter by place, open tasks nearby | Candidate | **Migration** `20261223220115` (two new tables), config `places.*`, routes `/places` and `/tasks/{task}/places`, task and filter field `places`, `places` in `/info`, error codes 21001 to 21005 |
| [0020](0020-collapse-subtasks.md) | Collapse subtasks in the list and Kanban; hide done subtasks where done tasks are hidden | Candidate | `expand=subtasks` leaves out done subtasks when the filter only matches open tasks |
| [0021](0021-integration-accounts.md) | One token per GitHub or Gitea account in the user settings; import only selected issues | Candidate | **Migration** `20261228072833` (new table `integration_accounts`, two columns in `project_integrations`), routes `/user/integration-accounts`, error codes 20005 and 20006 |
| [0022](0022-fork-features-in-info.md) | Fork features listed in `/info`, for the Android app | Fork only | `fork_features` in `/info` |
| [0023](0023-quick-timers.md) | Named timers that start with one click | Candidate | Frontend only, `frontend_settings.quick_timers` |
| [0024](0024-task-link-button.md) | Open the link of a task with one click | Candidate | Frontend only |
| [0025](0025-kanban-cards.md) | Calmer Kanban cards with a completion circle and a timer | Candidate | Frontend only |
| [0026](0026-deadline-and-plan.md) | The due date is the deadline, start and end are the plan; one overdue rule | Candidate | Frontend, and the TickTick import |
| [0027](0027-project-progress.md) | Progress of projects on Focus and project cards; how full tomorrow is | Candidate | Route `/projects/progress`; `percent_done` outside 0 to 1 is refused |
| [0028](0028-caldav-calendar-import.md) | Import CalDAV calendars into projects; narrowing an import completes nothing | Candidate | `caldav` in `integration_providers` |
| [0029](0029-caldav-accounts.md) | CalDAV accounts in the user settings; choose from all their calendars | Candidate | **Migration** `20270101175043` (two columns in `integration_accounts`), route `/user/integration-accounts/{account}/calendars`, error code 20007 |
| [0030](0030-integrations-owner-only.md) | Only the project owner manages integrations, unless they allow others to | Candidate | **Migration** `20270102160022` (new column in `projects`), project field `allow_member_integrations` |

Branches with fork work that is **not** in `prod`:

| Branch | What | Note |
|---|---|---|
| `feature/mealie-shopping-lists` | Import Mealie shopping lists | Marlon154/vikunja#5, waits for the owner's review |
| `claude/wonderful-maxwell-9xh0yz` | `7f528a3` fix(frontend): update @intlify/unplugin-vue-i18n to 11.2.9 | 2026-12-07, not merged |

### Reproduce the diff

```bash
git remote add upstream https://github.com/go-vikunja/vikunja   # once
git fetch --depth=3000 upstream main                          # the clone may be shallow
git fetch origin prod

# Fork commits upstream does not have (patch-equivalent commits filtered out)
git log --no-merges --cherry-pick --right-only --format='%h %cs %an | %s' upstream/main...origin/prod

# What upstream has that prod does not yet
git log --oneline --no-merges origin/prod..upstream/main

# Files the fork changes, from the common base
git diff --stat upstream/main...origin/prod
```

On a shallow clone, upstream commits that came in through a sync show up as fork commits. Fetch more history until
only Marlon's and agent commits remain.

When the table above changes (a sync into `prod`, a new record, an upstreamed change), update the "As of" line too.
