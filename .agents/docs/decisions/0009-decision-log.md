# 0009: Keep a decision log that tracks the diff to upstream

- **Status:** In prod
- **Date:** 2026-12-08
- **Branch:** straight on `prod`
- **Upstream:** Fork only. Never contribute it upstream.
- **Commits:** the commit that added `.agents/docs/decisions/`
- **Touches:** `.agents/docs/decisions/`, `AGENTS.md`, the `sync-prod` skill

## Context

The reasons behind fork changes lived only in commit messages and chat sessions, and there was no single place that
said how `prod` differs from upstream.

## Decision

- One record per decision in `.agents/docs/decisions/`, with an index whose table lists every difference to upstream
  and its upstream status (see the [README](README.md)).
- Records are written when a change is merged into `prod`, and committed on `prod`, not on the feature branch, so
  feature branches can still be offered upstream unchanged.
- The `sync-prod` skill updates the table after each upstream sync.
- `AGENTS.md` (which `CLAUDE.md` links to) points every session at the log.

## Alternatives

- **A top-level `docs/decisions/`.** Not done: the `deploy-stack` skill pins the newest `prod` commit that changes more
  than the README and the agent files. Under `.agents/`, record commits don't count as a new build, and the log sits
  next to the other agent docs.
- **A generated list of fork commits.** Not done on its own: it shows what differs, not why. The README keeps the
  commands that produce that list.

## Upstream impact

`AGENTS.md` is an upstream file; the one fork line in it can conflict on a sync.
