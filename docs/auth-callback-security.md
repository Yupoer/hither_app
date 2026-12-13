# HTTPS authentication and installation revocation

The controlled origin of the next binary is `https://hithera-legal.pages.dev`,
served by the Cloudflare Pages project `hithera-legal`, which serves the
associations and recovery pages. `https://hither-legal.pages.dev`, served by the
project `hither-legal`, remains a controlled origin until no supported binary
names it.

## Moving the controlled origin to a renamed host

Builds 88 and 92 carry `applinks:hither-legal.pages.dev` in their entitlement
and the same origin inlined into their bundle, so an OTA update cannot move them
to another host: the universal-link return would not be captured and email links
would stop opening the app. Both origins therefore stay allowed, and the site
URL moves only after a binary that claims both is live.

1. Create the Pages project `hithera-legal` and deploy this site to it. Leave
   `hither-legal` deployed and serving.
2. Publish the associations at the new origin and confirm both well-known files
   return `application/json` there.
3. Add the new origin to Supabase Auth without moving the site URL:
   `.\scripts\configure-auth-urls.ps1 -Origin https://hither-legal.pages.dev -AlsoAllowOrigin https://hithera-legal.pages.dev`.
   The script preflights every allowed origin and keeps the unrelated HTTPS
   redirects, so both hosts' callback and recovery paths end up on the allow
   list while `site_url` still names the old host.
4. Ship a binary whose entitlement claims both hosts and whose
   `EXPO_PUBLIC_AUTH_CALLBACK_ORIGIN` is the new origin. Validate email signup,
   password recovery and hosted Google login on a real device.
5. Move the site URL once that binary is live:
   `.\scripts\configure-auth-urls.ps1 -Origin https://hithera-legal.pages.dev -AlsoAllowOrigin https://hither-legal.pages.dev`.
6. Only when no supported binary names the old host, rerun with the new origin
   alone, drop the legacy `applinks` entry from the entitlement, and retire the
   `hither-legal` Pages project.

The HTTPS browser fallback preserves recovery for older binaries that lack
associated domains. Both callback and recovery pages accept only an implicit
recovery fragment marked `type=recovery`, clear the URL immediately, keep the
access token only in memory, and update the password directly through Hithera's
Supabase Auth endpoint using the project's public publishable key. No token is
stored or forwarded to a custom scheme. Success asks the user to sign in again
in Hithera. Signup confirmation clears credentials and asks the user to return
to the app. The browser never exchanges PKCE codes without the originating
device's verifier. Pages use no-store/no-referrer and a CSP allowing only local
scripts/styles and the exact Supabase connection origin.

The app accepts only `/auth/callback` or `/auth/recovery` at that origin, with
a matching, unexpired locally stored transaction state and a single PKCE code.
Custom-scheme callbacks, bearer tokens, foreign origins, unsolicited recovery,
duplicate parameters and replay are rejected. Email recovery and signup must
finish on the device that initiated them. Native Google/Apple ID-token login
and password login retain their normal flows. `EXPO_PUBLIC_AUTH_CALLBACK_ORIGIN`
can override the origin for a different controlled deployment.

Before releasing a compatible binary:

1. Run `scripts/configure-auth-links.ps1` with the controlled HTTPS origin and
   the Android production signing certificate's SHA-256 fingerprint. It writes
   the iOS entitlement and the hosted AASA/Android assetlinks files. The existing
   iOS team (`5LBPG5TUKP`) and bundle (`app.hither.mobile`) are taken from the
   checked-in native project. On 2026-10-02, the existing EAS `production`
   profile's default build credential `Mz1CbzauHK` reported SHA-256
   `2B:9D:A7:37:F8:F2:D8:86:F8:98:9F:4C:AA:04:73:84:94:36:83:91:D1:58:D2:D4:E9:74:E1:33:C7:BA:03:52`.
   The checked-in Android association uses that actual certificate. If Google
   Play App Signing uses another certificate, add its public SHA-256 before
   claiming verified links for a Play-distributed binary.
2. From a trusted Windows PowerShell session, set `BREVO_SENDER_EMAIL`, the
   Pages project account's `CLOUDFLARE_ACCOUNT_ID`, and a scoped
   `CLOUDFLARE_API_TOKEN`. Use a standalone Wrangler installation provisioned
   from a reviewed lockfile before loading deployment credentials. Record its
   exact Wrangler version and the digest from
   `node scripts/verified-cli-tree.mjs $wranglerRoot` during that review. Keep
   the expected digest outside the installation and reuse it at deployment.

   ```powershell
   .\scripts\deploy-legal-site.ps1 -WranglerRoot $wranglerRoot `
     -WranglerVersion $reviewedVersion -WranglerSha256 $reviewedSha256
   ```

   `$wranglerRoot` is the absolute installation directory containing
   `node_modules\wrangler`. Check the script's readback and verify that both
   association URLs return their JSON files with `application/json`. The AASA
   targets the default origin's iOS app. Generate the Android file using the
   actual release certificate.
3. Run `scripts/configure-auth-urls.ps1` after public HTTPS deployment verification.
   It checks source readback before PATCHing only Supabase Auth
   `site_url` and `uri_allow_list`; do not rerun the SMTP configuration script.
   Retain unrelated HTTPS redirects, remove `hither:`/`exp:` entries, and allow the two HTTPS
   paths with the state query for every origin passed to it. The existing confirmation/recovery email templates
   use `.ConfirmationURL`, so they preserve the PKCE challenge and redirect.
   The site URL is the controlled origin's `/auth/callback`; denied old
   custom-scheme redirect requests safely fall back there for browser recovery.
4. Build the binary with the native associated-domains entitlement and Android
   verified HTTPS intent filter. Validate email signup/recovery and Android hosted
   Google login/linking on real devices, including cold launch. This cannot be
   completed by an OTA update to a binary lacking those associations.

`20261002061707_revoke_installation_capabilities.sql` adds installation IDs to
normal push and per-activity tokens. Logout/account transitions wait for in-flight
registration writes, block queued writes, and revoke the current installation
atomically while the old session is still available. Unbound legacy push rows
were revoked during migration; the upgraded app registers its installation
again. Legacy activity sessions are matched by this device's native activity IDs.
Other accounts and
other installations remain intact. A database transaction lock and revoked
session record prevent late registration with the old session. Failed revocation
throws and leaves auth available for an explicit retry. Successful signout is
local to this session; it no longer revokes other devices' authentication.

Local checks:

```
cd apps/mobile
npm test -- --runInBand src/__tests__/authCallbackSecurity.test.ts src/__tests__/installationCapabilities.test.ts
node ../../supabase/tests/installation_capabilities_regression.mjs <pglite/dist/index.js>
node ../../scripts/auth-web-recovery-check.mjs
```

The SQL regression executes the functions/triggers and checks current-device
cleanup, other-device/account retention, replay, fresh-session registration and
privileges. PGlite is local PostgreSQL proof, not concurrent production or real
device acceptance. The JS regression checks registration-versus-revocation
ordering and account transitions with explicit actors.
