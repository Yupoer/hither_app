// Authenticated APNs + FCM fan-out for alerts and ActivityKit remote updates.
// Postgres triggers call this function with a Vault-backed shared secret.
//
// Platform split: push_tokens.platform ios → APNs, android → FCM HTTP v1.
// Live Activity / push-to-start remain iOS/APNs only.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import type { Database } from "../_shared/database.types.ts";
import { commandSenderIsAuthorized, webhookAuthorization } from "./auth.ts";
import { isExpiredPush } from "./deadline.ts";
import {
  providerToken,
  liveActivityEtaFields,
  liveActivityOrderingTimestamp,
  readApnsConfig,
  sendApns,
  sendBackgroundLocationRefresh,
  sendLiveActivityApns,
  sendLiveActivityStartApns,
  type ApnsConfig,
  type LiveActivityContentState,
} from "./apns.ts";
import {
  fcmAccessToken,
  readFcmConfig,
  sendFcm,
  sendFcmData,
  type FcmConfig,
} from "./fcm.ts";
import {
  deadTokens,
  deliverProvider,
  deliveryStatus,
  emptyReport,
  mergeReports,
  summarizeDelivery,
  withControlDelivery,
  type DeliveryReport,
} from "./delivery.ts";
import {
  alertActionCategory,
  buildMessage,
  shouldSendAlert,
  prefColumn,
  type PushPayload,
} from "./messages.ts";
import {
  currentMemberRecipientIds,
  locationRefreshRecipientIds,
  navigationControlRecipientIds,
  navigationScopeMembers,
  specialAlertRecipientIds,
} from "./recipients.ts";
import { collapseIdFromPayload, eventIdsFromPayload } from "./eventId.ts";
import { deliverWithSenderFallback } from "./senderFallback.ts";
import { navigationRemoteRecipients, navigationStartRecipients } from "./navigationStart.ts";

interface MembershipRow {
  user_id: string;
  role: "leader" | "follower";
  subgroup_id: string | null;
  solo: boolean;
  status: "active" | "idle" | "arrived" | "offline";
}

interface LiveSessionRow {
  updated_at?: string;
  user_id: string;
  group_id: string;
  destination_id: string;
  push_token: string;
  initial_distance_m: number;
  current_distance_m: number;
  eta_seconds: number | null;
  travel_mode: "walk" | "transit" | "drive" | "bicycle";
  last_progress_bucket?: number | null;
  accent_hex?: string | null;
}

interface DeviceLiveActivityTokenRow {
  user_id: string;
  device_id: string;
  push_to_start_token: string;
  accent_hex?: string | null;
}

export interface RawDeviceTokenRow {
  user_id: string;
  token: string;
  platform?: string | null;
  device_id?: string | null;
  updated_at?: string | null;
}

interface DeviceTokenRow {
  user_id: string;
  token: string;
  platform: "ios" | "android";
}

function readSupabaseAdminKey(): string {
  const secretKeys = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (secretKeys) {
    const defaultKey = (JSON.parse(secretKeys) as Record<string, string>).default;
    if (defaultKey) return defaultKey;
  }

  const legacyKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!legacyKey) throw new Error("Supabase admin key is not configured");
  return legacyKey;
}

const supabase = createClient<Database>(
  Deno.env.get("SUPABASE_URL")!,
  readSupabaseAdminKey(),
);

function normalizePlatform(raw: unknown): "ios" | "android" {
  return raw === "android" ? "android" : "ios";
}

function splitByPlatform(rows: DeviceTokenRow[]): {
  ios: DeviceTokenRow[];
  android: DeviceTokenRow[];
} {
  const ios: DeviceTokenRow[] = [];
  const android: DeviceTokenRow[] = [];
  for (const row of rows) {
    if (row.platform === "android") android.push(row);
    else ios.push(row);
  }
  return { ios, android };
}

// Dual-path event identity: production helpers live in eventId.ts
// (keep lockstep with mobile buildAlignedNotificationEventId).

function alertData(payload: PushPayload): Record<string, string | undefined | null> {
  return {
    category: payload.category,
    groupId: payload.group_id,
    memberId: payload.member_id,
    senderId: payload.sender_id,
    requestId: payload.request_id,
    type: payload.type,
    status: payload.status,
    destinationId: payload.destination_id,
    entityId: payload.entity_id,
    // Dual-path dedup with Realtime local presentation (Ticket 02 / SUG-3).
    ...eventIdsFromPayload(payload),
  };
}

export function dedupeDeviceTokenRows(rows: RawDeviceTokenRow[]): DeviceTokenRow[] {
  const byDevice = new Map<string, { row: DeviceTokenRow; updatedAtMs: number; order: number }>();
  const result: DeviceTokenRow[] = [];
  const seenTokens = new Set<string>();

  for (let index = 0; index < rows.length; index++) {
    const raw = rows[index];
    const normalized: DeviceTokenRow = {
      user_id: raw.user_id,
      token: raw.token,
      platform: normalizePlatform(raw.platform),
    };
    const deviceId = typeof raw.device_id === "string" && raw.device_id.trim().length > 0
      ? raw.device_id.trim()
      : null;
    if (!deviceId) {
      if (!seenTokens.has(normalized.token)) {
        seenTokens.add(normalized.token);
        result.push(normalized);
      }
      continue;
    }
    const key = `${raw.user_id}:${deviceId}`;
    const parsed = raw.updated_at ? Date.parse(raw.updated_at) : Number.NaN;
    const updatedAtMs = Number.isFinite(parsed) ? parsed : -1;
    const existing = byDevice.get(key);
    if (
      !existing ||
      updatedAtMs > existing.updatedAtMs ||
      (updatedAtMs === existing.updatedAtMs && index > existing.order)
    ) {
      byDevice.set(key, { row: normalized, updatedAtMs, order: index });
    }
  }

  for (const entry of byDevice.values()) {
    if (!seenTokens.has(entry.row.token)) {
      seenTokens.add(entry.row.token);
      result.push(entry.row);
    }
  }
  return result;
}

async function loadTokenRows(userIds: string[]): Promise<DeviceTokenRow[]> {
  if (userIds.length === 0) return [];
  const { data, error } = await supabase
    .from("push_tokens")
    .select("user_id, token, platform, device_id, updated_at")
    .in("user_id", userIds);
  if (error) throw error;
  return dedupeDeviceTokenRows((data ?? []) as RawDeviceTokenRow[]);
}

async function loadCurrentMemberIds(
  groupId: string,
  userIds: string[],
): Promise<string[]> {
  const candidates = [...new Set(userIds.filter((userId) => userId.length > 0))];
  if (candidates.length === 0) return [];

  const { data, error } = await supabase.rpc("current_push_member_ids", {
    p_group_id: groupId,
    p_user_ids: candidates,
  });
  if (error) throw error;
  return currentMemberRecipientIds(candidates, (data ?? []) as { user_id: string }[]);
}

async function filterCurrentMemberRows<T extends { user_id: string }>(
  groupId: string,
  rows: T[],
): Promise<T[]> {
  const currentIds = new Set(await loadCurrentMemberIds(groupId, rows.map((row) => row.user_id)));
  return rows.filter((row) => currentIds.has(row.user_id));
}

async function loadCurrentMemberTokenRows(
  groupId: string,
  userIds: string[],
): Promise<DeviceTokenRow[]> {
  return loadTokenRows(await loadCurrentMemberIds(groupId, userIds));
}

/**
 * Resolve notification copy inputs once per webhook.  The row payload carries
 * stable ids; names/titles are enrichment only, so event identity stays based
 * on the original ids and Realtime can dedupe the same event.
 */
async function enrichNotificationPayload(payload: PushPayload): Promise<PushPayload> {
  const memberId = payload.member_id ?? (
    payload.category === "arrival" || payload.category === "straggler"
      ? payload.sender_id
      : null
  );
  let destinationId = payload.destination_id ?? null;

  if (!destinationId && payload.category === "journey") {
    const { data } = await supabase
      .from("groups")
      .select("active_destination_id")
      .eq("id", payload.group_id)
      .maybeSingle();
    destinationId = (data?.active_destination_id as string | null | undefined) ?? null;
  }

  const [destinationResponse, memberResponse] = await Promise.all([
    !payload.title && destinationId
      ? supabase.from("itinerary_items").select("title").eq("id", destinationId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    !payload.member_name && memberId && memberId !== payload.sender_id
      ? supabase.from("profiles").select("nickname").eq("id", memberId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);

  // Enrichment is deliberately best effort.  A missing row keeps the explicit
  // generic fallback in buildMessage; it must not drop a valid notification.
  const title = !payload.title
    ? (destinationResponse.data?.title as string | undefined)?.trim()
    : undefined;
  const memberName = !payload.member_name
    ? memberId === payload.sender_id
      ? payload.sender_name?.trim()
      : (memberResponse.data?.nickname as string | undefined)?.trim()
    : undefined;
  return {
    ...payload,
    ...(title ? { title } : {}),
    ...(memberName ? { member_name: memberName } : {}),
  };
}

function requireFcmConfig(): FcmConfig {
  const cfg = readFcmConfig();
  if (!cfg) {
    throw new Error("Missing FCM config: set FIREBASE_SERVICE_ACCOUNT_JSON for Android tokens");
  }
  return cfg;
}

async function sendAlerts(
  tokenRows: DeviceTokenRow[],
  payload: PushPayload,
  memberByUser: Map<string, MembershipRow>,
): Promise<DeliveryReport> {
  if (tokenRows.length === 0 || !shouldSendAlert(payload)) return emptyReport();
  const { ios, android } = splitByPlatform(tokenRows);
  const { title, body } = buildMessage(payload);
  const data = alertData(payload);
  const collapseId = collapseIdFromPayload(payload);

  return mergeReports(...await Promise.all([
    deliverProvider("apns", ios, async () => {
      const cfg = readApnsConfig();
      const jwt = await providerToken(cfg);
      return ({ token, user_id }) =>
        sendApns(cfg, jwt, token, {
          title,
          body,
          category: alertActionCategory(payload.category, memberByUser.get(user_id)?.role),
          collapseId,
          data: { ...data, recipientId: user_id },
        });
    }),
    deliverProvider("fcm", android, async () => {
      const cfg = requireFcmConfig();
      const access = await fcmAccessToken(cfg);
      return ({ token, user_id }) =>
        sendFcm(cfg, access, token, { title, body, data: { ...data, recipientId: user_id } });
    }),
  ]));
}

async function sendBackgroundLocationRefreshes(
  tokenRows: DeviceTokenRow[],
  payload: PushPayload,
  category: "navigation_session" | "location_refresh" =
    payload.category === "navigation_session" ? "navigation_session" : "location_refresh",
): Promise<DeliveryReport> {
  if (tokenRows.length === 0) return emptyReport();
  const { ios, android } = splitByPlatform(tokenRows);

  return mergeReports(...await Promise.all([
    deliverProvider("apns", ios, async () => {
      const cfg = readApnsConfig();
      const jwt = await providerToken(cfg);
      return ({ token }) =>
        sendBackgroundLocationRefresh(cfg, jwt, token, { category, groupId: payload.group_id });
    }),
    deliverProvider("fcm", android, async () => {
      const cfg = requireFcmConfig();
      const access = await fcmAccessToken(cfg);
      return ({ token }) =>
        sendFcmData(cfg, access, token, { data: { category, groupId: payload.group_id } });
    }),
  ]));
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  const authorization = webhookAuthorization(
    Deno.env.get("PUSH_WEBHOOK_SECRET"),
    req.headers.get("x-hither-webhook-secret"),
  );
  if (authorization === "not_configured") return json({ error: "webhook secret not configured" }, 500);
  if (authorization === "unauthorized") return json({ error: "unauthorized" }, 401);

  let payload: PushPayload;
  try {
    payload = await req.json();
  } catch {
    return json({ error: "invalid json" }, 400);
  }
  if (!payload?.category || !payload?.group_id || !payload?.sender_id) {
    return json({ error: "missing category/group_id/sender_id" }, 400);
  }
  if (isExpiredPush(payload)) return json({ sent: 0, ignored: "expired_command" });

  try {
    const { data: memberData, error: memberError } = await supabase
      .from("memberships")
      .select("user_id, role, subgroup_id, solo, status")
      .eq("group_id", payload.group_id);
    if (memberError) throw memberError;

    const members = (memberData ?? []) as MembershipRow[];
    const memberByUser = new Map(members.map((member) => [member.user_id, member]));
    let sender = memberByUser.get(payload.sender_id);
    if (payload.category === "member_left") {
      const { data: departure, error: departureError } = await supabase.from("group_alerts")
        .select("id").eq("id", payload.entity_id!).eq("group_id", payload.group_id)
        .eq("sender_id", payload.sender_id).eq("kind", "member_left").maybeSingle();
      if (departureError) throw departureError;
      if (!departure) return json({ error: "departure event is not recorded" }, 403);
      sender ??= { user_id: payload.sender_id, role: "follower", subgroup_id: null, solo: false, status: "offline" };
    }
    if (!sender) return json({ error: "sender is not a group member" }, 403);
    if (!commandSenderIsAuthorized(payload, sender.role)) {
      return json({ error: "sender is not authorized for command" }, 403);
    }

    payload = await deliverWithSenderFallback(
      payload,
      sender.role,
      async () => {
        const { data, error } = await supabase
          .from("profiles")
          .select("nickname")
          .eq("id", payload.sender_id)
          .maybeSingle();
        return {
          data: data as { nickname?: unknown } | null,
          error,
        };
      },
      enrichNotificationPayload,
    );

    if (payload.category === "navigation_session") {
      return await handleNavigationSession(
        payload,
        members,
        sender,
        memberByUser,
      );
    }
    if (payload.category === "arrival_correction") {
      return await handleArrivalCorrection(payload, members);
    }

    const inSenderScope = (member: MembershipRow) =>
      member.subgroup_id === (payload.category === "journey" ? null : sender.subgroup_id);

    // Meet-time + straggler: notify everyone in scope including the sender
    // (leader who set the clock / who detected the straggler). Other alerts
    // exclude the sender and solo members.
    const includeSenderBroadcast =
      payload.category === "meet_time_set" ||
      payload.category === "meet_time_cleared" ||
      payload.category === "meet_warning" ||
      payload.category === "meet_due" ||
      payload.category === "straggler";
    const wholeGroupCommand =
      payload.category === "leader_commands" || payload.category === "follower_requests";
    // Unified special recipients (arrival → leaders; request_start → leaders).
    const specialCandidates = specialAlertRecipientIds(payload, members);

    // Alerts are scoped to the sender's main team/subgroup. Solo members never
    // receive general notifications (except pure meet-time, which includes all).
    // Explicit target_user_id (e.g. complete_gathering_stop per-member + leader
    // this-device) wins and may include the sender — do not re-filter them out.
    const alertCandidates = payload.category === "live_activity" ||
        payload.category === "location_refresh"
      ? []
      : typeof payload.target_user_id === "string" && payload.target_user_id.length > 0
      ? [payload.target_user_id]
      : specialCandidates
      ? specialCandidates
      : members
        .filter((member) =>
          payload.category === "gathering_request"
            ? member.role === "leader"
            : wholeGroupCommand
            ? true
            : inSenderScope(member)
        )
        .filter((member) => {
          if (
            payload.category === "meet_time_set" ||
            payload.category === "meet_time_cleared" ||
            payload.category === "meet_warning" ||
            payload.category === "meet_due"
          ) {
            return true;
          }
          if (member.solo) return false;
          if (includeSenderBroadcast) return true;
          return member.user_id !== payload.sender_id;
        })
        .map((member) => member.user_id);

    const allowedAlertUsers = await filterNotificationPreferences(
      alertCandidates,
      payload.category,
    );

    const controlRecipients = payload.category === "arrival"
      ? navigationControlRecipientIds(payload.sender_id, members, sender.subgroup_id ?? null)
      : [];
    const [tokenResult, refreshTokenResult, controlTokenResult, liveSessionResult] = await Promise.allSettled([
      loadCurrentMemberTokenRows(payload.group_id, allowedAlertUsers),
      loadCurrentMemberTokenRows(payload.group_id, locationRefreshRecipientIds(payload)),
      loadCurrentMemberTokenRows(payload.group_id, controlRecipients),
      loadLiveSessions(payload, members, sender),
    ]);
    if (tokenResult.status === "rejected") throw tokenResult.reason;
    if (refreshTokenResult.status === "rejected") throw refreshTokenResult.reason;
    if (controlTokenResult.status === "rejected") throw controlTokenResult.reason;
    if (liveSessionResult.status === "rejected") throw liveSessionResult.reason;
    const tokenRows = tokenResult.value;
    const refreshTokenRows = refreshTokenResult.value;
    const controlTokenRows = controlTokenResult.value;
    const liveSessions = liveSessionResult.value;

    const meetTimeMs =
      payload.category === "meet_warning" && payload.destination_id && payload.meet_at
        ? Date.parse(payload.meet_at)
        : Number.NaN;
    const shouldStartMeetCountdown =
      Number.isFinite(meetTimeMs) && meetTimeMs > Date.now() && allowedAlertUsers.length > 0;
    const scopeMembers = members.filter(inSenderScope);

    if (tokenRows.length === 0 && refreshTokenRows.length === 0 && controlTokenRows.length === 0
      && liveSessions.length === 0 && !shouldStartMeetCountdown) {
      return json({
        sent: 0,
        apnsSent: 0,
        fcmSent: 0,
        total: 0,
        liveActivitySent: 0,
        reason: "no tokens",
      });
    }

    const [alertReport, refreshReport, controlReport, liveUpdateReport, meetStartResult] = await Promise.all([
      sendAlerts(tokenRows, payload, memberByUser),
      sendBackgroundLocationRefreshes(refreshTokenRows, payload),
      sendBackgroundLocationRefreshes(controlTokenRows, payload, "navigation_session"),
      sendLiveActivities(liveSessions, members, memberByUser, payload),
      shouldStartMeetCountdown
        ? sendMeetWarningLiveActivityStarts(payload, scopeMembers, allowedAlertUsers, meetTimeMs)
        : Promise.resolve({ report: emptyReport(), startRows: [] as DeviceLiveActivityTokenRow[] }),
    ]);
    const liveReport = mergeReports(liveUpdateReport, meetStartResult.report);
    const deviceReport = mergeReports(alertReport, refreshReport, controlReport);

    const deadDeviceTokens = deadTokens(deviceReport);
    if (deadDeviceTokens.length > 0) {
      await supabase.from("push_tokens").delete().in("token", deadDeviceTokens);
    }

    const deadActivityTokens = deadTokens(liveUpdateReport);
    if (deadActivityTokens.length > 0) {
      await supabase
        .from("live_activity_sessions")
        .delete()
        .in("push_token", deadActivityTokens);
    }

    const deadMeetStartTokens = deadTokens(meetStartResult.report);
    if (deadMeetStartTokens.length > 0) {
      await supabase
        .from("device_live_activity_tokens")
        .update({ push_to_start_token: null, live_activities_enabled: false })
        .in("push_to_start_token", deadMeetStartTokens);
    }

    if (payload.category === "journey" && payload.status === "paused") {
      const mainUsers = members.filter(member => member.subgroup_id == null).map(member => member.user_id);
      if (mainUsers.length) await supabase
        .from("live_activity_sessions")
        .delete()
        .eq("group_id", payload.group_id).in("user_id", mainUsers);
    }

    const deviceSummary = summarizeDelivery(deviceReport);
    const liveSummary = summarizeDelivery(liveReport);
    const allDeliveries = mergeReports(deviceReport, liveReport);
    return json({
      sent: deviceSummary.sent,
      apnsSent: deviceSummary.apnsSent,
      fcmSent: deviceSummary.fcmSent,
      rejected: deviceSummary.rejected + liveSummary.rejected,
      failed: deviceSummary.failed + liveSummary.failed,
      total: tokenRows.length + refreshTokenRows.length + controlTokenRows.length,
      locationRefreshSent: summarizeDelivery(refreshReport).sent,
      locationRefreshTotal: refreshTokenRows.length,
      controlSent: summarizeDelivery(controlReport).sent,
      controlTotal: controlTokenRows.length,
      liveActivitySent: liveSummary.sent,
      liveActivityTotal: liveSessions.length + meetStartResult.startRows.length,
      pruned: deadDeviceTokens.length + deadActivityTokens.length + deadMeetStartTokens.length,
      providerFailures: allDeliveries.failures,
    }, deliveryStatus(allDeliveries));
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown error";
    console.error("send-push failed", message);
    return json({ error: message }, 500);
  }
});

async function handleNavigationSession(
  payload: PushPayload,
  members: MembershipRow[],
  sender: MembershipRow,
  memberByUser: Map<string, MembershipRow>,
): Promise<Response> {
  if (!payload.session_id || !payload.destination_id || !payload.status) {
    return json({ error: "navigation session payload is incomplete" }, 400);
  }

  // Fence delayed events within their own scope; a newer subgroup session
  // must not suppress the main team's event or replace its activities.
  const { data: target, error: targetError } = await supabase.from("navigation_sessions")
    .select("id, scope_key, scope_subgroup_id, origin").eq("group_id", payload.group_id)
    .eq("id", payload.session_id).maybeSingle();
  if (targetError) throw targetError;
  if (!target) return json({ sent: 0, ignored: "deleted_session" });
  const { data: latest, error: latestError } = await supabase.from("navigation_sessions")
    .select("id, status, version").eq("group_id", payload.group_id)
    .eq("scope_key", target.scope_key)
    .order("started_at", { ascending: false }).limit(1).maybeSingle();
  if (latestError) throw latestError;
  if (!latest || latest.id !== payload.session_id || latest.status !== payload.status
    || latest.version !== payload.version) return json({ sent: 0, ignored: "superseded_session_event" });
  members = navigationScopeMembers(members, target.scope_subgroup_id);
  const origin = target.origin === 'scheduled' ? 'scheduled' : 'manual';
  const controlTokens = await loadCurrentMemberTokenRows(payload.group_id, navigationRemoteRecipients({
    origin,
    senderId: payload.sender_id,
    userIds: members.filter(member => !member.solo).map(member => member.user_id),
  }));
  const controlReport = await sendBackgroundLocationRefreshes(controlTokens, payload);
  if (controlReport.failures.length > 0) console.warn("navigation_control_delivery_failed");

  const isStart = payload.status === "active" && payload.version === 1;

  if (isStart) {
    const eligibleUserIds = await filterNotificationPreferences(
      members.filter((member) => !member.solo).map((member) => member.user_id),
      "navigation_session",
    );
    const [tokenResponse, groupResponse, destinationResponse, handleResponse] = await Promise.all([
      eligibleUserIds.length > 0
        ? supabase
          .from("device_live_activity_tokens")
          .select("user_id, device_id, push_to_start_token, accent_hex")
          .eq("live_activities_enabled", true)
          .not("push_to_start_token", "is", null)
          .in("user_id", eligibleUserIds)
        : Promise.resolve({ data: [], error: null }),
      supabase.from("groups").select("name").eq("id", payload.group_id).maybeSingle(),
      supabase.from("itinerary_items").select("title").eq("id", payload.destination_id)
        .maybeSingle(),
      supabase.from("live_activity_sessions").select("user_id")
        .eq("group_id", payload.group_id)
        .gt("expires_at", new Date().toISOString())
        .not("push_token", "is", null),
    ]);
    if (tokenResponse.error) throw tokenResponse.error;
    if (groupResponse.error) throw groupResponse.error;
    if (destinationResponse.error) throw destinationResponse.error;
    if (handleResponse.error) throw handleResponse.error;

    const startRowsRaw = (tokenResponse.data ?? []) as DeviceLiveActivityTokenRow[];
    const usersWithHandle = new Set(
      ((handleResponse.data ?? []) as { user_id: string }[]).map((row) => row.user_id),
    );
    // Reuse existing handles when switching; they must not keep the old destination.
    const recipients = navigationStartRecipients({ origin, senderId: payload.sender_id,
      userIds: eligibleUserIds, usersWithHandle,
      usersWithStartToken: new Set(startRowsRaw.map(row => row.user_id)) });
    const existingUsers = await loadCurrentMemberIds(payload.group_id, recipients.existingUserIds);
    let existingReport = emptyReport();
    if (existingUsers.length) {
      const { error } = await supabase.from("live_activity_sessions")
        .update({ destination_id: payload.destination_id, current_distance_m: 0,
          last_progress_bucket: 0, eta_seconds: null, updated_at: new Date().toISOString() })
        .eq("group_id", payload.group_id).gt("expires_at", new Date().toISOString())
        .in("user_id", existingUsers);
      if (error) throw error;
      const handles = (await loadLiveSessions(payload, members, sender))
        .filter(row => existingUsers.includes(row.user_id));
      existingReport = await sendLiveActivities(handles, members, memberByUser, payload);
    }
    const startCandidates = startRowsRaw.filter(row => recipients.startUserIds.includes(row.user_id));
    const fallbackUserIds = recipients.alertUserIds;
    const fallbackTokenRows = await loadCurrentMemberTokenRows(payload.group_id, fallbackUserIds);

    let startReport = emptyReport();
    let startRows: DeviceLiveActivityTokenRow[] = [];
    if (startCandidates.length > 0) {
      const timestamp = Math.floor(Date.now() / 1000);
      const groupName = (groupResponse.data?.name as string | undefined) ?? "Hithera";
      const gatheringTitle =
        (destinationResponse.data?.title as string | undefined) ?? "集合點";
      const userIds = members.filter((member) => !member.solo).map((member) => member.user_id);
      const [
        { data: startProfiles, error: startProfileError },
        { data: startArrivals, error: startArrivalError },
      ] = await Promise.all([
        userIds.length > 0
          ? supabase.from("profiles").select("id, avatar").in("id", userIds)
          : Promise.resolve({ data: [], error: null }),
        supabase.from("destination_arrivals").select("user_id")
          .eq("destination_id", payload.destination_id)
          .eq("navigation_session_id", payload.session_id),
      ]);
      if (startProfileError) throw startProfileError;
      if (startArrivalError) throw startArrivalError;
      const avatarByUser = new Map(
        (startProfiles ?? []).map((row) => [row.id as string, (row.avatar as string | null) ?? "🙂"]),
      );
      const arrivedIds = new Set((startArrivals ?? []).map(row => row.user_id));
      const visibleMembers = members;
      const memberEmojis = visibleMembers.map(
        (member) => avatarByUser.get(member.user_id) ?? "🙂",
      );
      const memberArrived = visibleMembers.map(member => arrivedIds.has(member.user_id));
      startRows = await filterCurrentMemberRows(payload.group_id, startCandidates);
      // Live Activity start is iOS-only.
      startReport = await deliverProvider("apns", startRows, async () => {
        const cfg = readApnsConfig();
        const jwt = await providerToken(cfg);
        return (row) =>
          sendLiveActivityStartApns(cfg, jwt, row.push_to_start_token, {
            timestamp,
            attributesType: "HitherGroupAttributes",
            attributes: { groupName },
            contentState: {
              navigationSessionId: payload.session_id,
              status: "starting",
              gatheringTitle,
              progress: 0,
              distanceMeters: 0,
              etaSeconds: 0,
              gatheredCount: memberArrived.filter(Boolean).length,
              memberCount: visibleMembers.length,
              accentHex: row.accent_hex ?? "#4C6FFF",
              memberEmojis,
              memberArrived,
            },
          });
      });
    }

    let fallbackReport = await sendAlerts(fallbackTokenRows, payload, memberByUser);
    const deadStartTokens = deadTokens(startReport);
    if (deadStartTokens.length > 0) {
      await supabase
        .from("device_live_activity_tokens")
        .update({ push_to_start_token: null, live_activities_enabled: false })
        .in("push_to_start_token", deadStartTokens);
      const deadStartUsers = startRows
        .filter((row) => deadStartTokens.includes(row.push_to_start_token))
        .map((row) => row.user_id)
        .filter((userId) => origin === 'manual' && userId !== payload.sender_id);
      const deadStartFallbackRows = await loadCurrentMemberTokenRows(
        payload.group_id,
        deadStartUsers,
      );
      fallbackReport = mergeReports(fallbackReport, await sendAlerts(deadStartFallbackRows, payload, memberByUser));
    }
    const deadFallbackTokens = deadTokens(fallbackReport);
    if (deadFallbackTokens.length > 0) {
      await supabase.from("push_tokens").delete().in("token", deadFallbackTokens);
    }
    const fallbackSummary = summarizeDelivery(fallbackReport);
    const activitySummary = summarizeDelivery(mergeReports(existingReport, startReport));
    const delivery = withControlDelivery(
      controlReport,
      mergeReports(existingReport, startReport, fallbackReport),
    );
    return json({
      sent: fallbackSummary.sent,
      apnsSent: fallbackSummary.apnsSent + activitySummary.sent,
      fcmSent: fallbackSummary.fcmSent,
      rejected: fallbackSummary.rejected + activitySummary.rejected,
      failed: fallbackSummary.failed + activitySummary.failed,
      liveActivitySent: activitySummary.sent,
      fallbackTotal: fallbackUserIds.length,
      liveActivityTotal: startRows.length,
      total: fallbackTokenRows.length + startRows.length,
      controlSent: delivery.controlSent,
      controlTotal: controlTokens.length,
      pruned: deadStartTokens.length + deadFallbackTokens.length,
      providerFailures: delivery.providerFailures,
    }, delivery.status);
  }

  const sessions = await loadLiveSessions(payload, members, sender);
  const activityReport = await sendLiveActivities(sessions, members, memberByUser, payload);
  const deadActivityTokens = deadTokens(activityReport);
  if (deadActivityTokens.length > 0) {
    await supabase
      .from("live_activity_sessions")
      .delete()
      .in("push_token", deadActivityTokens);
  }
  if (payload.status !== "active") {
    await supabase.from("live_activity_sessions").delete().eq("group_id", payload.group_id)
      .eq("destination_id", payload.destination_id);
  }
  const activitySummary = summarizeDelivery(activityReport);
  const delivery = withControlDelivery(controlReport, activityReport);
  return json({
    sent: 0,
    apnsSent: activitySummary.sent,
    fcmSent: 0,
    rejected: activitySummary.rejected,
    failed: activitySummary.failed,
    liveActivitySent: activitySummary.sent,
    liveActivityTotal: sessions.length,
    total: sessions.length,
    controlSent: delivery.controlSent,
    controlTotal: controlTokens.length,
    pruned: deadActivityTokens.length,
    providerFailures: delivery.providerFailures,
  }, delivery.status);
}

async function handleArrivalCorrection(
  payload: PushPayload,
  members: MembershipRow[],
): Promise<Response> {
  if (!payload.session_id) return json({ error: "arrival correction payload is incomplete" }, 400);
  const { data: session, error } = await supabase.from("navigation_sessions")
    .select("scope_subgroup_id").eq("group_id", payload.group_id).eq("id", payload.session_id).maybeSingle();
  if (error) throw error;
  if (!session) return json({ sent: 0, ignored: "deleted_session" });
  const controlTokens = await loadCurrentMemberTokenRows(payload.group_id,
    navigationControlRecipientIds(payload.sender_id, members, session.scope_subgroup_id ?? null));
  const report = await sendBackgroundLocationRefreshes(controlTokens, payload, "navigation_session");
  const deadDeviceTokens = deadTokens(report);
  if (deadDeviceTokens.length > 0) {
    await supabase.from("push_tokens").delete().in("token", deadDeviceTokens);
  }
  const summary = summarizeDelivery(report);
  return json({
    sent: 0,
    controlSent: summary.sent,
    controlTotal: controlTokens.length,
    rejected: summary.rejected,
    failed: summary.failed,
    pruned: deadDeviceTokens.length,
    providerFailures: report.failures,
  }, deliveryStatus(report));
}

async function filterNotificationPreferences(
  userIds: string[],
  category: PushPayload["category"],
): Promise<string[]> {
  if (userIds.length === 0) return [];

  const column = prefColumn(category);
  const { data, error } = await supabase
    .from("notification_preferences")
    .select("user_id, add_gathering, leader_commands, follower_requests, journey, arrival")
    .in("user_id", userIds);
  if (error) throw error;

  const disabled = new Set(
    (data ?? [])
      .filter((row) => row[column] === false)
      .map((row) => row.user_id as string),
  );
  return userIds.filter((userId) => !disabled.has(userId));
}

async function loadLiveSessions(
  payload: PushPayload,
  members: MembershipRow[],
  sender: MembershipRow,
): Promise<LiveSessionRow[]> {
  if (
    !["live_activity", "arrival", "straggler", "journey", "navigation_session"].includes(
      payload.category,
    )
  ) {
    return [];
  }

  let query = supabase
    .from("live_activity_sessions")
    .select(
      "user_id, group_id, destination_id, push_token, initial_distance_m, current_distance_m, eta_seconds, travel_mode, last_progress_bucket, accent_hex, updated_at",
    )
    .eq("group_id", payload.group_id)
    .not("push_token", "is", null);

  if (payload.category !== "navigation_session" || payload.status === "active") {
    query = query.gt("expires_at", new Date().toISOString());
  }

  if (payload.category === "live_activity") {
    if (!payload.target_user_id) return [];
    query = query.eq("user_id", payload.target_user_id);
  }

  if (payload.category === "navigation_session" || payload.category === "journey") {
    const scopedUsers = (payload.category === "journey"
      ? members.filter(member => member.subgroup_id == null) : members).map(member => member.user_id);
    if (!scopedUsers.length) return [];
    query = query.in("user_id", scopedUsers);
    if (payload.category === "navigation_session" && payload.destination_id) {
      query = query.eq("destination_id", payload.destination_id);
    }
  }

  const { data, error } = await query;
  if (error) throw error;

  const rows = (data ?? []) as LiveSessionRow[];
  if (payload.category !== "arrival" && payload.category !== "straggler") {
    return filterCurrentMemberRows(payload.group_id, rows);
  }

  const scopedUsers = new Set(
    members
      .filter((member) => member.subgroup_id === sender.subgroup_id)
      .map((member) => member.user_id),
  );
  return filterCurrentMemberRows(
    payload.group_id,
    rows.filter((session) => scopedUsers.has(session.user_id)),
  );
}

async function sendLiveActivities(
  sessions: LiveSessionRow[],
  members: MembershipRow[],
  memberByUser: Map<string, MembershipRow>,
  payload: PushPayload,
): Promise<DeliveryReport> {
  if (sessions.length === 0) return emptyReport();
  const destinationIds = [...new Set(sessions.map((session) => session.destination_id))];
  const userIds = members.map((member) => member.user_id);

  const [
    { data: destinations, error: destinationError },
    { data: profiles, error: profileError },
    { data: arrivals, error: arrivalError },
  ] = await Promise.all([
    supabase.from("itinerary_items").select("id, title").in("id", destinationIds),
    supabase.from("profiles").select("id, avatar").in("id", userIds),
    supabase.from("destination_arrivals").select("destination_id, user_id")
      .in("destination_id", destinationIds),
  ]);
  if (destinationError) throw destinationError;
  if (profileError) throw profileError;
  if (arrivalError) throw arrivalError;
  const arrivedKeys = new Set((arrivals ?? []).map(row => `${row.destination_id}:${row.user_id}`));
  const titleByDestination = new Map(
    (destinations ?? []).map((row) => [row.id as string, row.title as string]),
  );
  const avatarByUser = new Map(
    (profiles ?? []).map((row) => [row.id as string, (row.avatar as string | null) ?? "🙂"]),
  );
  const event = payload.category === "navigation_session"
    ? payload.status === "active" ? "update" as const : "end" as const
    : payload.category === "journey" && payload.status === "paused"
    ? "end" as const
    : "update" as const;
  const activityEventAtMs = Date.now();

  // Live Activity remote updates are APNs/ActivityKit only.
  return await deliverProvider("apns", sessions, async () => {
    const cfg: ApnsConfig = readApnsConfig();
    const jwt = await providerToken(cfg);
    return async (session) => {
      const timestamp = liveActivityOrderingTimestamp(event, session.updated_at, activityEventAtMs);
      if (timestamp == null) return null;
      const owner = memberByUser.get(session.user_id);
      const visibleMembers = owner
        ? members.filter((member) => member.subgroup_id === owner.subgroup_id)
        : [];
      const contentState: LiveActivityContentState = {
        destinationId: session.destination_id,
        navigationSessionId: payload.category === "navigation_session"
          ? payload.session_id ?? undefined
          : undefined,
        status: payload.category === "navigation_session"
          ? payload.status === "active" && payload.version === 1 ? "starting" : payload.status ?? undefined
          : undefined,
        gatheringTitle: titleByDestination.get(session.destination_id) ?? "集合點",
        distanceMeters: Math.max(0, Math.round(session.current_distance_m)),
        etaSeconds: Math.max(0, session.eta_seconds ?? 0),
        // updated_at and eta_seconds are stored as one estimate snapshot.
        ...liveActivityEtaFields(session.eta_seconds, session.updated_at),
        progress: clampProgress(
          session.last_progress_bucket != null
            ? session.last_progress_bucket / 20
            : 0,
        ),
        gatheredCount: visibleMembers.filter(member => arrivedKeys.has(`${session.destination_id}:${member.user_id}`)).length,
        memberCount: visibleMembers.length,
        accentHex: session.accent_hex ?? "#4C6FFF",
        travelMode: session.travel_mode,
        memberEmojis: visibleMembers.map(
          (member) => avatarByUser.get(member.user_id) ?? "🙂",
        ),
        memberArrived: visibleMembers.map(member => arrivedKeys.has(`${session.destination_id}:${member.user_id}`)),
        language: "zh",
      };

      return await sendLiveActivityApns(cfg, jwt, session.push_token, {
        event,
        // Preserve snapshot ordering; old cloud positions cannot outrank native GPS.
        timestamp,
        contentState,
      });
    };
  });
}

async function sendMeetWarningLiveActivityStarts(
  payload: PushPayload,
  scopeMembers: MembershipRow[],
  allowedAlertUsers: string[],
  meetTimeMs: number,
): Promise<{ report: DeliveryReport; startRows: DeviceLiveActivityTokenRow[] }> {
  const scopeUserIds = scopeMembers.map((member) => member.user_id);
  const [tokenResponse, handleResponse, groupResponse, profilesResponse] = await Promise.all([
    supabase
      .from("device_live_activity_tokens")
      .select("user_id, device_id, push_to_start_token, accent_hex")
      .eq("live_activities_enabled", true)
      .not("push_to_start_token", "is", null)
      .in("user_id", allowedAlertUsers),
    supabase
      .from("live_activity_sessions")
      .select("user_id")
      .eq("group_id", payload.group_id)
      .gt("expires_at", new Date().toISOString())
      .not("push_token", "is", null),
    supabase.from("groups").select("name").eq("id", payload.group_id).maybeSingle(),
    scopeUserIds.length > 0
      ? supabase.from("profiles").select("id, avatar, avatar_color").in("id", scopeUserIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (tokenResponse.error) throw tokenResponse.error;
  if (handleResponse.error) throw handleResponse.error;
  if (groupResponse.error) throw groupResponse.error;
  if (profilesResponse.error) throw profilesResponse.error;

  const usersWithHandle = new Set(
    ((handleResponse.data ?? []) as { user_id: string }[]).map((row) => row.user_id),
  );
  const startCandidates = ((tokenResponse.data ?? []) as DeviceLiveActivityTokenRow[])
    .filter((row) => !usersWithHandle.has(row.user_id));
  if (startCandidates.length === 0) {
    return { report: emptyReport(), startRows: [] };
  }

  const startRows = await filterCurrentMemberRows(payload.group_id, startCandidates);
  if (startRows.length === 0) {
    return { report: emptyReport(), startRows: [] };
  }

  const timestamp = Math.floor(Date.now() / 1000);
  const groupName = (groupResponse.data?.name as string | undefined) ?? "Hithera";
  const gatheringTitle = payload.title?.trim() || "集合點";
  const avatarByUser = new Map(
    (profilesResponse.data ?? []).map((row) => [row.id as string, (row.avatar as string | null) ?? "🙂"]),
  );
  const colorByUser = new Map(
    (profilesResponse.data ?? []).map((row) => [row.id as string, (row.avatar_color as string | null) ?? ""]),
  );
  const memberEmojis = scopeMembers.map((member) => avatarByUser.get(member.user_id) ?? "🙂");
  const memberColors = scopeMembers.map((member) => colorByUser.get(member.user_id) ?? "");
  const memberArrived = scopeMembers.map(() => false);

  const report = await deliverProvider("apns", startRows, async () => {
    const cfg = readApnsConfig();
    const jwt = await providerToken(cfg);
    return (row) =>
      sendLiveActivityStartApns(cfg, jwt, row.push_to_start_token, {
        timestamp,
        attributesType: "HitherGroupAttributes",
        attributes: { groupName },
        contentState: {
          destinationId: payload.destination_id,
          status: "meet_countdown",
          phase: "meetCountdown",
          gatheringTitle,
          meetTimeMs,
          progress: 0,
          distanceMeters: 0,
          gatheredCount: 0,
          memberCount: scopeMembers.length,
          accentHex: row.accent_hex ?? "#4C6FFF",
          memberEmojis,
          memberColors,
          memberArrived,
        },
      });
  });

  return { report, startRows };
}

function clampProgress(value: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}
