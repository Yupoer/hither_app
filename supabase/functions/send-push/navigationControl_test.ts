import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildBackgroundLocationRefreshRequest } from "./apns.ts";
import { buildMessage, prefColumn } from "./messages.ts";
import { navigationControlRecipientIds } from "./recipients.ts";
Deno.test("navigation control uses a silent background payload and preserves legacy refresh category",()=>{
 const cfg={key:"",keyId:"test",teamId:"test",bundleId:"test.hither",env:"sandbox" as const};
 const navigation=buildBackgroundLocationRefreshRequest(cfg,"test","device",{category:"navigation_session",groupId:"g"});
 assertEquals(JSON.parse(String(navigation.init.body)),{aps:{"content-available":1},category:"navigation_session",groupId:"g"});
 assertEquals(new Headers(navigation.init.headers).get("apns-priority"),"5");
 assertEquals(new Headers(navigation.init.headers).get("apns-push-type"),"background");
 const refresh=buildBackgroundLocationRefreshRequest(cfg,"test","device",{groupId:"g"});
 assertEquals(JSON.parse(String(refresh.init.body)).category,"location_refresh");
});

Deno.test("arrival and correction control wakes reach the event scope except the member who caused it", () => {
  const members = [
    { user_id: "leader", subgroup_id: null, solo: false },
    { user_id: "arriver", subgroup_id: null, solo: false },
    { user_id: "walker", subgroup_id: null, solo: false },
    { user_id: "solo", subgroup_id: null, solo: true },
    { user_id: "scout", subgroup_id: "scouts", solo: false },
  ];
  assertEquals(navigationControlRecipientIds("arriver", members, null), ["leader", "walker"]);
  assertEquals(navigationControlRecipientIds("leader", members, "scouts"), ["scout"]);
});

Deno.test("subgroup invites alert the invitee under the journey preference", () => {
  assertEquals(buildMessage({ category: "subgroup_invite", group_id: "g", sender_id: "a", sender_name: "Amy", title: "Scouts" }),
    { title: "小隊邀請", body: "Amy 邀請你加入 Scouts" });
  assertEquals(prefColumn("subgroup_invite"), "journey");
  assertEquals(prefColumn("arrival_correction"), "journey");
});
