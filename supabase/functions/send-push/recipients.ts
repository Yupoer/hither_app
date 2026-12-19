import type { PushPayload } from "./messages.ts";

export function navigationScopeMembers<T extends { subgroup_id?: string | null }>(
  members: T[], scopeSubgroupId: string | null,
): T[] {
  return members.filter(member => (member.subgroup_id ?? null) === scopeSubgroupId);
}

/**
 * Silent navigation-control wakes for events another member caused: an arrival or a
 * leader correction changes the scope's arrival counts. The member who caused it
 * already applied it locally.
 */
export function navigationControlRecipientIds<T extends { user_id: string; subgroup_id?: string | null; solo?: boolean }>(
  senderId: string, members: T[], scopeSubgroupId: string | null,
): string[] {
  return navigationScopeMembers(members, scopeSubgroupId)
    .filter(member => !member.solo && member.user_id !== senderId)
    .map(member => member.user_id);
}

export function locationRefreshRecipientIds(
  payload: Pick<PushPayload, "category" | "sender_id" | "recipient_ids"> & Partial<Pick<PushPayload, "group_id">>,
): string[] {
  if (payload.category !== "location_refresh" || !Array.isArray(payload.recipient_ids)) {
    return [];
  }
  return [...new Set(
    payload.recipient_ids.filter((userId) => userId.length > 0 && userId !== payload.sender_id),
  )];
}

export function currentMemberRecipientIds<T extends { user_id: string }>(
  recipientIds: string[],
  members: T[],
): string[] {
  const currentMemberIds = new Set(members.map((member) => member.user_id));
  return [...new Set(recipientIds)].filter((userId) => currentMemberIds.has(userId));
}

export function requestStartRecipientIds<
  T extends { user_id: string; role: string },
>(payload: PushPayload, members: T[]): string[] | null {
  if (
    payload.category !== "follower_requests" ||
    payload.type !== "request_start"
  ) {
    return null;
  }
  return members
    .filter((member) => member.role === "leader")
    .filter((member) => member.user_id !== payload.sender_id)
    .map((member) => member.user_id);
}

/**
 * Leader-only recipient set for arrival / leave-style events.
 * Mirrors client `notificationDeliveryPolicy` leader_only kind.
 */
export function leaderOnlyRecipientIds<
  T extends { user_id: string; role: string; solo?: boolean },
>(
  payload: Pick<PushPayload, "sender_id">,
  members: T[],
  options?: { excludeSolo?: boolean },
): string[] {
  return members
    .filter((member) => member.role === "leader")
    .filter((member) => member.user_id !== payload.sender_id)
    .filter((member) => (options?.excludeSolo ? !member.solo : true))
    .map((member) => member.user_id);
}

/** When non-null, replaces the default alert candidate pipeline. */
export function specialAlertRecipientIds<
  T extends { user_id: string; role: string; solo?: boolean },
>(payload: PushPayload, members: T[]): string[] | null {
  if (payload.category === "member_solo" || payload.category === "member_follow" || payload.category === "member_left") {
    return members.filter(member => member.user_id !== payload.sender_id && !member.solo)
      .map(member => member.user_id);
  }
  if (payload.category === "arrival") {
    return [...new Set([
      ...members.filter((member) => member.user_id === payload.sender_id).map((member) => member.user_id),
      ...leaderOnlyRecipientIds(payload, members, { excludeSolo: true }),
    ])];
  }
  const requestStart = requestStartRecipientIds(payload, members);
  if (requestStart) return requestStart;
  return null;
}
