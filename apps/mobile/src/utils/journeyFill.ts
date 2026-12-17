export const JOURNEY_FILL_MAX_FPS = 30;
export const JOURNEY_FILL_RISE_MS = 760;
export const JOURNEY_FILL_SHADES = [0.18, 0.32, 0.46, 0.6, 0.74] as const;

const BUBBLE_BIRTH_MS = 230;
const BUBBLE_SPEED_PX_PER_MS = 0.045;
const BUBBLE_FADE_IN_PX = 10;
const BUBBLE_FADE_OUT_PX = 18;
const WAVE_AMPLITUDE_PX = 5;
const WAVE_PERIOD_MS = 1600;
const WAVE_SEGMENTS = 24;

/** Bounded so a fill that never reaches the end still keeps a fixed bubble budget. */
const MAX_BUBBLE_AGE_MS = 12_000;

export interface JourneyBubble {
  x: number;
  y: number;
  radius: number;
  shade: number;
}

/**
 * Charging bubbles that drift from the left edge towards the liquid front at
 * `edge` px, fading in at the start and dissolving into the wave.
 */
export function journeyBubblesAt(time: number, edge: number, height: number): JourneyBubble[] {
  'worklet';
  if (time < 0 || edge <= BUBBLE_FADE_IN_PX || height < 8) return [];
  const bubbles: JourneyBubble[] = [];
  const lifetime = Math.min(MAX_BUBBLE_AGE_MS, edge / BUBBLE_SPEED_PX_PER_MS);
  const first = Math.max(0, Math.ceil((time - lifetime) / BUBBLE_BIRTH_MS));
  const last = Math.floor(time / BUBBLE_BIRTH_MS);
  for (let index = first; index <= last; index++) {
    let seed = Math.imul(index + 1, 747796405) >>> 0;
    seed = Math.imul(seed ^ (seed >>> 16), 2246822507) >>> 0;
    seed = (seed ^ (seed >>> 13)) >>> 0;
    const lane = (seed & 255) / 255;
    const variation = ((seed >>> 8) & 255) / 255;
    const radius = 1.2 + ((seed >>> 16) & 255) / 255 * 2;
    const age = time - index * BUBBLE_BIRTH_MS;
    const x = age * BUBBLE_SPEED_PX_PER_MS * (0.8 + variation * 0.4) - radius;
    if (x + radius >= edge) continue;
    const show = Math.min(1, (x + radius) / BUBBLE_FADE_IN_PX, (edge - x - radius) / BUBBLE_FADE_OUT_PX);
    if (show <= 0) continue;
    const shimmer = 0.75 + 0.25 * Math.cos(age / 230 + variation * 8);
    const shade = Math.min(JOURNEY_FILL_SHADES.length - 1, Math.round(show * shimmer * (JOURNEY_FILL_SHADES.length - 1)));
    const inset = radius * 1.65;
    const y = inset + (height - 2 * inset) * lane + Math.sin(age / 450 + variation * 5) * 1.5;
    bubbles.push({ x, y: Math.max(inset, Math.min(height - inset, y)), radius, shade });
  }
  return bubbles;
}

/** Horizontal position of the liquid front at row `y`; flat when empty or full. */
export function liquidFrontX(y: number, time: number, edge: number, width: number, height: number): number {
  'worklet';
  const room = Math.min(1, edge / 30, (width - edge) / 30);
  if (room <= 0 || height <= 0) return edge;
  const phase = (time / WAVE_PERIOD_MS) * Math.PI * 2;
  const along = (y / height) * Math.PI * 2;
  return edge + WAVE_AMPLITUDE_PX * room
    * (0.65 * Math.sin(along + phase) + 0.35 * Math.sin(along * 2.1 - phase * 1.7));
}

/** Outline of the filled area as points, from the top-left corner around the wavy front. */
export function liquidFillOutline(time: number, fill: number, width: number, height: number): number[] {
  'worklet';
  const edge = Math.max(0, Math.min(1, fill)) * width;
  const points = [0, 0];
  for (let step = 0; step <= WAVE_SEGMENTS; step++) {
    const y = (height * step) / WAVE_SEGMENTS;
    points.push(Math.max(0, Math.min(width, liquidFrontX(y, time, edge, width, height))), y);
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
): void {
  'worklet';
  const edge = Math.max(0, Math.min(1, fill)) * width;
  path.rewind();
  path.moveTo(0, 0);
  for (let step = 0; step <= WAVE_SEGMENTS; step++) {
    const y = (height * step) / WAVE_SEGMENTS;
    path.lineTo(Math.max(0, Math.min(width, liquidFrontX(y, time, edge, width, height))), y);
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
): void {
  'worklet';
  if (time < 0 || edge <= BUBBLE_FADE_IN_PX || height < 8) return;
  const lifetime = Math.min(MAX_BUBBLE_AGE_MS, edge / BUBBLE_SPEED_PX_PER_MS);
  const first = Math.max(0, Math.ceil((time - lifetime) / BUBBLE_BIRTH_MS));
  const last = Math.floor(time / BUBBLE_BIRTH_MS);
  const maxShade = JOURNEY_FILL_SHADES.length - 1;
  for (let index = first; index <= last; index++) {
    let seed = Math.imul(index + 1, 747796405) >>> 0;
    seed = Math.imul(seed ^ (seed >>> 16), 2246822507) >>> 0;
    seed = (seed ^ (seed >>> 13)) >>> 0;
    const lane = (seed & 255) / 255;
    const variation = ((seed >>> 8) & 255) / 255;
    const radius = 1.2 + ((seed >>> 16) & 255) / 255 * 2;
    const age = time - index * BUBBLE_BIRTH_MS;
    const x = age * BUBBLE_SPEED_PX_PER_MS * (0.8 + variation * 0.4) - radius;
    if (x + radius >= edge) continue;
    const show = Math.min(1, (x + radius) / BUBBLE_FADE_IN_PX, (edge - x - radius) / BUBBLE_FADE_OUT_PX);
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
