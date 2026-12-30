import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import {
  checkAuthConfigSync,
  checkRpcContracts,
  checkSupabaseContracts,
} from './check-supabase-contracts.mjs';

const BASELINE = {
  'supabase/config.toml': `
[auth]
enable_manual_linking = true
additional_redirect_urls = ["https://hithera-legal.pages.dev/auth/callback?state=*", "https://hithera-legal.pages.dev/auth/recovery?state=*", "https://hither-legal.pages.dev/auth/callback?state=*", "https://hither-legal.pages.dev/auth/recovery?state=*"]

[auth.external.apple]
enabled = false
skip_nonce_check = false

[functions.send-push]
verify_jwt = false
`,
  'scripts/configure-supabase-auth.ps1': `
$iosClientId = [Environment]::GetEnvironmentVariable('EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID')
$allowList += ($authOrigin + '/auth/callback?state=*')
$allowList += ($authOrigin + '/auth/recovery?state=*')
$patchBody = [ordered]@{
  security_manual_linking_enabled = $true
}
$patchBody.external_google_additional_client_ids = $iosClientId
if ($verified.security_manual_linking_enabled -ne $true) { throw 'mismatch' }
`,
  'apps/mobile/app.config.ts': `
const LEGACY_AUTH_HOSTS = ['hither-legal.pages.dev'];
const defaultGoogleIosClientId = '12345-abc.apps.googleusercontent.com';
const defaultGoogleIosUrlScheme = 'com.googleusercontent.apps.12345-abc';
const authOrigin = process.env.EXPO_PUBLIC_AUTH_CALLBACK_ORIGIN ?? 'https://hithera-legal.pages.dev';
`,
  'apps/mobile/app.json': JSON.stringify({
    expo: {
      ios: {
        infoPlist: {
          CFBundleURLTypes: [{ CFBundleURLSchemes: ['hither', 'com.googleusercontent.apps.12345-abc'] }],
        },
      },
    },
  }),
  'apps/mobile/ios/Hither/Info.plist': '<string>com.googleusercontent.apps.12345-abc</string>\n',
  'apps/mobile/ios/Hither/Hither.entitlements':
    '<string>applinks:hithera-legal.pages.dev</string>\n<string>applinks:hither-legal.pages.dev</string>\n',
  'apps/mobile/src/auth/callbacks.ts':
    "const value = process.env.EXPO_PUBLIC_AUTH_CALLBACK_ORIGIN ?? 'https://hithera-legal.pages.dev';\n",
  'supabase/functions/send-push/index.ts':
    "await supabase.rpc('current_push_member_ids', { p_group_id: id });\n",
  'supabase/migrations/20260101000000_init.sql': `
create or replace function public.current_push_member_ids(p_group_id uuid, p_limit integer default 10)
returns setof uuid language sql as $function$ select null::uuid; $function$;

create or replace function public.delete_anonymous_account()
returns void language sql as $function$ select; $function$;

create or replace function public.apply_a(p_id uuid, p_only_a text)
returns void language sql as $function$ select; $function$;

create or replace function public.apply_b(p_id uuid, p_only_b text)
returns void language sql as $function$ select; $function$;
`,
  'apps/mobile/src/api/demo.ts': `
export async function run(flag: boolean) {
  await supabase.rpc('delete_anonymous_account');
  const rpcName = flag ? 'apply_a' : 'apply_b';
  const rpcArgs = flag ? { p_id: '1', p_only_a: 'x' } : { p_id: '1', p_only_b: 'y' };
  await supabase.rpc(rpcName, rpcArgs);
}
`,
};

function makeFixture(t, overrides = {}) {
  const root = mkdtempSync(join(tmpdir(), 'hither-supabase-contracts-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const files = { ...BASELINE, ...overrides };
  for (const [rel, content] of Object.entries(files)) {
    if (content === null) continue;
    const full = join(root, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return root;
}

test('clean fixture passes all auth config and RPC contract checks', t => {
  const root = makeFixture(t);
  const result = checkSupabaseContracts(root);
  assert.deepEqual(result.failures, []);
  assert.equal(result.checkedCalls, 3);
  assert.equal(result.sqlFunctions, 4);
});

test('disabling manual linking in config.toml or production auth script fails', t => {
  const disabledLocal = makeFixture(t, {
    'supabase/config.toml': BASELINE['supabase/config.toml'].replace('enable_manual_linking = true', 'enable_manual_linking = false'),
  });
  assert.match(checkAuthConfigSync(disabledLocal).failures[0], /enable_manual_linking must be true/);

  const missingProdPatch = makeFixture(t, {
    'scripts/configure-supabase-auth.ps1': BASELINE['scripts/configure-supabase-auth.ps1'].replace('security_manual_linking_enabled = $true', ''),
  });
  assert.match(checkAuthConfigSync(missingProdPatch).failures[0], /security_manual_linking_enabled = \$true/);

  const missingReadback = makeFixture(t, {
    'scripts/configure-supabase-auth.ps1': BASELINE['scripts/configure-supabase-auth.ps1'].replace('$verified.security_manual_linking_enabled -ne $true', '$false'),
  });
  assert.match(checkAuthConfigSync(missingReadback).failures[0], /read-back check must verify/);
});

test('enabling skip_nonce_check in config.toml fails', t => {
  const root = makeFixture(t, {
    'supabase/config.toml': BASELINE['supabase/config.toml'].replace('skip_nonce_check = false', 'skip_nonce_check = true'),
  });
  assert.match(checkAuthConfigSync(root).failures[0], /skip_nonce_check must stay false/);
});

test('Google iOS client ID / URL scheme drift across app.config.ts, app.json, and Info.plist fails', t => {
  const wrongScheme = makeFixture(t, {
    'apps/mobile/app.config.ts': BASELINE['apps/mobile/app.config.ts'].replace('12345-abc', '99999-xyz'),
  });
  assert.match(checkAuthConfigSync(wrongScheme).failures[0], /does not match reversed defaultGoogleIosClientId/);

  const missingInfoPlist = makeFixture(t, {
    'apps/mobile/ios/Hither/Info.plist': '<string>hither</string>\n',
  });
  assert.match(checkAuthConfigSync(missingInfoPlist).failures[0], /Info\.plist: CFBundleURLSchemes is missing/);

  const missingAppJson = makeFixture(t, {
    'apps/mobile/app.json': JSON.stringify({ expo: { ios: { infoPlist: { CFBundleURLTypes: [{ CFBundleURLSchemes: ['hither'] }] } } } }),
  });
  assert.match(checkAuthConfigSync(missingAppJson).failures[0], /app\.json: CFBundleURLSchemes is missing/);
});

test('auth callback origin drift, missing redirect allow-list, or missing entitlement fails', t => {
  const driftedOrigin = makeFixture(t, {
    'apps/mobile/src/auth/callbacks.ts': "const value = process.env.EXPO_PUBLIC_AUTH_CALLBACK_ORIGIN ?? 'https://wrong.example.com';\n",
  });
  assert.match(checkAuthConfigSync(driftedOrigin).failures[0], /Auth callback origin drift/);

  const missingRedirect = makeFixture(t, {
    'supabase/config.toml': BASELINE['supabase/config.toml'].replace('"https://hithera-legal.pages.dev/auth/recovery?state=*", ', ''),
  });
  assert.match(checkAuthConfigSync(missingRedirect).failures[0], /additional_redirect_urls is missing 'https:\/\/hithera-legal\.pages\.dev\/auth\/recovery\?state=\*'/);

  const missingEntitlement = makeFixture(t, {
    'apps/mobile/ios/Hither/Hither.entitlements': '<string>applinks:hithera-legal.pages.dev</string>\n',
  });
  assert.match(checkAuthConfigSync(missingEntitlement).failures[0], /associated-domains is missing 'applinks:hither-legal\.pages\.dev'/);
});

test('undeclared Edge Function verify_jwt or stale config entry fails', t => {
  const undeclared = makeFixture(t, {
    'supabase/functions/new-webhook/index.ts': 'export {};\n',
  });
  assert.match(checkAuthConfigSync(undeclared).failures[0], /Edge Function 'new-webhook' must declare \[functions\.new-webhook\]/);

  const stale = makeFixture(t, {
    'supabase/config.toml': `${BASELINE['supabase/config.toml']}\n[functions.deleted-fn]\nverify_jwt = true\n`,
  });
  assert.match(checkAuthConfigSync(stale).failures[0], /\[functions\.deleted-fn\] does not match any directory/);
});

test('calling a missing or dropped SQL RPC fails', t => {
  const missing = makeFixture(t, {
    'apps/mobile/src/api/demo.ts': "await supabase.rpc('nonexistent_rpc', { p_id: '1' });\n",
  });
  assert.match(checkRpcContracts(missing).failures[0], /RPC 'nonexistent_rpc' is not defined/);

  const dropped = makeFixture(t, {
    'supabase/migrations/20260102000000_drop.sql': 'drop function if exists public.delete_anonymous_account();\n',
  });
  assert.match(checkRpcContracts(dropped).failures[0], /RPC 'delete_anonymous_account' is not defined/);
});

test('mismatched or missing required RPC parameter names fail, including paired ternaries', t => {
  const typoArg = makeFixture(t, {
    'supabase/functions/send-push/index.ts': "await supabase.rpc('current_push_member_ids', { p_group: id });\n",
  });
  assert.match(checkRpcContracts(typoArg).failures[0], /RPC 'current_push_member_ids' arguments \[p_group\] do not match/);

  const missingRequired = makeFixture(t, {
    'supabase/functions/send-push/index.ts': "await supabase.rpc('current_push_member_ids', { p_limit: 5 });\n",
  });
  assert.match(checkRpcContracts(missingRequired).failures[0], /RPC 'current_push_member_ids' arguments \[p_limit\] do not match/);

  const swappedTernary = makeFixture(t, {
    'apps/mobile/src/api/demo.ts': `
export async function run(flag: boolean) {
  const rpcName = flag ? 'apply_a' : 'apply_b';
  const rpcArgs = flag ? { p_id: '1', p_only_b: 'wrong' } : { p_id: '1', p_only_a: 'wrong' };
  await supabase.rpc(rpcName, rpcArgs);
}
`,
  });
  assert.equal(checkRpcContracts(swappedTernary).failures.length, 2);
});

test('opaque dynamic .rpc() name fails while typed string-literal union passes', t => {
  const opaque = makeFixture(t, {
    'apps/mobile/src/api/demo.ts': 'export const go = (name: string) => supabase.rpc(name, {});\n',
  });
  assert.match(checkRpcContracts(opaque).failures[0], /\.rpc\(\) name must be a static string literal/);

  const typedUnion = makeFixture(t, {
    'apps/mobile/src/api/demo.ts': "export const go = (name: 'apply_a' | 'apply_b', values: object) => supabase.rpc(name, values);\n",
  });
  assert.deepEqual(checkRpcContracts(typedUnion).failures, []);
});
