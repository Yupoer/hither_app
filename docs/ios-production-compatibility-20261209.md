# Production iOS compatibility review, 2026-12-09

The `reviewed_compatibility` record admits master `5c87e661` against the
`production` channel binary built from `f11507b8f50ce8ee852e5e21b064cba299119f0a`
(runtime `0.1.17`, version `0.1.17`, build `88`, `IN_BETA_TESTING`), recorded in
[ios-production-build-88](ios-production-build-88.md).

## Review

The gate stops at nine non-allowlisted mobile paths. `app.json`,
`app.config.ts`, `ios`, plugins, patches and lockfiles are unchanged since the
baseline, and no dependency version changed.

- `HitherLocationModule.swift` moves `OnDestroy` teardown onto the main queue.
- `HitherMetricsModule.swift` falls back to the temporary directory when
  Application Support is unavailable.
- `HitherPaneView.swift` stops committing a `CATransaction` inside gesture
  delivery and only toggles disabled actions.

None of the three adds or renames a `Function`, `Prop`, `Event` or view, so the
JavaScript bundle calls the same native surface that build 88 exposes. Build 88
keeps its old native behavior for these fixes; they reach users only with a new
binary.

- `App.tsx` replaces three runtime components with `AppRuntimes` and wraps the
  tree in `MotionView`. Both are JavaScript under `apps/mobile/src` and use no
  new native module.
- `package.json` adds the `pr:create` and `pr:meta` npm scripts only.
- `README.md`, `eslint.config.js`, `jest.config.js` and `jest.setup.node.js`
  are documentation, lint and test configuration that the bundle never loads.

Production OTA `d9d43f58` (2026-12-02) already shipped all four native-path
changes to build 88 without a new binary. Since that OTA, the only non-`src`
mobile change is the `package.json` scripts.

## Limits

This is a source review, not an observation of an installed App. The record
names the exact baseline and reviewed blobs of each path; any further change to
them, or a new non-allowlisted mobile path, stops OTA again. No backend change
since the last release.
