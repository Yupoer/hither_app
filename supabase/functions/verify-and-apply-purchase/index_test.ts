import { createPurchaseHandler } from './index.ts';

const ACCOUNT_TOKEN = '11111111-1111-1111-1111-111111111111';
const USER_ID = 'user-1';
const TRANSACTION_ID = '100000000000001';

const envValues: Record<string, string> = {
  APPLE_BUNDLE_ID: 'app.hither.mobile',
  APPLE_STORE_ENVIRONMENT: 'Sandbox',
  PREMIUM_PRODUCT_IDS: 'app.hither.premium.monthly,app.hither.premium.annual',
  PREMIUM_TRIP_PRODUCT_ID: 'hither.small_trip_pass',
  PREMIUM_SUBSCRIPTION_GROUP_ID: 'hither-premium',
  APPLE_ROOT_CERT_SHA256: 'test-root',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'anon',
  SUPABASE_SERVICE_ROLE_KEY: 'service',
};

const transactionPayload = {
  bundleId: 'app.hither.mobile',
  environment: 'Sandbox',
  productId: 'app.hither.premium.monthly',
  subscriptionGroupIdentifier: 'hither-premium',
  type: 'Auto-Renewable Subscription',
  inAppOwnershipType: 'PURCHASED',
  appAccountToken: ACCOUNT_TOKEN,
  transactionId: TRANSACTION_ID,
  originalTransactionId: TRANSACTION_ID,
  purchaseDate: 1_800_000_000_000,
  expiresDate: 1_800_100_000_000,
  signedDate: 1_800_000_001_000,
};

function request(overrides: Record<string, unknown> = {}): Request {
  return new Request('https://example.test/verify-and-apply-purchase', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer user-jwt',
    },
    body: JSON.stringify({
      signed_transaction: 'txn-jws',
      transaction_id: TRANSACTION_ID,
      product_id: 'app.hither.premium.monthly',
      ...overrides,
    }),
  });
}

async function body(response: Response): Promise<Record<string, unknown>> {
  return await response.json() as Record<string, unknown>;
}

function handlerFor(options: {
  anonymous?: boolean;
  apply?: Record<string, unknown> | null;
  applyError?: unknown;
  environment?: string;
  onRpc?: () => void;
  env?: Record<string, string | undefined>;
  onUserKey?: (key: string) => void;
  trip?: boolean;
}) {
  const payload = options.trip
    ? {
      ...transactionPayload,
      environment: options.environment ?? 'Sandbox',
      productId: 'hither.small_trip_pass',
      type: 'Consumable',
      subscriptionGroupIdentifier: undefined,
      expiresDate: undefined,
    }
    : { ...transactionPayload, environment: options.environment ?? 'Sandbox' };
  return createPurchaseHandler({
    env: (name) => (options.env && name in options.env ? options.env[name] : envValues[name]),
    now: () => 1_800_000_010_000,
    verifyJws: () => Promise.resolve({
      ok: true as const,
      header: { alg: 'ES256' },
      payload: payload as never,
      jwsSha256: 'hash-txn',
    }),
    createUser: (_url, key) => {
      options.onUserKey?.(key);
      return {
      auth: {
        getUser: async () => ({
          data: { user: { id: USER_ID, is_anonymous: options.anonymous === true } },
          error: null,
        }),
      },
    };
    },
    createAdmin: () => ({
      rpc: async () => {
        options.onRpc?.();
        return {
          data: options.apply ?? {
            ok: true,
            durable: true,
            duplicate: false,
            status: 'active',
            entitlementVersion: 1,
            personalPremiumActive: true,
          },
          error: options.applyError ?? null,
        };
      },
      from: () => ({
        select() { return this; },
        eq() { return this; },
        maybeSingle: async () => ({
          data: { app_account_token: ACCOUNT_TOKEN },
          error: null,
        }),
      }),
    }),
  });
}

Deno.test('durable purchase returns DB entitlementVersion not client flags', async () => {
  const response = await handlerFor({})(request({ isPremium: true, plan: 'forged' }));
  const result = await body(response);
  if (response.status !== 200 || result.durable !== true) {
    throw new Error(`expected durable grant, got ${response.status}`);
  }
  if (result.entitlementVersion !== 1 || result.personalPremiumActive !== true) {
    throw new Error('projection fields must come from the ledger');
  }
});

Deno.test('duplicate apply stays durable without a second grant', async () => {
  const response = await handlerFor({
    apply: {
      ok: true,
      durable: true,
      duplicate: true,
      status: 'active',
      entitlementVersion: 1,
      personalPremiumActive: true,
    },
  })(request());
  const result = await body(response);
  if (result.durable !== true || result.duplicate !== true) {
    throw new Error('duplicate apply must remain durable');
  }
});

Deno.test('anonymous callers cannot verify a purchase', async () => {
  const response = await handlerFor({ anonymous: true })(request());
  const result = await body(response);
  if (response.status !== 403 || result.error !== 'anonymous_upgrade_required') {
    throw new Error(`anonymous must fail closed, got ${response.status}`);
  }
});

Deno.test('cross-user originalTransactionId returns 422 and does not look durable', async () => {
  const response = await handlerFor({
    apply: { ok: false, error: 'transaction_binding_mismatch' },
  })(request());
  const result = await body(response);
  if (response.status !== 422 || result.ok !== false || result.durable === true) {
    throw new Error('binding mismatch must not grant');
  }
});

Deno.test('Production JWS cannot reach Sandbox subscription or trip ledgers', async () => {
  for (const trip of [false, true]) {
    let rpcCalls = 0;
    const response = await handlerFor({
      environment: 'Production',
      onRpc: () => rpcCalls += 1,
      trip,
    })(request(trip
      ? { product_id: 'hither.small_trip_pass', group_id: 'group-1' }
      : {}));
    const result = await body(response);
    if (response.status !== 422 || result.error !== 'environment_mismatch') {
      throw new Error(`${trip ? 'trip' : 'subscription'} environment mismatch was not rejected`);
    }
    if (rpcCalls !== 0) throw new Error('environment mismatch reached an entitlement ledger');
  }
});

Deno.test('Xcode JWS is rejected on deployed functions', async () => {
  const response = await handlerFor({ environment: 'Xcode' })(request());
  const result = await body(response);
  if (response.status !== 422 || result.error !== 'environment_mismatch') {
    throw new Error(`Xcode must be rejected, got ${response.status} ${result.error}`);
  }
});

Deno.test('trip consumable requires an explicit group binding', async () => {
  const response = await handlerFor({ trip: true })(request({
    product_id: 'hither.small_trip_pass',
  }));
  const result = await body(response);
  if (response.status !== 400 || result.error !== 'group_required') {
    throw new Error(`trip group binding must be required, got ${response.status}`);
  }
});

Deno.test('trip consumable returns team durable state without personal Premium', async () => {
  const response = await handlerFor({
    trip: true,
    apply: {
      ok: true,
      durable: true,
      duplicate: false,
      status: 'active',
      plan_code: 'small_trip_pass',
      is_premium: true,
      team_premium_active: true,
      started_at: '2026-08-25T00:00:00.000Z',
      expires_at: '2026-09-04T00:00:00.000Z',
    },
  })(request({
    product_id: 'hither.small_trip_pass',
    group_id: 'group-1',
  }));
  const result = await body(response);
  if (response.status !== 200 || result.durable !== true || result.teamPremiumActive !== true) {
    throw new Error(`trip durable state failed: ${response.status}`);
  }
  if (result.personalPremiumActive === true) throw new Error('trip pass leaked into personal Premium');
});

Deno.test('user client authenticates with the publishable key when one is configured', async () => {
  const keys: string[] = [];
  const response = await handlerFor({
    env: { SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: 'sb_publishable_test' }) },
    onUserKey: (key) => keys.push(key),
  })(request());
  if (response.status !== 200) throw new Error(`status ${response.status}`);
  if (keys.join() !== 'sb_publishable_test') throw new Error(`user key ${keys.join()}`);
});

Deno.test('user client falls back to the legacy anon key without a publishable key', async () => {
  const keys: string[] = [];
  await handlerFor({ env: { SUPABASE_PUBLISHABLE_KEYS: undefined }, onUserKey: (key) => keys.push(key) })(request());
  if (keys.join() !== 'anon') throw new Error(`user key ${keys.join()}`);
});
