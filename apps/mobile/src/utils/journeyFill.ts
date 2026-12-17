export const JOURNEY_FILL_MAX_FPS = 30;
export const JOURNEY_FILL_RISE_MS = 760;
/** Exact 1:1 opacity tiers ported from the original gathering card particle effect. */
export const JOURNEY_FILL_SHADES = [0.13, 0.25, 0.38, 0.52, 0.67] as const;

const BIRTH_INTERVAL_MS = 230;
const MIN_LIFETIME_MS = 2750;
const MAX_LIFETIME_MS = 4100;
const MIN_EDGE_PX = 10;
const EDGE_FADE_PX = 14;

/** Calm, low-frequency double-wave meniscus (less than one full cycle across pill height). */
const WAVE_AMPLITUDE_PX = 2.6;
const FRONT_WAVE_PERIOD_MS = 2800;
const BACK_WAVE_PERIOD_MS = 3600;
const BACK_WAVE_PHASE_RAD = 2.1;
const BACK_WAVE_LEAD_PX = 1.6;
const WAVE_CYCLES_ACROSS_HEIGHT = 1.15;
const WAVE_SEGMENTS = 24;
const FLOW_DECAY_MS = 850;
const FLOW_MAX = 1;

export interface JourneyBubble {
  x: number;
  y: number;
  radius: number;
  shade: number;
}

/**
 * 1:1 port of the original gathering card sparkling particle effect, drifting
 * left-to-right across `span` (default `edge`) and fading cleanly before the
 * liquid wave front at `edge` px.
 */
export function journeyBubblesAt(
  time: number,
  edge: number,
  height: number,
  span = edge,
): JourneyBubble[] {
  'worklet';
  if (time < 0 || edge <= MIN_EDGE_PX || span <= 0 || height < 8) return [];
  const bubbles: JourneyBubble[] = [];
  const first = Math.max(0, Math.ceil((time - MAX_LIFETIME_MS) / BIRTH_INTERVAL_MS));
  const last = Math.floor(time / BIRTH_INTERVAL_MS);
  for (let index = first; index <= last; index++) {
    let seed = Math.imul(index + 1, 747796405) >>> 0;
    seed = Math.imul(seed ^ (seed >>> 16), 2246822507) >>> 0;
    seed = (seed ^ (seed >>> 13)) >>> 0;
    const lane = (seed & 255) / 255;
    const variation = ((seed >>> 8) & 255) / 255;
    const lifetime = MIN_LIFETIME_MS + variation * (MAX_LIFETIME_MS - MIN_LIFETIME_MS);
    const age = time - index * BIRTH_INTERVAL_MS;
    if (age < 0 || age >= lifetime) continue;
    const progress = age / lifetime;
    const radius = 0.7 + ((seed >>> 16) & 255) / 255 * 1.35;
    const x = -radius + (span + 2 * radius) * progress;
    if (x + radius >= edge) continue;
    const edgeFade = Math.min(1, (edge - x - radius) / EDGE_FADE_PX);
    const show = Math.min(1, age / 250, (lifetime - age) / 450, edgeFade);
    if (show <= 0) continue;
    const shimmer = 0.75 + 0.25 * Math.cos(age / 230 + variation * 8);
    const shade = Math.min(
      JOURNEY_FILL_SHADES.length - 1,
      Math.round(show * shimmer * (JOURNEY_FILL_SHADES.length - 1)),
    );
    const inset = radius * 1.65;
    const y = inset + (height - 2 * inset) * lane + Math.sin(age / 450 + variation * 5) * 1.5;
    bubbles.push({ x, y: Math.max(inset, Math.min(height - inset, y)), radius, shade });
  }
  return bubbles;
}

/**
 * Tracks gentle left-to-right inflow momentum when progress increases, then
 * relaxes smoothly back to calm liquid motion once the level settles.
 */
export function nextLiquidSurge(current: number, deltaFill: number, dtMs: number): number {
  'worklet';
  const decayed = current * Math.exp(-Math.max(0, dtMs) / FLOW_DECAY_MS);
  const inflow = deltaFill > 0.0002 ? Math.min(0.85, deltaFill * 20) : 0;
  const next = Math.min(FLOW_MAX, decayed + inflow);
  return next < 0.004 ? 0 : next;
}

/**
 * Horizontal position of the smooth liquid meniscus at row `y` for the front
 * (`layer = 0`) or translucent back (`layer = 1`) wave. Uses a single gentle
 * low-frequency sine plus a smooth parabolic inflow bow so crests stay rounded
 * and never turn spiky.
 */
export function liquidFrontX(
  y: number,
  time: number,
  edge: number,
  width: number,
  height: number,
  surge = 0,
  layer: 0 | 1 = 0,
): number {
  'worklet';
  const room = Math.min(1, edge / 26, (width - edge) / 26);
  if (room <= 0 || height <= 0) return edge;
  const flow = Math.max(0, Math.min(FLOW_MAX, surge));
  const period = layer === 0 ? FRONT_WAVE_PERIOD_MS : BACK_WAVE_PERIOD_MS;
  const phaseShift = layer === 0 ? 0 : BACK_WAVE_PHASE_RAD;
  const phase = (time / period) * Math.PI * 2 + phaseShift;
  const normalizedY = y / height;
  const along = normalizedY * Math.PI * WAVE_CYCLES_ACROSS_HEIGHT;
  const amp = WAVE_AMPLITUDE_PX * (layer === 0 ? 1 : 0.85) * (1 + flow * 0.75);
  const wave = Math.sin(along - phase) * amp;
  // Gentle laminar pipe inflow bow: center leads slightly right while water pours in from the left.
  const inflowBow = flow * (layer === 0 ? 2.4 : 1.6) * Math.sin(normalizedY * Math.PI);
  const lead = layer === 0 ? 0 : BACK_WAVE_LEAD_PX;
  return edge + (wave + inflowBow + lead) * room;
}

/** Outline of one filled liquid wave layer, from top-left around the smooth wavy front. */
export function liquidFillOutline(
  time: number,
  fill: number,
  width: number,
  height: number,
  surge = 0,
  layer: 0 | 1 = 0,
): number[] {
  'worklet';
  const edge = Math.max(0, Math.min(1, fill)) * width;
  const points = [0, 0];
  for (let step = 0; step <= WAVE_SEGMENTS; step++) {
    const y = (height * step) / WAVE_SEGMENTS;
    points.push(Math.max(0, Math.min(width, liquidFrontX(y, time, edge, width, height, surge, layer))), y);
  }
  points.push(0, height);
  return points;
}

export interface LiquidPathTarget {
  rewind(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  close(): void;
}

export interface JourneyBubbleCanvas<TPaint> {
  drawCircle(cx: number, cy: number, radius: number, paint: TPaint): void;
}

/** Zero-allocation worklet writer matching `liquidFillOutline`. */
export function fillLiquidOutlinePath(
  path: LiquidPathTarget,
  time: number,
  fill: number,
  width: number,
  height: number,
  surge = 0,
  layer: 0 | 1 = 0,
): void {
  'worklet';
  const edge = Math.max(0, Math.min(1, fill)) * width;
  path.rewind();
  path.moveTo(0, 0);
  for (let step = 0; step <= WAVE_SEGMENTS; step++) {
    const y = (height * step) / WAVE_SEGMENTS;
    path.lineTo(Math.max(0, Math.min(width, liquidFrontX(y, time, edge, width, height, surge, layer))), y);
  }
  path.lineTo(0, height);
  path.close();
}

/** Zero-allocation worklet drawer matching `journeyBubblesAt`. */
export function drawJourneyBubbles<TPaint>(
  canvas: JourneyBubbleCanvas<TPaint>,
  glowPaints: readonly TPaint[],
  corePaints: readonly TPaint[],
  time: number,
  edge: number,
  height: number,
  span = edge,
): void {
  'worklet';
  if (time < 0 || edge <= MIN_EDGE_PX || span <= 0 || height < 8) return;
  const first = Math.max(0, Math.ceil((time - MAX_LIFETIME_MS) / BIRTH_INTERVAL_MS));
  const last = Math.floor(time / BIRTH_INTERVAL_MS);
  const maxShade = JOURNEY_FILL_SHADES.length - 1;
  for (let index = first; index <= last; index++) {
    let seed = Math.imul(index + 1, 747796405) >>> 0;
    seed = Math.imul(seed ^ (seed >>> 16), 2246822507) >>> 0;
    seed = (seed ^ (seed >>> 13)) >>> 0;
    const lane = (seed & 255) / 255;
    const variation = ((seed >>> 8) & 255) / 255;
    const lifetime = MIN_LIFETIME_MS + variation * (MAX_LIFETIME_MS - MIN_LIFETIME_MS);
    const age = time - index * BIRTH_INTERVAL_MS;
    if (age < 0 || age >= lifetime) continue;
    const progress = age / lifetime;
    const radius = 0.7 + ((seed >>> 16) & 255) / 255 * 1.35;
    const x = -radius + (span + 2 * radius) * progress;
    if (x + radius >= edge) continue;
    const edgeFade = Math.min(1, (edge - x - radius) / EDGE_FADE_PX);
    const show = Math.min(1, age / 250, (lifetime - age) / 450, edgeFade);
    if (show <= 0) continue;
    const shimmer = 0.75 + 0.25 * Math.cos(age / 230 + variation * 8);
    const shade = Math.min(maxShade, Math.round(show * shimmer * maxShade));
    const inset = radius * 1.65;
    const rawY = inset + (height - 2 * inset) * lane + Math.sin(age / 450 + variation * 5) * 1.5;
    const y = Math.max(inset, Math.min(height - inset, rawY));
    canvas.drawCircle(x, y, radius * 1.65, glowPaints[shade]!);
    canvas.drawCircle(x, y, radius, corePaints[shade]!);
  }
}
