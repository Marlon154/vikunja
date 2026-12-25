# 0002: All pro features on when no license key is set

- **Status:** In prod
- **Date:** 2026-12-06
- **Branch:** `no-license`
- **Upstream:** Fork only. Never offer it upstream.
- **Commits:** `13daaf1`
- **Touches:** `pkg/license/license.go`, `pkg/license/offline_test.go`

## Context

Upstream degrades to the free feature set when `license.key` is empty. The owner holds a pre-license donation, so the
private deployment should keep every pro feature without a license server.

## Decision

With `license.key` empty, every known pro feature is enabled locally, without contacting a license server. A configured
online or offline key still goes through upstream's normal validation. The diff is kept as small as possible.

## Alternatives

Not recorded.

## Upstream impact

- Any upstream change in `pkg/license/` can conflict with this or bypass it: new `Feature*` constants must still be
  enabled by `enableAllFeatures`, and a changed `Init` must still take the empty-key path. The `sync-prod` skill checks
  this with `mage test:filter 'TestInit|TestOffline'`.
- The project instructions say to stop and confirm before removing or bypassing license checks. This branch is that
  confirmed exception, for the owner's own deployment only.
- 2026-12-25 sync: no conflict, but upstream's `CurrentInfo` now takes a DB session. `TestInitWithoutKeyEnablesAllFeatures`
  uses upstream's `currentInfo(t)` test helper instead. `Init` and the feature list did not change.
