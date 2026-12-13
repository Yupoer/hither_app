import type { D6RouteRow } from '../d6Itinerary';

export type D6Point = { x: number; y: number };
export type D6DragBounds = D6Point & { width: number; height: number };
/** `slot` is the source row's index among the other rows once it lands. */
export type D6DragTarget = { kind: 'day'; day: number }
  | { kind: 'row'; id: string; edge: 'above' | 'below'; slot: number };
/** Where the dragged row would land, used to open a gap among the other rows while it moves. */
export type D6ReorderPlan = { sourceIndex: number; slot: number; height: number };
export type D6DragGeometry = {
  root: D6DragBounds;
  source: D6DragBounds;
  overlay: D6Point;
  strip: D6DragBounds;
  days: { day: number; bounds: D6DragBounds }[];
  rows: { id: string; bounds: D6DragBounds }[];
};
export type D6DragSession = D6DragGeometry & { row: D6RouteRow; offset: D6Point };
export type D6DragPresentation = {
  token: number;
  sourceId: string;
  geometry: D6DragGeometry;
  offset: D6Point;
};

function contains(bounds: D6DragBounds, point: D6Point) {
  'worklet';
  return point.x >= bounds.x && point.x <= bounds.x + bounds.width
    && point.y >= bounds.y && point.y <= bounds.y + bounds.height;
}

/** `offset` is where the finger holds the dragged row, relative to the row's top-left corner. */
export function d6DragTarget(geometry: D6DragGeometry, point: D6Point, offset: D6Point): D6DragTarget | null {
  'worklet';
  if (!contains(geometry.root, point)) return null;
  if (contains(geometry.strip, point)) {
    const day = geometry.days.find(entry => contains(entry.bounds, point));
    return day ? { kind: 'day', day: day.day } : null;
  }
  if (point.x < geometry.root.x || point.x > geometry.root.x + geometry.root.width) return null;
  const first = geometry.rows[0];
  const last = geometry.rows.at(-1);
  const listTop = Math.min(first?.bounds.y ?? Infinity, geometry.source.y);
  const listBottom = Math.max(last ? last.bounds.y + last.bounds.height : -Infinity, geometry.source.y + geometry.source.height);
  if (!first || !last || point.y < Math.max(listTop - 16, geometry.strip.y + geometry.strip.height)
    || point.y > Math.min(listBottom + 48, geometry.root.y + geometry.root.height)) return null;
  // Rows are compared as if the source were lifted out, so the slot follows the dragged row's center.
  const center = point.y - offset.y + geometry.source.height / 2;
  let slot = 0;
  for (const entry of geometry.rows) {
    const top = entry.bounds.y > geometry.source.y ? entry.bounds.y - geometry.source.height : entry.bounds.y;
    if (center > top + entry.bounds.height / 2) slot += 1;
  }
  return slot < geometry.rows.length
    ? { kind: 'row', id: geometry.rows[slot].id, edge: 'above', slot }
    : { kind: 'row', id: last.id, edge: 'below', slot };
}

/** Slots a row at `index` moves by: others make room for the source, and the landed source sits at its slot. */
export function d6ReorderShift(index: number, plan: D6ReorderPlan) {
  'worklet';
  const { sourceIndex, slot } = plan;
  if (index === sourceIndex) return slot - sourceIndex;
  const position = index < sourceIndex ? index : index - 1;
  return (position < slot ? position : position + 1) - index;
}

export function d6DropDestination(session: D6DragSession | null, point: D6Point | undefined,
  currentIds: readonly string[]): D6DragTarget | null {
  if (!session || !point || !currentIds.includes(session.row.id)) return null;
  const target = d6DragTarget(session, point, session.offset);
  if (target?.kind === 'row' && !currentIds.includes(target.id)) return null;
  return target;
}
