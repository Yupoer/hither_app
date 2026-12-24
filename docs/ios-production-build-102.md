# iOS production build 102

The Mac production build used source `37e7201cf116bc8ed6ea83a5d01a610a06e05f35`.
The app reports version `0.1.17`, build `102`, runtime `0.1.17` and channel `production`.

The signed IPA has SHA-256 `3dc8db48caec0a4d74f8cf17589db545bd48a5cd7bd9f0f7508c93f2a5175779`.
EAS submission `e14a91a2-1d14-462d-b0d7-a9a2b459bd2f` reported `uploaded`.

State `IN_BETA_TESTING` rests on the owner's confirmation on 2026-12-24 that the
TestFlight build is ready. No App Store Connect API query was made.

Older binaries on runtime `0.1.17` receive the same OTA. The only JavaScript that
needs a package newer than build 88, `expo-tracking-transparency`, loads it inside
`try`/`catch` and does nothing when the native module is absent.
