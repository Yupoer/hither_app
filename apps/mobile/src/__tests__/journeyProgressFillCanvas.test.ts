import React from 'react';
const mockRedraws: unknown[] = [];
const mockMappers = new Set<() => void>();
const mockFrames: any[] = [];
jest.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) },
  Platform: { OS: 'ios' },
  StyleSheet: { absoluteFill: {}, create: (value: unknown) => value },
  View: 'View',
}));
jest.mock('@shopify/react-native-skia', () => ({ Canvas: 'Canvas', Group: 'Group', Path: 'Path',
  notifyChange: (value: unknown) => mockRedraws.push(value),
  Skia: { Path: { Make: () => {
    const circles: number[][] = [];
    const outline: number[][] = [];
    return { circles, outline, rewind: () => { circles.length = 0; outline.length = 0; },
      addCircle: (x: number, y: number, radius: number) => circles.push([x, y, radius]),
      moveTo: (x: number, y: number) => outline.push([x, y]), lineTo: (x: number, y: number) => outline.push([x, y]),
      close: () => undefined };
  } } } }));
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
  mockRedraws.length = 0;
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

const paths = () => tree.root.findAllByType('Path').map((layer: any) => layer.props.path.value);

it('redraws the liquid and every bubble layer each frame from the same reused paths', async () => {
  await render({ lowPowerMode: false, thermalState: 'nominal' });
  const frame = mockFrames[0];
  expect(frame.isActive).toBe(true);
  frame.callback({ timeSincePreviousFrame: null });
  const reused = paths();
  expect(reused).toHaveLength(2 + JOURNEY_FILL_SHADES.length * 2);
  let time = 0;
  for (let step = 0; step < 40; step++) {
    mockRedraws.length = 0;
    frame.callback({ timeSincePreviousFrame: 50 });
    time += 50;
    const layers = tree.root.findAllByType('Path').map((layer: any) => layer.props.path);
    expect(new Set(mockRedraws)).toEqual(new Set(layers));
    paths().forEach((path: any, index: number) => expect(path).toBe(reused[index]));
    const [backLiquid, liquid, ...bubbleLayers] = paths();
    expect(backLiquid.outline.flat()).toEqual(liquidFillOutline(time, FILL.value, WIDTH, HEIGHT, 0, 1));
    expect(liquid.outline.flat()).toEqual(liquidFillOutline(time, FILL.value, WIDTH, HEIGHT, 0, 0));
    const glow = bubbleLayers.slice(0, JOURNEY_FILL_SHADES.length).flatMap((path: any) => path.circles);
    const core = bubbleLayers.slice(JOURNEY_FILL_SHADES.length).flatMap((path: any) => path.circles);
    const bubbles = journeyBubblesAt(time, FILL.value * WIDTH, HEIGHT, WIDTH);
    expect(core).toHaveLength(bubbles.length);
    expect(glow).toHaveLength(bubbles.length);
    for (const { x, y, radius, shade } of bubbles) {
      expect(bubbleLayers[shade + JOURNEY_FILL_SHADES.length].circles).toContainEqual([x, y, radius]);
      expect(bubbleLayers[shade].circles).toContainEqual([x, y, radius * 1.65]);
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
  const [backLiquid, liquid, ...bubbleLayers] = paths();
  expect(backLiquid.outline.flat()).toEqual(liquidFillOutline(0, FILL.value, WIDTH, HEIGHT, 0, 1));
  expect(liquid.outline.flat()).toEqual(liquidFillOutline(0, FILL.value, WIDTH, HEIGHT, 0, 0));
  expect(bubbleLayers.flatMap((path: any) => path.circles)).toEqual([]);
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
  const frontXs = () => paths()[1].outline.flat().slice(2, -2).filter((_: number, idx: number) => idx % 2 === 0);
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
