import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildAlertRequest } from "./apns.ts";
import { alertActionCategory, buildMessage, prefColumn } from "./messages.ts";

const config = { key: "unused", keyId: "key", teamId: "team", bundleId: "app.hither.mobile", env: "production" as const };
const base = { group_id: "g", sender_id: "leader" };

Deno.test("held departure tells the setter who is missing at the current stop", () => {
  assertEquals(
    buildMessage({ ...base, category: "meet_start_held", title: "淺草寺", origin_title: "上野公園", count: 2 }),
    { title: "還有人沒到「上野公園」", body: "2 人還沒到，尚未自動前往「淺草寺」" },
  );
  assertEquals(prefColumn("meet_start_held"), "journey");
});

Deno.test("meet copy names the field as the departure time toward the stop", () => {
  assertEquals(
    buildMessage({ ...base, category: "meet_warning", title: "淺草寺", minutes: 5 }),
    { title: "集合出發時間快到了", body: "還剩 5 分鐘集合出發，前往「淺草寺」" },
  );
  assertEquals(buildMessage({ ...base, category: "meet_due", title: "淺草寺" }).title, "集合出發時間到了");
  assertEquals(buildMessage({ ...base, category: "meet_time_cleared", title: "淺草寺" }).title, "集合出發時間已清除");
});

Deno.test("running late reaches the leader with its own label", () => {
  assertEquals(
    buildMessage({ ...base, category: "follower_requests", type: "running_late", sender_name: "小羊" }),
    { title: "小羊", body: "我會晚到" },
  );
});

Deno.test("action categories follow the recipient's role", () => {
  assertEquals(alertActionCategory("meet_warning", "leader"), "meet_warning_leader");
  assertEquals(alertActionCategory("meet_warning", "follower"), "meet_warning_member");
  assertEquals(alertActionCategory("meet_warning", undefined), "meet_warning_member");
  assertEquals(alertActionCategory("meet_start_held", "leader"), "meet_start_held_leader");
  assertEquals(alertActionCategory("meet_start_held", "follower"), undefined);
  assertEquals(alertActionCategory("meet_time_set", "leader"), undefined);
});

Deno.test("APNs alert carries the action category and collapse id only when provided", () => {
  const withCategoryReq = buildAlertRequest(config, "jwt", "token", {
    title: "t",
    body: "b",
    category: "meet_warning_leader",
    collapseId: "mw:dest-1:1784109600000",
    data: { category: "meet_warning" },
  });
  const withCategory = JSON.parse(String(withCategoryReq.init.body));
  assertEquals(withCategory.aps.category, "meet_warning_leader");
  assertEquals(withCategory.category, "meet_warning");
  assertEquals(
    (withCategoryReq.init.headers as Record<string, string>)["apns-collapse-id"],
    "mw:dest-1:1784109600000",
  );
  const plainReq = buildAlertRequest(config, "jwt", "token", { title: "t", body: "b" });
  const plain = JSON.parse(String(plainReq.init.body));
  assertEquals("category" in plain.aps, false);
  assertEquals("apns-collapse-id" in (plainReq.init.headers as Record<string, string>), false);
});
