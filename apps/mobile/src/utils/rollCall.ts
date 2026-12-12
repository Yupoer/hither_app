import type { Coordinates, MemberLocation } from '../types';
import { distanceMeters } from './geo';

/** A fix older than this cannot say where the member is now. */
export const ROLL_CALL_STALE_AFTER_MS = 15 * 60_000;

export type RollCallStatus =
  | { kind: 'arrived'; distanceM: number }
  | { kind: 'away'; distanceM: number }
  | { kind: 'stale'; ageMinutes: number }
  | { kind: 'no_fix' };

export interface RollCallRow {
  userId: string;
  name: string;
  avatar?: string;
  status: RollCallStatus;
}

export interface RollCall {
  /** Members still expected at the origin, the most actionable first. */
  pending: RollCallRow[];
  arrived: RollCallRow[];
  total: number;
}

export type RollCallMember = Pick<MemberLocation, 'userId' | 'name' | 'avatar' | 'solo' | 'coordinates'
  | 'capturedAt' | 'uploadedAt' | 'lastUpdated'>;

function fixTimeMs(member: RollCallMember): number | null {
  const raw = member.capturedAt ?? member.uploadedAt ?? member.lastUpdated;
  const parsed = raw ? Date.parse(raw) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

function statusOf(member: RollCallMember, origin: Coordinates, nowMs: number, radiusM: number): RollCallStatus {
  const at = fixTimeMs(member);
  if (!member.coordinates || at == null) return { kind: 'no_fix' };
  const ageMs = nowMs - at;
  if (ageMs > ROLL_CALL_STALE_AFTER_MS) return { kind: 'stale', ageMinutes: Math.floor(ageMs / 60_000) };
  const distanceM = Math.round(distanceMeters(origin, member.coordinates));
  return distanceM <= radiusM ? { kind: 'arrived', distanceM } : { kind: 'away', distanceM };
}

const PENDING_RANK: Record<Exclude<RollCallStatus['kind'], 'arrived'>, number> = { away: 0, stale: 1, no_fix: 2 };

function pendingOrder(a: RollCallRow, b: RollCallRow): number {
  if (a.status.kind === 'arrived' || b.status.kind === 'arrived') return 0;
  const rank = PENDING_RANK[a.status.kind] - PENDING_RANK[b.status.kind];
  if (rank !== 0) return rank;
  if (a.status.kind === 'away' && b.status.kind === 'away') return a.status.distanceM - b.status.distanceM;
  return a.name.localeCompare(b.name);
}

/** Who is at the gathering origin, who is on the way, and whose position is unknown. */
export function buildRollCall(
  members: readonly RollCallMember[],
  origin: Coordinates,
  nowMs: number,
  radiusM: number,
): RollCall {
  const rows = members.filter(member => !member.solo).map(member => ({
    userId: member.userId,
    name: member.name,
    avatar: member.avatar,
    status: statusOf(member, origin, nowMs, radiusM),
  }));
  return {
    pending: rows.filter(row => row.status.kind !== 'arrived').sort(pendingOrder),
    arrived: rows.filter(row => row.status.kind === 'arrived'),
    total: rows.length,
  };
}
