/**
 * DestinationService — itinerary CRUD (add, delete, reorder, meet-time).
 */
import { supabase } from '../supabase';
import { demoAddDestination, demoAddDestinationsBatch, demoDeleteDestination, demoMakeDestinationRegular, demoReorderDestinations, demoUpdateDestinationEmoji, isDemoGroup } from '../demo';
import type { Coordinates, Destination } from '../../types';
import {
  validateDestinationColor,
  validateDestinationEmoji,
} from '../../utils/destinationEmojiColor';
import { orThrow } from './_helpers';
import { KmlImportError, type NormalizedImportItem } from '../../utils/kmlBatch';
import { postponedMeetAt } from '../../utils/departureFlow';

type CoreSyncAdapters = typeof import('../../state/coreDataSync');

/** Lazy seam keeps legacy service imports usable in web/test environments that
 * do not load the native SQLite/React Native surface until a local snapshot is
 * actually available. Production iOS resolves this module normally. */
function loadCoreSyncAdapters(): CoreSyncAdapters | null {
  try {
    return require('../../state/coreDataSync') as CoreSyncAdapters;
  } catch {
    return null;
  }
}

async function writeDurableCore<T>(
  core: CoreSyncAdapters,
  groupId: string,
  write: () => Promise<T>,
): Promise<T> {
  const snapshot = await core.ensureCoreSnapshot(groupId);
  if (!snapshot) {
    throw Object.assign(new Error('core_snapshot_missing'), { code: 'core_snapshot_missing' });
  }
  return write();
}

export interface ItineraryRow {
  id: string;
  title: string;
  position: number;
  day: number | null;
  address: string | null;
  latitude: number;
  longitude: number;
  meet_at?: string | null;
  meet_red_minutes?: number | null;
  subgroup_id?: string | null;
  closed_at?: string | null;
  closed_by_session_id?: string | null;
  emoji?: string | null;
  marker_color?: string | null;
  kind?: string | null;
  stay_anchor?: boolean | null;
  provider_place_id?: string | null;
}

export function mapDestination(row: ItineraryRow): Destination {
  const kind = row.kind === 'accommodation' ? 'accommodation' : 'stop';
  return {
    id: row.id,
    title: row.title,
    order: row.position,
    day: row.day,
    address: row.address ?? undefined,
    coordinates: {
      latitude: row.latitude ?? 0,
      longitude: row.longitude ?? 0,
    },
    meetAt: row.meet_at ?? undefined,
    meetRedMinutes:
      typeof row.meet_red_minutes === 'number' ? row.meet_red_minutes : undefined,
    subgroupId: row.subgroup_id ?? undefined,
    closedAt: row.closed_at ?? undefined,
    closedBySessionId: row.closed_by_session_id ?? undefined,
    emoji: row.emoji ?? null,
    markerColor: row.marker_color ?? null,
    kind,
    stayAnchor: kind === 'accommodation' ? Boolean(row.stay_anchor) : false,
    providerPlaceId: row.provider_place_id ?? undefined,
  };
}

export async function addDestination(
  groupId: string,
  input: {
    title: string;
    address?: string;
    coordinates: Coordinates;
    day?: number | null;
    /** Default stop; use accommodation for quick-add stay cards. */
    kind?: 'stop' | 'accommodation';
    /** Stable provider identity; never inferred from coordinates. */
    providerPlaceId?: string;
    placement?: 'firstStop';
  },
  subgroupId?: string,
): Promise<string | undefined> {
  if (isDemoGroup(groupId)) {
    return demoAddDestination({ ...input, subgroupId, kind: input.kind });
  }
  const targetDay = input.kind === 'accommodation' ? Math.max(1, input.day ?? 1) : input.day ?? null;
  const kind = input.kind === 'accommodation' ? 'accommodation' : 'stop';
  // Quick-add mid cards are never stay anchors; auto-add RPC sets anchors.
  const stayAnchor = false;
  const core = loadCoreSyncAdapters();
  if (core) {
    const durable = await writeDurableCore(core, groupId, () => core.enqueueDestinationAdd({
      groupId,
      title: input.title,
      address: input.address,
      latitude: input.coordinates.latitude,
      longitude: input.coordinates.longitude,
      day: targetDay,
      subgroupId,
      kind,
      stayAnchor,
      providerPlaceId: input.providerPlaceId,
      ...(input.placement ? { placement: input.placement } : {}),
    }));
    return durable.destinationId;
  }
  // Quick-add accommodation inserts before an occupied locked tail so the new
  // card is mid (draggable), not an immediate locked last boundary.
  // Shift later rows high→low so positions never collide mid-update.
  // Server-side lock + shift + insert (shared with import_itinerary_batch / reorder).
  // RPC returns the new row uuid (used by route-editor draft flush).
  const { data, error } = await supabase.rpc(input.placement === 'firstStop' ? 'quick_add_itinerary_item' : 'add_itinerary_item', {
    p_group_id: groupId,
    p_subgroup_id: subgroupId ?? null,
    p_title: input.title,
    p_address: input.address ?? null,
    p_latitude: input.coordinates.latitude,
    p_longitude: input.coordinates.longitude,
    p_day: targetDay,
    p_kind: kind,
    p_stay_anchor: stayAnchor,
  });
  if (error) {
    // Free Plan itinerary cap (5 points) — server trigger is authoritative.
    if (
      (error as { code?: string }).code === 'P0004'
      || /itinerary_point_limit/i.test(error.message)
    ) {
      const err = new Error('itinerary_point_limit') as Error & { code?: string };
      err.code = 'itinerary_point_limit';
      throw err;
    }
    orThrow(error);
  }
  return typeof data === 'string' ? data : undefined;
}


/**
 * Atomic multi-stop insert for KML import. One RPC round-trip: positions are
 * computed server-side and either all rows land or none do. Does not call
 * UI-facing addDestination in a loop.
 */
export async function addDestinationsBatch(
  groupId: string,
  items: NormalizedImportItem[],
  options?: { day?: number | null; subgroupId?: string },
): Promise<void> {
  if (!items.length) return;
  const targetDay = null;
  const subgroupId = options?.subgroupId;

  if (isDemoGroup(groupId)) {
    demoAddDestinationsBatch(
      items.map((item) => ({
        title: item.title,
        address: item.address,
        coordinates: { latitude: item.latitude, longitude: item.longitude },
        day: targetDay,
        subgroupId,
      })),
    );
    return;
  }

  const payload = items.map((item) => ({
    title: item.title,
    latitude: item.latitude,
    longitude: item.longitude,
    address: item.address ?? null,
  }));

  const { error } = await supabase.rpc('import_itinerary_batch', {
    p_group_id: groupId,
    p_subgroup_id: subgroupId ?? null,
    p_day: targetDay,
    p_items: payload,
  });

  if (!error) return;

  const code = (error as { code?: string }).code;
  const message = error.message ?? '';
  if (code === '42501' || /leader membership|authentication required|permission/i.test(message)) {
    throw new KmlImportError('permission', code ?? 'permission', message);
  }
  if (code === 'P0004' || /itinerary_point_limit/i.test(message)) {
    const err = new KmlImportError('persistence', 'itinerary_point_limit', message) as KmlImportError & {
      code?: string;
    };
    // Preserve code so kmlImportErrorI18nKey maps to kml.errPointLimit.
    err.code = 'P0004';
    throw err;
  }
  if (code === '22023' || /invalid import/i.test(message)) {
    throw new KmlImportError('validation', code ?? 'invalid_batch', message);
  }
  throw new KmlImportError('persistence', code ?? 'persistence', message);
}

/** Remaining account-wide free KML imports. The server owns the counter. */
export async function getKmlImportQuota(): Promise<number> {
  const { data, error } = await supabase.rpc('get_kml_import_quota');
  orThrow(error);
  return typeof data === 'number' && Number.isFinite(data) ? Math.max(0, data) : 0;
}

export async function deleteDestination(
  groupId: string,
  destinationId: string,
  sessionId?: string | null,
): Promise<void> {
  if (isDemoGroup(groupId)) {
    demoDeleteDestination(destinationId);
    return;
  }
  const core = loadCoreSyncAdapters();
  if (core) {
    await writeDurableCore(core, groupId, () =>
      core.enqueueDestinationDelete({ groupId, destinationId, sessionId }));
    return;
  }
  // RPC cancels any active navigation_session for this stop, then deletes.
  // FK is ON DELETE SET NULL so historical sessions no longer block delete.
  const { error } = await supabase.rpc('delete_destination', {
    p_group_id: groupId,
    p_destination_id: destinationId,
  });
  orThrow(error);
}

/**
 * Leader marks a gathering stop complete for the whole team:
 * cancel nav, set closed_at, notify non-arrived members.
 */
export async function completeGatheringStop(
  groupId: string,
  destinationId: string,
  navigationSessionId?: string | null,
): Promise<void> {
  if (isDemoGroup(groupId)) {
    return;
  }
  const core = loadCoreSyncAdapters();
  if (core) {
    await writeDurableCore(core, groupId, () =>
      core.enqueueDestinationComplete({ groupId, destinationId, sessionId: navigationSessionId ?? null }));
    return;
  }
  const { error } = await supabase.rpc('complete_gathering_stop', {
    p_group_id: groupId,
    p_destination_id: destinationId,
  });
  orThrow(error);
}

export async function reorderDestinations(
  groupId: string,
  updates: {
    id: string;
    position: number;
    day: number | null;
    meetAt?: string;
    stayAnchor?: boolean;
  }[],
): Promise<void> {
  if (isDemoGroup(groupId)) {
    demoReorderDestinations(updates);
    return;
  }
  if (!updates.length) return;
  const core = loadCoreSyncAdapters();
  if (core) {
    await writeDurableCore(core, groupId, () =>
      core.enqueueDestinationReorder({ groupId, updates }));
    return;
  }
  // Ordered IDs under groups FOR UPDATE; server recomputes positions from the
  // locked snapshot (client absolute positions are not trusted). Full batch
  // validates or aborts — partial RLS success is rejected.
  const payload = updates.map((up) => {
    const row: {
      id: string;
      position: number;
      day: number | null;
      meet_at?: string | null;
      stay_anchor?: boolean;
    } = {
      id: up.id,
      // Hint only (optimistic UI); server ignores and assigns locked slots.
      position: up.position,
      day: up.day,
    };
    if (up.meetAt !== undefined) row.meet_at = up.meetAt;
    if (up.stayAnchor !== undefined) row.stay_anchor = up.stayAnchor;
    return row;
  });
  const { data, error } = await supabase.rpc('reorder_itinerary_items', {
    p_group_id: groupId,
    p_updates: payload,
  });
  orThrow(error);
  if (typeof data === 'number' && data !== updates.length) {
    const err = new Error(
      `reorder_incomplete: expected ${updates.length} got ${data}`,
    ) as Error & { code?: string };
    err.code = 'reorder_incomplete';
    throw err;
  }
}

export async function makeDestinationRegular(groupId: string, destinationId: string): Promise<void> {
  if (isDemoGroup(groupId)) {
    demoMakeDestinationRegular(destinationId);
    return;
  }
  const core = loadCoreSyncAdapters();
  if (core) {
    await writeDurableCore(core, groupId, () => core.enqueueDestinationEdit({
      groupId, destinationId, patch: { kind: 'stop', stayAnchor: false },
    }));
    return;
  }
  const { error } = await supabase.from('itinerary_items').update({ kind: 'stop', stay_anchor: false })
    .eq('group_id', groupId).eq('id', destinationId).select('id').single();
  orThrow(error);
}

/**
 * Update per-stop emoji + palette color. Null clears to schema null (client fallback).
 * Trust boundary: only validated emoji grapheme + palette hex are written.
 * Flag color UI is day-scoped; callers typically send emoji only.
 */
export async function updateDestinationEmojiColor(
  groupId: string,
  destinationId: string,
  input: { emoji?: string | null; markerColor?: string | null },
): Promise<void> {
  if (isDemoGroup(groupId)) {
    if ('emoji' in input) {
      demoUpdateDestinationEmoji(destinationId, input.emoji ?? null, input.markerColor);
    }
    return;
  }

  const patch: { emoji?: string | null; marker_color?: string | null } = {};
  if ('emoji' in input) {
    if (input.emoji == null || input.emoji === '') {
      patch.emoji = null;
    } else {
      const v = validateDestinationEmoji(input.emoji);
      if (!v.ok) {
        const err = new Error(`invalid_destination_emoji:${v.reason}`) as Error & {
          code?: string;
        };
        err.code = 'invalid_destination_emoji';
        throw err;
      }
      patch.emoji = v.emoji;
    }
  }
  if ('markerColor' in input) {
    if (input.markerColor == null || input.markerColor === '') {
      patch.marker_color = null;
    } else {
      const v = validateDestinationColor(input.markerColor);
      if (!v.ok) {
        const err = new Error('invalid_destination_color') as Error & { code?: string };
        err.code = 'invalid_destination_color';
        throw err;
      }
      patch.marker_color = v.color;
    }
  }
  if (Object.keys(patch).length === 0) return;

  const core = loadCoreSyncAdapters();
  if (core) {
    await writeDurableCore(core, groupId, () => core.enqueueDestinationEdit({
      groupId,
      destinationId,
      patch: {
        ...(patch.emoji === undefined ? {} : { emoji: patch.emoji }),
        ...(patch.marker_color === undefined ? {} : { markerColor: patch.marker_color }),
      },
    }));
    return;
  }

  // .select() so a silent RLS miss (0 rows) surfaces instead of fake success.
  const { data, error } = await supabase
    .from('itinerary_items')
    .update(patch)
    .eq('id', destinationId)
    .eq('group_id', groupId)
    .select('id')
    .maybeSingle();
  orThrow(error);
  if (!data?.id) {
    const err = new Error('destination_emoji_update_empty') as Error & { code?: string };
    err.code = 'destination_emoji_update_empty';
    throw err;
  }
}

/**
 * Set or clear the gathering-point meet clock. When setting, also persists the
 * red-countdown threshold (minutes) so all members share the same warning window
 * and server-side APNs can fire at that boundary.
 */
/**
 * Moves a stop's departure time later, reading the stored time first because
 * this runs from a notification action without the app's itinerary loaded.
 */
export async function postponeDestinationMeetTime(destinationId: string, minutes: number, nowMs = Date.now()): Promise<string | null> {
  const { data, error } = await supabase
    .from('itinerary_items')
    .select('meet_at')
    .eq('id', destinationId)
    .maybeSingle();
  orThrow(error);
  const meetAt = (data as { meet_at: string | null } | null)?.meet_at ?? null;
  if (!meetAt) return null;
  const next = postponedMeetAt(meetAt, nowMs, minutes);
  const { error: updateError } = await supabase
    .from('itinerary_items')
    .update({ meet_at: next })
    .eq('id', destinationId);
  orThrow(updateError);
  return next;
}

export async function setDestinationMeetTime(
  destinationId: string,
  meetAt: string | null,
  meetRedMinutes?: number | null,
  groupId?: string,
): Promise<void> {
  const patch: {
    meet_at: string | null;
    meet_red_minutes?: number;
  } = { meet_at: meetAt };
  if (meetAt != null && typeof meetRedMinutes === 'number') {
    patch.meet_red_minutes = meetRedMinutes;
  }
  const core = loadCoreSyncAdapters();
  if (core && groupId) {
    await writeDurableCore(core, groupId, () => core.enqueueDestinationMeetTime({
      destinationId,
      groupId,
      meetAt,
      meetRedMinutes,
    }));
    return;
  }
  const { error } = await supabase
    .from('itinerary_items')
    .update(patch)
    .eq('id', destinationId);
  orThrow(error);
}
