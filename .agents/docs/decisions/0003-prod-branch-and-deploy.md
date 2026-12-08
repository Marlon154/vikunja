# 0003: `prod` branch, upstream sync and pinned deploys

- **Status:** In prod
- **Date:** 2026-12-07 (sync workflow), 2026-12-08 (deploy pin)
- **Branch:** straight on `prod`
- **Upstream:** Fork only
- **Commits:** `36f0158`, `6dbac79`, `77ae638`
- **Touches:** `.agents/skills/sync-prod/`, `.agents/skills/deploy-stack/`, the "Deploying this fork" section of `README.md`

## Context

The fork carries changes upstream does not have (the planner on fork `main`, `no-license`, feature branches), while
fork `main` has to stay a clean PR head for #2957. The deployment needs one branch that combines everything and a
stable commit to build from.

## Decision

- `prod` = upstream `main` + fork `main` (planner) + `no-license` + merged feature branches. It is what gets deployed.
- Feature branches are merged into `prod` with a merge commit (`Merge branch '<branch>' into prod`).
- Upstream comes in through the `sync-prod` skill: fetch upstream, review its changes and PRs, build and test on a
  throwaway `prod-candidate`, report to the owner, and merge into `prod` only after the owner's go.
- The compose stack builds from a pinned commit in the README (`deploy-stack` skill): the newest `prod` commit that
  changes more than the README and the agent files, so doc and agent commits don't trigger a rebuild.

## Alternatives

Not recorded.

## Upstream impact

None in the code. Upstream changes to `README.md` or the agent docs can conflict with the fork's sections in those files.
