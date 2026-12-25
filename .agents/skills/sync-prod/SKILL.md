---
name: sync-prod
description: Bring upstream go-vikunja/vikunja main into this fork's `prod` deployment branch, reviewed and tested first. Use when asked to "sync prod", "update prod", "pull upstream", "check upstream", or on the scheduled upstream check.
---

# Sync upstream into `prod`

Fork-private workflow (Marlon154/vikunja). Never contribute this file upstream.

## Branches

| Branch | What it is | Rules |
|---|---|---|
| `main` | Fork main = upstream + planner commits. **Head of upstream PR go-vikunja/vikunja#2957.** | Do not push, reset or add commits while #2957 is open: it would change or close the PR. |
| `no-license` | upstream main + one commit enabling all pro features when `license.key` is empty | Owner holds a pre-license donation; this is intentional. Keep the diff minimal. |
| `prod` | upstream main + `main` (planner) + `no-license` | What gets deployed. Only updated after the report below and the owner's go. |
| `prod-candidate` | Throwaway branch for the next `prod` | Rebuilt from `prod` every run. |

Upstream remote: `git remote add upstream https://github.com/go-vikunja/vikunja` if missing.

## Workflow

Order is fixed: **upstream main → check PRs and co. → build, check, test → report to owner → merge into prod.**
Stop at the report and wait for the owner. Nothing is pushed to `prod`, and nothing is posted upstream, without an explicit go.

### 1. Upstream main

```bash
git fetch origin && git fetch upstream main
git log --oneline --no-merges prod..upstream/main          # what's new
git diff --stat prod...upstream/main
```

If nothing is new, say so in one line and stop.

Sort the new commits into: security fixes, features, fixes, deps, i18n/chore. Call out explicitly:
- **Migrations** (`pkg/migration/`): irreversible on the prod DB; the owner should back up before deploying.
- **Config changes** (`config-raw.json`): new/renamed/removed keys.
- **Breaking changes** (`!` in the commit type, `BREAKING` in the body, minimum DB version changes in `.agents/docs/databases.md`).
- **Error codes**: new upstream codes in `pkg/models/error.go` that collide with fork codes (fork: 4046 and 4047, see `.agents/docs/decisions/0004-repeat-fixes.md`).
- **`pkg/license/`** changes: they may conflict with or bypass `no-license` (new features, new gates, a changed `Init`). Check whether new `Feature*` constants exist and still get enabled by `enableAllFeatures`.
- **New restrictions to paid features**, anywhere in the code, not only in `pkg/license/`. These are not merged into `prod`, see `.agents/docs/decisions/0002-no-license-pro-features.md` for what counts. Find candidates with
  `git diff prod...upstream/main -- pkg frontend/src | grep -E '^[+-].*(license\.|RequireFeature|MaxUsers|isProFeatureEnabled|PRO_FEATURE)'`, and skim the commit titles for "license", "pro" and "limit".
- Anything touching the planner or the shared files it edits. Get the current list with
  `git log --no-merges --author=Marlon --name-only --format= upstream/main..origin/main | sort -u`
  (today: `frontend/src/views/planner/`, `router/index.ts`, `Navigation.vue`, `ContentAuth.vue`, `stores/tasks.ts`, `stores/projects.ts`, `TaskDetailView.vue`, `FilterPopup.vue`, `Filters.vue`, `quickAddMagic/textCleanup.ts`, `i18n/lang/en.json`, `tests/e2e/planner/`).

### 2. PRs and co.

All via `gh api` (REST only).
- **#2957** (own PR): `gh api repos/go-vikunja/vikunja/pulls/2957` and its `/comments`, `/reviews`, issue `/comments` since the last run. Report new review feedback, merge state, and whether upstream main now conflicts with it.
  - If merged: the planner is upstream now. Propose (do not do) syncing fork `main` to upstream and dropping the separate planner merge from `prod`.
- **Recently merged upstream PRs** in the new range: skim the titles. Flag ones that touch the areas listed above.
- **Open upstream PRs/issues** touching the planner or calendar/planner-like views: possible overlap with #2957 that is worth mentioning upstream.
- **Releases/tags**: `gh api repos/go-vikunja/vikunja/releases?per_page=5`. Note when prod is moving onto or past a release.

### 3. Build, check, test

```bash
git checkout -B prod-candidate prod
git merge --no-edit upstream/main -m "Merge upstream go-vikunja/vikunja main into prod"
git merge --no-edit origin/main     # planner, only if main moved
git merge --no-edit origin/no-license  # only if it moved
```

Resolve conflicts on `prod-candidate` only. A conflict in `pkg/license/` or the planner is a finding for the report: describe it and how you resolved it.

Leave out every new restriction to paid features from step 1. Merge upstream completely first, then `git revert` the restricting commit, or edit out only the restriction when the commit does more than that, in its own commit (`fix(license): leave out <what> from upstream <short SHA>`). Don't skip the upstream commit in the merge: the next sync would bring it back. Test with `license.key` empty that the feature still works.

Run, saving each log to the scratchpad and reading the file (never re-run just to grep):
- Backend build: `mage build:build`
- Backend tests: `mage test:feature`, `mage test:web`
- License: `mage test:filter 'TestInit|TestOffline'`
- Backend lint: `mage check:golangci` (if the installed golangci-lint is too old for the Go version, fall back to `gofmt -l pkg/` + `go vet ./pkg/...` and say so)
- Frontend: `cd frontend && pnpm install --frozen-lockfile && pnpm lint && pnpm build`, and `pnpm vitest run`
- Typecheck: compare against `upstream/main` as `.agents/docs/testing.md` describes (no new errors).
- E2E (use the `run-e2e-tests` skill): at least the planner specs; the full suite when the frontend changed a lot.

**Attribute every failure.** Re-run the failing test on plain `upstream/main` (worktree):
- Fails there too → upstream bug.
- Passes there, fails on candidate → our change (planner or no-license) or a merge problem.
- Flaky → run it twice more and say so.

### 4. Report to the owner

Short, in this order:
1. **Verdict**: safe to merge into prod / merge with care (why) / do not merge (why).
2. **What's new upstream**: 3–8 bullets that matter for a self-hosted user; migrations, config and breaking changes first. List every restriction to paid features that was left out, with its upstream commit, or say there was none.
3. **Checks**: table of each step → pass / fail / skipped (reason).
4. **Upstream interaction: worth it?** For each candidate give a recommendation and why:
   - An upstream bug we reproduced on plain upstream → open an issue or a fix PR (offer to draft it).
   - New review comments or a conflict on #2957 → update the PR. This needs a push to fork `main`, which the owner must approve.
   - Overlapping upstream work → comment on the PR/issue.
   - Nothing → say "nothing worth raising upstream".
5. **Deploy notes**: backup needed (migrations), config keys to set, anything to watch after restart.

Never open, comment on or push to anything upstream without the owner's explicit go for that specific item. Anything posted ends with the footer from the system instructions.

### 5. Merge into prod (after the owner's go)

```bash
git checkout prod && git merge --ff-only prod-candidate
git push origin prod
```

Report the new `prod` SHA. If `prod` moved meanwhile, merge the candidate instead of fast-forwarding, then re-run the build. Then follow the `deploy-stack` skill to update the README and give the owner the build block.

Then update `.agents/docs/decisions/README.md` in a commit on `prod`: the "As of" line (upstream base and how far upstream is ahead) and the diff-to-upstream table. When upstream took over a fork change (for example #2957 merged), set that record's **Status** to Upstreamed. When a sync conflicted with a fork change, add what happened to that record's "Upstream impact". List every restriction that was left out in 0002's "Upstream impact".
