# 0002: All pro features on when no license key is set

- **Status:** In prod
- **Date:** 2026-12-06, extended 2026-12-25 (no further restrictions from upstream)
- **Branch:** `no-license`
- **Upstream:** Fork only. Never offer it upstream.
- **Commits:** `13daaf1`
- **Touches:** `pkg/license/license.go`, `pkg/license/offline_test.go`; for the extension the "Paid features" section of
  `README.md`, `AGENTS.md` and the `sync-prod` skill

## Context

Upstream degrades to the free feature set when `license.key` is empty. The owner holds a pre-license donation, so the
private deployment should keep every pro feature without a license server.

## Decision

With `license.key` empty, every known pro feature is enabled locally, without contacting a license server. A configured
online or offline key still goes through upstream's normal validation. The diff is kept as small as possible.

Since 2026-12-25, upstream changes that restrict an instance without a license key any further are not merged into
`prod`. What counts is the effect with `license.key` empty:

- **Left out:** a free feature that moves behind a license and is off without a key, a user, project or usage limit that
  only a license lifts, a license key or license server becoming mandatory.
- **Merged as usual:** a new pro feature or gate that `enableAllFeatures` switches on. It takes nothing away here, and
  removing it would only grow the diff to upstream.

Only the restriction is left out, not the rest of the upstream update. `prod-candidate` merges upstream completely and
then reverts or edits out the restriction in its own commit, so the next sync doesn't bring it back. The sync report
lists each one, and the owner's go for `prod` covers it.

## Alternatives

Not recorded.

## Upstream impact

- Any upstream change in `pkg/license/` can conflict with this or bypass it: new `Feature*` constants must still be
  enabled by `enableAllFeatures`, and a changed `Init` must still take the empty-key path. The `sync-prod` skill checks
  this with `mage test:filter 'TestInit|TestOffline'`.
- The project instructions say to stop and confirm before removing or bypassing license checks. This branch is that
  confirmed exception, for the owner's own deployment only.
- Every restriction that was left out is listed here with its upstream commit. None so far.
- 2026-12-25 sync: no conflict, but upstream's `CurrentInfo` now takes a DB session. `TestInitWithoutKeyEnablesAllFeatures`
  uses upstream's `currentInfo(t)` test helper instead. `Init` and the feature list did not change.
