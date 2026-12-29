/**
 * Dual-path event identity for APNs/FCM data payloads.
 * Keep lockstep with mobile `buildAlignedNotificationEventId` /
 * `mapPushCategoryToEventKey` (apps/mobile/src/utils/notificationDeliveryPolicy.ts).
 *
 * Vectors: `eventId.vectors.json` — exercised by `eventId_test.ts` (Deno)
 * and mobile `notificationEventIdParity.test.ts` (Jest against mobile impl).
 */

export type EventIdPayload = {
  category: string;
  group_id: string;
  type?: string | null;
  sender_id?: string | null;
  entity_id?: string | null;
  destination_id?: string | null;
  member_id?: string | null;
  request_id?: string | null;
  status?: string | null;
  title?: string | null;
  version?: string | number | null;
  meet_at?: string | null;
};

function normalizeMeetVersion(raw: string | number | null | undefined): string {
  if (raw == null) return "";
  if (typeof raw === "number" && Number.isFinite(raw)) return String(Math.trunc(raw));
  const trimmed = String(raw).trim();
  if (!trimmed) return "";
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? String(parsed) : trimmed;
}

export function mapPushCategoryToEventKey(
  category: string,
  type?: string | null,
): string {
  if (type === "request_start") return "route_request";
  switch (category) {
    case "leader_commands":
    case "follower_requests":
      return "quick_command";
    case "add_gathering":
      return "add_gathering";
    case "journey":
      return "journey";
    case "arrival":
      return "member_arrival";
    case "straggler":
      return "straggler";
    default:
      return category;
  }
}

export function eventIdsFromPayload(payload: EventIdPayload): { eventId: string; eventIdV2?: string } {
  const eventId = eventIdFromPayload(payload);
  if (payload.category === "journey" && payload.version != null) {
    return { eventId: eventIdFromPayload({ ...payload, version: null }), eventIdV2: eventId };
  }
  return { eventId };
}

export function eventIdFromPayload(payload: EventIdPayload): string {
  const event = mapPushCategoryToEventKey(payload.category, payload.type);
  const entity =
    payload.entity_id
    ?? payload.request_id
    ?? payload.destination_id
    ?? payload.member_id
    ?? (payload.type && payload.sender_id
      ? `${payload.type}:${payload.sender_id}`
      : null)
    ?? payload.status
    ?? payload.title
    ?? "";
  const isJourney = event === "journey";
  const isMeetWarning = event === "meet_warning";
  const entityId = isJourney && payload.version == null ? (payload.status ?? entity) : entity;
  const senderId = isJourney || isMeetWarning ? "" : (payload.sender_id ?? "");
  const version = isJourney
    ? payload.version != null ? `${payload.status ?? ""}:${payload.version}` : String(payload.status ?? "")
    : isMeetWarning
    ? normalizeMeetVersion(payload.version ?? payload.meet_at)
    : (payload.version != null ? String(payload.version) : "");
  return [event, payload.group_id, entityId ?? "", senderId, version].join(":");
}

function fnv1a64Hex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5 ^ 0x050c5d1f;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    h1 ^= code & 0xff;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (code >>> 8) ^ (code & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

function compactCollapseId(raw: string): string {
  const safe = raw.replace(/[^A-Za-z0-9:._-]/g, "");
  if (safe === raw && safe.length > 0 && safe.length <= 64) return safe;
  const hash = fnv1a64Hex(raw);
  const prefix = safe.slice(0, 47);
  return prefix.length > 0 ? `${prefix}:${hash}` : hash;
}

export function collapseIdFromPayload(
  payload: EventIdPayload & { meet_at?: string | null },
): string {
  if (payload.category === "meet_warning") {
    const dest = payload.destination_id ?? payload.entity_id ?? payload.group_id;
    const meetKey = normalizeMeetVersion(payload.meet_at ?? payload.version);
    return compactCollapseId(`mw:${dest}:${meetKey}`);
  }
  return compactCollapseId(eventIdFromPayload(payload));
}
