import React from 'react';
const mockMappers = new Set<() => void>();
const mockFrames: any[] = [];
let mockRecordersCreated = 0;
let mockPathsCreated = 0;
let mockPaintsCreated = 0;
jest.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) },
  Platform: { OS: 'ios' },
  StyleSheet: { absoluteFill: {}, create: (value: unknown) => value },
  View: 'View',
}));
jest.mock('@shopify/react-native-skia', () => ({
  Canvas: 'Canvas',
  Picture: 'Picture',
  Skia: {
    Color: (value: string) => value,
    Paint: () => {
      mockPaintsCreated += 1;
      const paint = { antiAlias: false, color: '', alpha: 1,
        setAntiAlias: (aa: boolean) => { paint.antiAlias = aa; },
        setColor: (color: string) => { paint.color = color; },
        setAlphaf: (alpha: number) => { paint.alpha = alpha; },
      };
      return paint;
    },
    Path: {
      Make: () => {
        mockPathsCreated += 1;
        const outline: number[][] = [];
        return {
          outline,
          rewind: () => { outline.length = 0; },
          moveTo: (x: number, y: number) => outline.push([x, y]),
          lineTo: (x: number, y: number) => outline.push([x, y]),
          close: () => undefined,
        };
      },
    },
    PictureRecorder: () => {
      mockRecordersCreated += 1;
      let drawnPaths: { outline: number[][] }[] = [];
      let circles: { x: number; y: number; radius: number; alpha: number }[] = [];
      return {
        beginRecording: () => {
          drawnPaths = [];
          circles = [];
          return {
            drawPath: (path: { outline: number[][] }) => { drawnPaths.push({ outline: path.outline.map(pt => [...pt]) }); },
            drawCircle: (x: number, y: number, radius: number, paint: { alpha: number }) => {
              circles.push({ x, y, radius, alpha: paint.alpha });
            },
          };
        },
        finishRecordingAsPicture: () => ({ paths: drawnPaths, circles }),
      };
    },
  },
}));
jest.mock('react-native-reanimated', () => ({
  makeMutable: (value: unknown) => ({ value }),
  useReducedMotion: () => false,
  withTiming: (value: unknown) => value,
  useSharedValue: (initial: unknown) => {
    const ref = require('react').useRef(null);
    if (!ref.current) ref.current = { value: initial, set(next: unknown) { this.value = next; } };
    return ref.current;
  },
  useAnimatedReaction: (prepare: () => unknown, react: (value: unknown) => void) => {
    const React = require('react');
    const latest = React.useRef(null);
    latest.current = () => react(prepare());
    // eslint-disable-next-line hither/no-react-effects -- Mirror Reanimated's mapper registration for the component lifetime.
    React.useEffect(() => {
      const run = () => latest.current();
      mockMappers.add(run);
      run();
      return () => { mockMappers.delete(run); };
    }, []);
  },
  useFrameCallback: (callback: (frame: { timeSincePreviousFrame: number | null }) => void) => {
    const ref = require('react').useRef(null);
    if (!ref.current) {
      const frame = {
        isActive: false,
        registered: callback,
        callback: (info: { timeSincePreviousFrame: number | null }) => {
          if (frame.isActive) frame.registered(info);
          mockMappers.forEach(run => run());
        },
        setActive: (active: boolean) => { frame.isActive = active; },
      };
      ref.current = frame;
      mockFrames.push(frame);
    }
    ref.current.registered = callback;
    return ref.current;
  },
}));
import JourneyProgressFill from '../components/JourneyProgressFill';
import { journeyBubblesAt, liquidFillOutline, nextLiquidSurge, JOURNEY_FILL_SHADES } from '../utils/journeyFill';
const { act, create } = require('react-test-renderer');
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const WIDTH = 300;
const HEIGHT = 50;
const FILL = { value: 0.6, set(next: number) { this.value = next; } };
let tree: any;

beforeEach(() => {
  mockRecordersCreated = 0;
  mockPathsCreated = 0;
  mockPaintsCreated = 0;
  mockFrames.length = 0;
});
afterEach(async () => {
  await act(async () => { tree?.unmount(); });
  tree = undefined;
});

const element = (props: Record<string, unknown>) =>
  React.createElement(JourneyProgressFill, { fill: FILL as never, color: '#4C6FFF', running: true, ...props });

async function render(props: Record<string, unknown>) {
  await act(async () => { tree = create(element(props)); });
  await act(async () => {
    tree.root.findByProps({ testID: 'journey-progress-fill' }).props.onLayout({ nativeEvent: { layout: { width: WIDTH, height: HEIGHT } } });
  });
}

const currentPicture = () => tree.root.findByType('Picture').props.picture.value;

it('redraws the liquid and bubbles into a single Picture reusing the recorder, path, and paints', async () => {
  await render({ lowPowerMode: false, thermalState: 'nominal' });
  const frame = mockFrames[0];
  expect(frame.isActive).toBe(true);
  frame.callback({ timeSincePreviousFrame: null });
  const recordersAfterMount = mockRecordersCreated;
  const pathsAfterMount = mockPathsCreated;
  const paintsAfterMount = mockPaintsCreated;
  expect(recordersAfterMount).toBe(1);
  expect(pathsAfterMount).toBe(2);
  expect(paintsAfterMount).toBe(2 + JOURNEY_FILL_SHADES.length * 2);
  let previousPicture = currentPicture();
  let time = 0;
  for (let step = 0; step < 40; step++) {
    frame.callback({ timeSincePreviousFrame: 50 });
    time += 50;
    const pic = currentPicture();
    expect(pic).not.toBe(previousPicture);
    previousPicture = pic;
    expect(mockRecordersCreated).toBe(recordersAfterMount);
    expect(mockPathsCreated).toBe(pathsAfterMount);
    expect(mockPaintsCreated).toBe(paintsAfterMount);
    expect(pic.paths[0].outline.flat()).toEqual(liquidFillOutline(time, FILL.value, WIDTH, HEIGHT, 0, 1));
    expect(pic.paths[1].outline.flat()).toEqual(liquidFillOutline(time, FILL.value, WIDTH, HEIGHT, 0, 0));
    const bubbles = journeyBubblesAt(time, FILL.value * WIDTH, HEIGHT, WIDTH);
    expect(pic.circles).toHaveLength(bubbles.length * 2);
    for (const { x, y, radius, shade } of bubbles) {
      expect(pic.circles).toContainEqual({ x, y, radius: radius * 1.65, alpha: JOURNEY_FILL_SHADES[shade]! * 0.16 });
      expect(pic.circles).toContainEqual({ x, y, radius, alpha: JOURNEY_FILL_SHADES[shade]! });
    }
  }
  expect(journeyBubblesAt(time, FILL.value * WIDTH, HEIGHT, WIDTH).length).toBeGreaterThan(0);
});

it.each([
  { name: 'unknown power state', lowPowerMode: null, thermalState: null },
  { name: 'unknown low power mode', lowPowerMode: null, thermalState: 'nominal' },
  { name: 'unknown thermal state', lowPowerMode: false, thermalState: null },
  { name: 'fair thermal state', lowPowerMode: false, thermalState: 'fair' },
  { name: 'serious thermal state', lowPowerMode: false, thermalState: 'serious' },
  { name: 'low power mode', lowPowerMode: true, thermalState: 'nominal' },
])('keeps a still liquid without bubbles or frame work for $name', async power => {
  await render({ lowPowerMode: power.lowPowerMode, thermalState: power.thermalState });
  expect(tree.root.findAllByType('Canvas')).toHaveLength(1);
  expect(mockFrames[0].isActive).toBe(false);
  const pic = currentPicture();
  expect(pic.paths[0].outline.flat()).toEqual(liquidFillOutline(0, FILL.value, WIDTH, HEIGHT, 0, 1));
  expect(pic.paths[1].outline.flat()).toEqual(liquidFillOutline(0, FILL.value, WIDTH, HEIGHT, 0, 0));
  expect(pic.circles).toEqual([]);
});

it('animates under nominal power and stops when the shared power gate closes', async () => {
  await render({ lowPowerMode: false, thermalState: 'nominal' });
  expect(mockFrames.at(-1).isActive).toBe(true);
  await act(async () => { tree.update(element({ lowPowerMode: false, thermalState: 'fair' })); });
  expect(mockFrames.at(-1).isActive).toBe(false);
  expect(mockFrames.filter((frame: any) => frame.isActive)).toHaveLength(0);
});

it('swells smoothly as water pours in from the left and stays rounded without spikes', async () => {
  const dynamicFill = { value: 0.25, set(next: number) { this.value = next; } };
  await act(async () => {
    tree = create(React.createElement(JourneyProgressFill, {
      fill: dynamicFill as never, color: '#4C6FFF', running: true, lowPowerMode: false, thermalState: 'nominal',
    }));
  });
  await act(async () => {
    tree.root.findByProps({ testID: 'journey-progress-fill' }).props.onLayout({ nativeEvent: { layout: { width: WIDTH, height: HEIGHT } } });
  });
  const frame = mockFrames[0];
  frame.callback({ timeSincePreviousFrame: null });
  frame.callback({ timeSincePreviousFrame: 50 });
  const frontXs = () => currentPicture().paths[1].outline.flat().slice(2, -2).filter((_: number, idx: number) => idx % 2 === 0);
  const spread = (xs: number[]) => Math.max(...xs) - Math.min(...xs);
  const calmWidth = spread(frontXs());

  // Progress increase creates a gentle smooth inflow swell (bounded, never spiky).
  dynamicFill.value = 0.55;
  frame.callback({ timeSincePreviousFrame: 50 });
  const inflowXs = frontXs();
  const inflowWidth = spread(inflowXs);
  expect(inflowWidth).toBeGreaterThan(calmWidth);
  expect(inflowWidth).toBeLessThan(14);
  // Adjacent sample steps stay smooth (no sharp jagged peaks).
  const maxStep = Math.max(...inflowXs.slice(1).map((x: number, i: number) => Math.abs(x - inflowXs[i])));
  expect(maxStep).toBeLessThan(1.5);

  // Inflow relaxes cleanly back to 0 when fill settles.
  let s = nextLiquidSurge(0, 0.3, 50);
  expect(s).toBeGreaterThan(0.5);
  for (let step = 0; step < 120; step++) s = nextLiquidSurge(s, 0, 50);
  expect(s).toBe(0);
});
