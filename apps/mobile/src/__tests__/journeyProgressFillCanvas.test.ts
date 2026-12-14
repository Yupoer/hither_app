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
import { journeyBubblesAt, liquidFillOutline, JOURNEY_FILL_SHADES } from '../utils/journeyFill';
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
  expect(reused).toHaveLength(1 + JOURNEY_FILL_SHADES.length * 2);
  let time = 0;
  for (let step = 0; step < 40; step++) {
    mockRedraws.length = 0;
    frame.callback({ timeSincePreviousFrame: 50 });
    time += 50;
    const layers = tree.root.findAllByType('Path').map((layer: any) => layer.props.path);
    expect(new Set(mockRedraws)).toEqual(new Set(layers));
    paths().forEach((path: any, index: number) => expect(path).toBe(reused[index]));
    const [liquid, ...bubbleLayers] = paths();
    expect(liquid.outline.flat()).toEqual(liquidFillOutline(time, FILL.value, WIDTH, HEIGHT));
    const glow = bubbleLayers.slice(0, JOURNEY_FILL_SHADES.length).flatMap((path: any) => path.circles);
    const core = bubbleLayers.slice(JOURNEY_FILL_SHADES.length).flatMap((path: any) => path.circles);
    const bubbles = journeyBubblesAt(time, FILL.value * WIDTH, HEIGHT);
    expect(core).toHaveLength(bubbles.length);
    expect(glow).toHaveLength(bubbles.length);
    for (const { x, y, radius, shade } of bubbles) {
      expect(bubbleLayers[shade + JOURNEY_FILL_SHADES.length].circles).toContainEqual([x, y, radius]);
      expect(bubbleLayers[shade].circles).toContainEqual([x, y, radius * 1.65]);
    }
  }
  expect(journeyBubblesAt(time, FILL.value * WIDTH, HEIGHT).length).toBeGreaterThan(0);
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
  const [liquid, ...bubbleLayers] = paths();
  expect(liquid.outline.flat()).toEqual(liquidFillOutline(0, FILL.value, WIDTH, HEIGHT));
  expect(bubbleLayers.flatMap((path: any) => path.circles)).toEqual([]);
});

it('animates under nominal power and stops when the shared power gate closes', async () => {
  await render({ lowPowerMode: false, thermalState: 'nominal' });
  expect(mockFrames.at(-1).isActive).toBe(true);
  await act(async () => { tree.update(element({ lowPowerMode: false, thermalState: 'fair' })); });
  expect(mockFrames.at(-1).isActive).toBe(false);
  expect(mockFrames.filter((frame: any) => frame.isActive)).toHaveLength(0);
});
