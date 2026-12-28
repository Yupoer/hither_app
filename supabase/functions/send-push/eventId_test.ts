/**
 * Exercises production eventIdFromPayload (not a reimplementation).
 * Vectors shared with mobile Jest via eventId.vectors.json.
 */
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { collapseIdFromPayload, eventIdFromPayload, eventIdsFromPayload, mapPushCategoryToEventKey } from "./eventId.ts";

import { buildAlertRequest } from "./apns.ts";
import { buildFcmMessage } from "./fcm.ts";

type Vector = {
  name: string;
  deno: Parameters<typeof eventIdFromPayload>[0];
  expected: string;
  push: { eventId: string; eventIdV2?: string };
};

const vectors: Vector[] = JSON.parse(
  await Deno.readTextFile(new URL("./eventId.vectors.json", import.meta.url)),
);

for (const v of vectors) {
  Deno.test(`eventIdFromPayload: ${v.name}`, () => {
    assertEquals(eventIdFromPayload(v.deno), v.expected);
    assertEquals(eventIdsFromPayload(v.deno), v.push);
  });
}

Deno.test("mapPushCategoryToEventKey arrival → member_arrival", () => {
  assertEquals(mapPushCategoryToEventKey("arrival"), "member_arrival");
  assertEquals(
    mapPushCategoryToEventKey("follower_requests", "request_start"),
    "route_request",
  );
});

Deno.test("APNs and FCM preserve the legacy and lifecycle identities", () => {
  const config = { key: "unused", keyId: "key", teamId: "team", bundleId: "app.hither.mobile", env: "production" as const };
  for (const vector of vectors) {
    const data = eventIdsFromPayload(vector.deno);
    const alert = { title: "Journey", body: "Changed", data };
    const apns = JSON.parse(String(buildAlertRequest(config, "jwt", "token", alert).init.body));
    assertEquals(apns.eventId, vector.push.eventId);
    assertEquals(apns.eventIdV2, vector.push.eventIdV2);
    assertEquals(buildFcmMessage("token", alert).message.data, vector.push);
  }
});

Deno.test("collapseIdFromPayload produces deterministic <= 64-byte ASCII collapse IDs", () => {
  const a = collapseIdFromPayload({
    category: "meet_warning",
    group_id: "g1",
    sender_id: "leader-1",
    destination_id: "123e4567-e89b-12d3-a456-426614174000",
    meet_at: "2026-07-15T10:00:00+00:00",
  });
  const b = collapseIdFromPayload({
    category: "meet_warning",
    group_id: "g1",
    sender_id: "leader-2",
    destination_id: "123e4567-e89b-12d3-a456-426614174000",
    meet_at: "2026-07-15T10:00:00.000Z",
  });
  assertEquals(a, b);
  assertEquals(a.length <= 64, true);
  assertEquals(/^[\x21-\x7e]+$/.test(a), true);

  const longId = collapseIdFromPayload({
    category: "add_gathering",
    group_id: "g".repeat(40),
    sender_id: "s".repeat(40),
    title: "埔頂路集合點".repeat(10),
  });
  assertEquals(longId.length > 0 && longId.length <= 64, true);
  assertEquals(/^[\x21-\x7e]+$/.test(longId), true);
});
