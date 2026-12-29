import type { DailyAccommodation, Destination } from '../../types';
import { dateForTripDay, localDayKey, openDestinationsForReorder } from '../../utils/tripDay';
import type { ReorderUpdate } from './itineraryReorder';

export const D6_DAY_PALETTE = ['#A35FC9', '#2FA394', '#E07A2E', '#3D7FD9', '#D9578F', '#4E9F5A'];

export type D6Day = { number: number; date: Date; color: string };

export function d6TripDays(
  departure: Date,
  count: number,
  dayColors: Readonly<Record<number, string>>,
): D6Day[] {
  const departureDate = localDayKey(departure);
  return Array.from({ length: count }, (_item, index) => {
    const number = index + 1;
    return {
      number,
      date: dateForTripDay(departureDate, number) ?? departure,
      color: dayColors[number] ?? D6_DAY_PALETTE[index % D6_DAY_PALETTE.length],
    };
  });
}

export function d6DayNumber(departure: Date, date: Date): number {
  const a = Date.UTC(departure.getFullYear(), departure.getMonth(), departure.getDate());
  const b = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  return (b - a) / 86_400_000 + 1;
}

export function d6TripRange(first: Date, second: Date): { days: number; departureDate: string } {
  const offset = d6DayNumber(first, second) - 1;
  return {
    days: Math.abs(offset) + 1,
    departureDate: localDayKey(offset >= 0 ? first : second),
  };
}

export type D6RouteRow =
  | { kind: 'destination'; id: string; destination: Destination; isLegacyStay?: boolean }
  | { kind: 'accommodation'; id: string; accommodation: DailyAccommodation; destination?: Destination };

export function d6DayRows(
  destinations: readonly Destination[],
  day: D6Day,
  dailyAccommodations: readonly DailyAccommodation[],
): D6RouteRow[] {
  const open = openDestinationsForReorder(destinations).filter((d) => (d.day ?? 0) === day.number);
  const stay = dailyAccommodations.find((item) => item.stayDate === localDayKey(day.date));
  const source = stay && open.find((destination) => destination.id === stay.sourceDestinationId);
  const rows = open
    .filter((destination) => destination.id !== source?.id)
    .map((destination): D6RouteRow => ({ kind: 'destination', id: destination.id, destination,
      ...(destination.kind === 'accommodation' ? { isLegacyStay: true } : {}),
    }));
  if (stay) rows.push({ kind: 'accommodation', id: stay.id, accommodation: stay, destination: source });
  return rows;
}

export const D6_DAY_STRIP_HEIGHT = 70;
const ROUTE_ROW_HEIGHT = 54;
const ROUTE_FOLD_HEIGHT = 44;
const STAY_SECTION_CHROME = 42;
const ADD_ROW_HEIGHT = 44;
const LIST_BOTTOM_PADDING = 8;

function estimateDayHeight(
  destinations: readonly Destination[],
  target: D6Day,
  dailyAccommodations: readonly DailyAccommodation[],
): number {
  const rows = d6DayRows(destinations, target, dailyAccommodations);
  const stays = rows.filter(row => row.kind === 'accommodation' || row.isLegacyStay).length;
  const completed = destinations.some(item => item.closedAt && item.day === target.number);
  return rows.length * ROUTE_ROW_HEIGHT + (stays > 0 ? STAY_SECTION_CHROME : 0) + (completed ? ROUTE_FOLD_HEIGHT : 0);
}

export function d6TallestDayReserve(
  destinations: readonly Destination[],
  days: readonly D6Day[],
  day: D6Day,
  dailyAccommodations: readonly DailyAccommodation[],
): number {
  const estimate = (target: D6Day) => estimateDayHeight(destinations, target, dailyAccommodations);
  return Math.max(0, ...days.map(estimate)) - estimate(day);
}

export function d6CompactItineraryBodyHeight(
  destinations: readonly Destination[],
  days: readonly D6Day[],
  dailyAccommodations: readonly DailyAccommodation[],
  options?: { selectionMode?: boolean; suggestionsCount?: number },
): number {
  const selectionMode = options?.selectionMode ?? false;
  const suggestionsCount = selectionMode ? 0 : Math.max(0, options?.suggestionsCount ?? 0);
  const hasAnyStops = destinations.some(d => !d.closedAt && d.day != null) || dailyAccommodations.length > 0;
  const tallestDay = days.length > 0
    ? Math.max(0, ...days.map(target => estimateDayHeight(destinations, target, dailyAccommodations)))
    : 0;
  const hasPool = !selectionMode && destinations.some(d => !d.closedAt && d.day == null);
  const showAddRow = !selectionMode && hasAnyStops;
  const listHeight = tallestDay
    + suggestionsCount * ROUTE_ROW_HEIGHT
    + (showAddRow ? ADD_ROW_HEIGHT : 0)
    + (hasPool ? ROUTE_FOLD_HEIGHT : 0);
  return D6_DAY_STRIP_HEIGHT + listHeight + LIST_BOTTOM_PADDING;
}

export function d6Reorder(
  destinations: readonly Destination[],
  action: { ids: readonly string[]; day: number | null; beforeId?: string },
): ReorderUpdate[] {
  const open = openDestinationsForReorder(destinations);
  const moved = open.filter((destination) => action.ids.includes(destination.id));
  const remaining = open.filter((destination) => !action.ids.includes(destination.id));
  const dayNumber = action.day ?? 0;
  const target = remaining.findIndex((destination) => (destination.day ?? 0) === dayNumber
    && destination.id === action.beforeId);
  const afterDay = remaining.findIndex((destination) => (destination.day ?? 0) > dayNumber);
  const at = target >= 0 ? target : afterDay >= 0 ? afterDay : remaining.length;
  remaining.splice(at, 0, ...moved.map((destination) => ({ ...destination, day: action.day })));
  if (open.every((destination, index) => remaining[index]?.id === destination.id
    && remaining[index].day === destination.day)) return [];
  return remaining.map((destination, position) => ({
    id: destination.id,
    position,
    day: destination.day,
    ...(action.ids.includes(destination.id) && destination.stayAnchor ? { stayAnchor: false } : {}),
  }));
}
