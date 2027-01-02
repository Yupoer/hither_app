import type { Destination, GroupState } from '../types';
import {
  parseCoreOperationProjectionIntent,
  type CoreOperation,
} from '../types/coreData';
import { insertFirstStop } from '../utils/firstStopInsertion';

/** Project unacknowledged local itinerary intent onto a UI GroupState. */
export function projectOperationDestinations(
  currentDestinations: Destination[],
  operations: CoreOperation[],
): Destination[] {
  let destinations = [...currentDestinations];
  const open = operations
    .filter((operation) => operation.status === 'pending' || operation.status === 'failed' || operation.status === 'inflight')
    .sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0) || a.createdAt - b.createdAt);
  for (const operation of open) {
    const intent = parseCoreOperationProjectionIntent(operation);
    if (!intent) continue;
    switch (intent.operationType) {
      case 'add_destination': {
        if (!destinations.some((destination) => destination.id === intent.destinationId)) {
          const destination: Destination = {
            id: intent.destinationId,
            title: intent.title,
            order: destinations.length,
            day: intent.day,
            address: intent.address,
            coordinates: {
              latitude: intent.latitude,
              longitude: intent.longitude,
            },
            subgroupId: intent.subgroupId,
            kind: intent.kind,
            stayAnchor: intent.stayAnchor,
            providerPlaceId: intent.providerPlaceId,
            ...(intent.hasEmoji ? { emoji: intent.emoji } : {}),
            ...(intent.hasMarkerColor ? { markerColor: intent.markerColor } : {}),
          };
          destinations = intent.placement === 'firstStop'
            ? insertFirstStop(destinations, destination)
            : [...destinations, destination];
        }
        break;
      }
      case 'delete_destination':
        destinations = destinations.filter((destination) => destination.id !== intent.destinationId);
        break;
      case 'edit_destination': {
        const { patch } = intent;
        destinations = destinations.map((destination) => {
          if (destination.id !== intent.destinationId) return destination;
          const next = { ...destination };
          if (patch.title !== undefined) next.title = patch.title;
          if (patch.hasAddress) next.address = patch.address;
          if (patch.hasDay) next.day = patch.day;
          if (patch.hasSubgroupId) next.subgroupId = patch.subgroupId;
          if (patch.kind) next.kind = patch.kind;
          if (patch.hasStayAnchor) next.stayAnchor = patch.stayAnchor;
          if (patch.hasProviderPlaceId) next.providerPlaceId = patch.providerPlaceId;
          if (patch.hasEmoji) next.emoji = patch.emoji;
          if (patch.hasMarkerColor) next.markerColor = patch.markerColor;
          if (patch.hasMeetAt) next.meetAt = patch.meetAt;
          if (patch.hasMeetRedMinutes) next.meetRedMinutes = patch.meetRedMinutes;
          if (patch.hasLatitude) {
            next.coordinates = { ...next.coordinates, latitude: patch.latitude };
          }
          if (patch.hasLongitude) {
            next.coordinates = { ...next.coordinates, longitude: patch.longitude };
          }
          return next;
        });
        break;
      }
      case 'complete_destination':
        destinations = destinations.map((destination) =>
          destination.id === intent.destinationId
            ? { ...destination, closedAt: new Date(intent.createdAt).toISOString() }
            : destination,
        );
        break;
      case 'set_destination_meet_time':
        destinations = destinations.map((destination) =>
          destination.id === intent.destinationId
            ? {
                ...destination,
                ...(intent.hasMeetAt ? { meetAt: intent.meetAt } : {}),
                ...(intent.hasMeetRedMinutes ? { meetRedMinutes: intent.meetRedMinutes } : {}),
              }
            : destination,
        );
        break;
      case 'reorder_destinations': {
        const updates = new Map(intent.updates.map((update) => [update.id, update]));
        destinations = destinations
          .map((destination) => {
            const update = updates.get(destination.id);
            if (!update) return destination;
            return {
              ...destination,
              order: update.position ?? destination.order,
              ...(update.hasDay ? { day: update.day } : {}),
              ...(update.hasMeetAt ? { meetAt: update.meetAt } : {}),
              ...(update.hasStayAnchor ? { stayAnchor: update.stayAnchor } : {}),
            };
          })
          .sort((a, b) => a.order - b.order);
        break;
      }
      default:
        break;
    }
  }
  return destinations;
}

/** Reapply pending trip/stay edits after authoritative refresh or receipt. */
export function projectOperationGroupState(
  state: GroupState,
  operations: CoreOperation[],
  protectedDestinationIds: readonly (string | null | undefined)[] = [],
): GroupState {
  let group = { ...state.group };
  let members = [...(state.members ?? [])];
  let dailyAccommodations = [...(state.dailyAccommodations ?? [])];
  let destinations = [...state.destinations];
  const open = operations.filter(op => ['pending', 'failed', 'inflight'].includes(op.status));
  const applied = new Set(state.projectedDestinationOperationIds ?? []);
  for (const operation of open
    .sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0) || a.createdAt - b.createdAt)) {
    const destinationsApplied = applied.has(operation.id);
    if (!destinationsApplied) destinations = projectOperationDestinations(destinations, [operation]);
    const intent = parseCoreOperationProjectionIntent(operation);
    if (!intent) continue;
    switch (intent.operationType) {
      case 'set_solo':
        members = members.map(member =>
          member.userId === intent.actorId && member.userId === intent.userId
            ? { ...member, solo: intent.solo }
            : member,
        );
        break;
      case 'set_trip_details':
        group = { ...group, tripDays: intent.tripDays, departureDate: intent.departureDate };
        break;
      case 'set_daily_accommodation': {
        const previous = dailyAccommodations.find(daily => daily.stayDate === intent.stayDate);
        dailyAccommodations = dailyAccommodations.filter(daily => daily.stayDate !== intent.stayDate);
        const nextStay = intent.daily;
        if (previous && !destinationsApplied) {
          const day = intent.day !== undefined
            ? intent.day
            : group.departureDate
              ? Math.round((Date.parse(intent.stayDate) - Date.parse(group.departureDate.slice(0, 10))) / 86_400_000) + 1
              : 1;
          destinations = destinations.map(destination =>
            !destination.closedAt && !destination.subgroupId
              && destination.id !== group.activeDestinationId
              && !protectedDestinationIds.includes(destination.id)
              && destination.kind === 'accommodation' && destination.day === day
              && destination.title === previous.title
              && Math.abs(destination.coordinates.latitude - previous.coordinates.latitude) < 0.000001
              && Math.abs(destination.coordinates.longitude - previous.coordinates.longitude) < 0.000001
              ? {
                  ...destination,
                  title: nextStay.title,
                  address: nextStay.address,
                  coordinates: nextStay.coordinates,
                  providerPlaceId: undefined,
                  stayAnchor: false,
                }
              : destination,
          );
        }
        dailyAccommodations.push(nextStay);
        group = { ...group, accommodationAutoAdd: false };
        if (!destinationsApplied && previous) {
          destinations = destinations.map(destination =>
            !destination.subgroupId && destination.kind === 'accommodation'
              && (destination.day ?? 1) === (intent.day ?? 1)
              ? { ...destination, stayAnchor: false }
              : destination,
          );
        }
        break;
      }
      case 'clear_daily_accommodation': {
        dailyAccommodations = dailyAccommodations.filter(daily => daily.stayDate !== intent.stayDate);
        if (!destinationsApplied) {
          destinations = destinations.map(destination =>
            !destination.subgroupId && destination.kind === 'accommodation'
              && (destination.day ?? 1) === (intent.day ?? 1)
              ? { ...destination, stayAnchor: false }
              : destination,
          );
        }
        break;
      }
      default:
        break;
    }
  }
  return {
    ...state,
    group,
    members,
    destinations,
    projectedDestinationOperationIds: open.map(op => op.id),
    dailyAccommodations: dailyAccommodations.sort((a, b) => a.stayDate.localeCompare(b.stayDate)),
  };
}
