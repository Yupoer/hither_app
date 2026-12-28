// APNs over HTTP/2 with token-based (.p8) auth, for Deno / Supabase Edge runtime.
//
// Deno's fetch negotiates HTTP/2 for https automatically, which APNs requires.
// The provider token is a short-lived ES256 JWT signed with the .p8 key; Apple
// allows reusing it for up to ~1h, so we cache it per cold start.

export interface ApnsConfig {
  /** Full PEM contents of the AuthKey_XXX.p8 (PKCS#8). */
  key: string;
  keyId: string;
  teamId: string;
  bundleId: string;
  /** 'sandbox' for dev builds, 'production' for TestFlight/App Store. */
  env: "sandbox" | "production";
}

function base64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const body = pem
    .replace(/-----BEGIN [^-]+-----/, "")
    .replace(/-----END [^-]+-----/, "")
    .replace(/\s+/g, "");
  const bin = atob(body);
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return buf.buffer;
}

let cachedToken: { jwt: string; iat: number } | null = null;

/** Build (or reuse) the APNs provider JWT. Refreshes after ~50 minutes. */
export async function providerToken(cfg: ApnsConfig): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cachedToken && now - cachedToken.iat < 50 * 60) {
    return cachedToken.jwt;
  }
  const header = base64url(
    new TextEncoder().encode(JSON.stringify({ alg: "ES256", kid: cfg.keyId })),
  );
  const claims = base64url(
    new TextEncoder().encode(JSON.stringify({ iss: cfg.teamId, iat: now })),
  );
  const signingInput = `${header}.${claims}`;

  const cryptoKey = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(cfg.key),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    cryptoKey,
    new TextEncoder().encode(signingInput),
  );
  // Web Crypto returns the raw r||s signature, which is exactly ES256/JWT form.
  const jwt = `${signingInput}.${base64url(new Uint8Array(sig))}`;
  cachedToken = { jwt, iat: now };
  return jwt;
}

export interface ApnsResult {
  token: string;
  status: number;
  /** True when Apple says the token is permanently invalid (410 / BadDeviceToken). */
  dead: boolean;
}

export interface AlertPayload {
  title: string;
  body: string;
  category?: string;
  collapseId?: string;
  data?: Record<string, unknown>;
}

export interface LiveActivityContentState {
  navigationSessionId?: string;
  destinationId?: string;
  personalArrived?: boolean;
  personalArrivalAtMs?: number;
  personalArrivalSequence?: number;
  status?: string;
  gatheringTitle: string;
  distanceMeters: number;
  etaSeconds: number;
  sampledAtMs?: number;
  etaTargetAtMs?: number;
  progress: number;
  gatheredCount: number;
  memberCount: number;
  accentHex: string;
  travelMode: string;
  memberEmojis: string[];
  memberArrived: boolean[];
  language?: string;
}

export interface LiveActivityPayload {
  event: "update" | "end";
  timestamp: number;
  contentState: LiveActivityContentState;
}

/** ETA origin is a stored sample clock, independent of APNs event ordering. */
export function liveActivityEtaFields(etaSeconds: number | null | undefined, updatedAt: string | null | undefined): {
  sampledAtMs?: number; etaTargetAtMs?: number;
} {
  if (etaSeconds == null || !Number.isFinite(etaSeconds) || !updatedAt) return {};
  const sampledAtMs = Date.parse(updatedAt);
  return Number.isFinite(sampledAtMs)
    ? { sampledAtMs, etaTargetAtMs: sampledAtMs + Math.max(0, etaSeconds) * 1000 } : {};
}

/**
 * Remote updates contain a complete position/ETA snapshot. Never give an older
 * snapshot a new event time: ActivityKit would replace a newer native update.
 * Authoritative end events may use now regardless of the last position sample.
 */
export function liveActivityOrderingTimestamp(event: 'update' | 'end', updatedAt: string | null | undefined, nowMs: number): number | null {
  if (!Number.isFinite(nowMs) || nowMs < 0) return null;
  if (event === 'end') return Math.floor(nowMs / 1000);
  if (!updatedAt) return null;
  const sampledAtMs = Date.parse(updatedAt);
  // Clock-skewed/unknown snapshots cannot safely establish update ordering.
  if (!Number.isFinite(sampledAtMs) || sampledAtMs < 0 || sampledAtMs > nowMs) return null;
  return Math.floor(sampledAtMs / 1000);
}

export interface LiveActivityStartPayload {
  timestamp: number;
  attributesType: string;
  attributes: Record<string, unknown>;
  contentState: Record<string, unknown>;
}

export interface BackgroundLocationRefreshPayload {
  category?: "location_refresh" | "navigation_session";
  groupId: string;
}

function apnsHost(cfg: ApnsConfig): string {
  return cfg.env === "production"
    ? "api.push.apple.com"
    : "api.sandbox.push.apple.com";
}

function sanitizeCollapseId(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const ascii = raw.replace(/[^\x20-\x7e]/g, "").trim().slice(0, 64);
  return ascii.length > 0 ? ascii : undefined;
}

export function buildAlertRequest(
  cfg: ApnsConfig,
  jwt: string,
  deviceToken: string,
  payload: AlertPayload,
): { url: string; init: RequestInit } {
  const collapseId = sanitizeCollapseId(payload.collapseId);
  return {
    url: `https://${apnsHost(cfg)}/3/device/${deviceToken}`,
    init: {
      method: "POST",
      headers: {
        authorization: `bearer ${jwt}`,
        "apns-topic": cfg.bundleId,
        "apns-push-type": "alert",
        "apns-priority": "10",
        ...(collapseId ? { "apns-collapse-id": collapseId } : {}),
        "content-type": "application/json",
      },
      body: JSON.stringify({
        aps: {
          alert: { title: payload.title, body: payload.body },
          sound: "default",
          ...(payload.category ? { category: payload.category } : {}),
        },
        ...(payload.data ?? {}),
      }),
    },
  };
}

export function buildLiveActivityRequest(
  cfg: ApnsConfig,
  jwt: string,
  activityToken: string,
  payload: LiveActivityPayload,
): { url: string; init: RequestInit } {
  return {
    url: `https://${apnsHost(cfg)}/3/device/${activityToken}`,
    init: {
      method: "POST",
      headers: {
        authorization: `bearer ${jwt}`,
        "apns-topic": `${cfg.bundleId}.push-type.liveactivity`,
        "apns-push-type": "liveactivity",
        "apns-priority": "5",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        aps: {
          timestamp: payload.timestamp,
          event: payload.event,
          "content-state": payload.contentState,
        },
      }),
    },
  };
}

export function buildLiveActivityStartRequest(
  cfg: ApnsConfig,
  jwt: string,
  pushToStartToken: string,
  payload: LiveActivityStartPayload,
): { url: string; init: RequestInit } {
  return {
    url: `https://${apnsHost(cfg)}/3/device/${pushToStartToken}`,
    init: {
      method: "POST",
      headers: {
        authorization: `bearer ${jwt}`,
        "apns-topic": `${cfg.bundleId}.push-type.liveactivity`,
        "apns-push-type": "liveactivity",
        "apns-priority": "10",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        aps: {
          timestamp: payload.timestamp,
          event: "start",
          "attributes-type": payload.attributesType,
          attributes: payload.attributes,
          "content-state": payload.contentState,
        },
      }),
    },
  };
}

export function buildBackgroundLocationRefreshRequest(
  cfg: ApnsConfig,
  jwt: string,
  deviceToken: string,
  payload: BackgroundLocationRefreshPayload,
): { url: string; init: RequestInit } {
  return {
    url: `https://${apnsHost(cfg)}/3/device/${deviceToken}`,
    init: {
      method: "POST",
      headers: {
        authorization: `bearer ${jwt}`,
        "apns-topic": cfg.bundleId,
        "apns-push-type": "background",
        "apns-priority": "5",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        aps: { "content-available": 1 },
        category: payload.category ?? "location_refresh",
        groupId: payload.groupId,
      }),
    },
  };
}

async function resultFromResponse(
  token: string,
  res: Response,
): Promise<ApnsResult> {
  let reason = "";
  if (res.status !== 200) {
    reason = (await res.text().catch(() => "")) || "";
  }
  const dead = res.status === 410 || reason.includes("BadDeviceToken") ||
    reason.includes("Unregistered");
  return { token, status: res.status, dead };
}

/** Send one alert notification to a single device token. */
export async function sendApns(
  cfg: ApnsConfig,
  jwt: string,
  deviceToken: string,
  payload: AlertPayload,
): Promise<ApnsResult> {
  const request = buildAlertRequest(cfg, jwt, deviceToken, payload);
  return resultFromResponse(deviceToken, await fetch(request.url, request.init));
}

export async function sendLiveActivityApns(
  cfg: ApnsConfig,
  jwt: string,
  activityToken: string,
  payload: LiveActivityPayload,
): Promise<ApnsResult> {
  const request = buildLiveActivityRequest(cfg, jwt, activityToken, payload);
  return resultFromResponse(
    activityToken,
    await fetch(request.url, request.init),
  );
}

export async function sendLiveActivityStartApns(
  cfg: ApnsConfig,
  jwt: string,
  pushToStartToken: string,
  payload: LiveActivityStartPayload,
): Promise<ApnsResult> {
  const request = buildLiveActivityStartRequest(
    cfg,
    jwt,
    pushToStartToken,
    payload,
  );
  return resultFromResponse(
    pushToStartToken,
    await fetch(request.url, request.init),
  );
}

export async function sendBackgroundLocationRefresh(
  cfg: ApnsConfig,
  jwt: string,
  deviceToken: string,
  payload: BackgroundLocationRefreshPayload,
): Promise<ApnsResult> {
  const request = buildBackgroundLocationRefreshRequest(
    cfg,
    jwt,
    deviceToken,
    payload,
  );
  return resultFromResponse(
    deviceToken,
    await fetch(request.url, request.init),
  );
}

export function readApnsConfig(): ApnsConfig {
  const env = (Deno.env.get("APNS_ENV") ?? "sandbox") as
    | "sandbox"
    | "production";
  const key = Deno.env.get("APNS_KEY");
  const keyId = Deno.env.get("APNS_KEY_ID");
  const teamId = Deno.env.get("APNS_TEAM_ID");
  const bundleId = Deno.env.get("APNS_BUNDLE_ID");
  if (!key || !keyId || !teamId || !bundleId) {
    throw new Error(
      "Missing APNs secrets: set APNS_KEY, APNS_KEY_ID, APNS_TEAM_ID, APNS_BUNDLE_ID (and optionally APNS_ENV).",
    );
  }
  return { key, keyId, teamId, bundleId, env };
}
