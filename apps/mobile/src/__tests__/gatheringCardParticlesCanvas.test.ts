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
    return { circles, rewind: () => { circles.length = 0; }, addCircle: (x: number, y: number, radius: number) => circles.push([x, y, radius]) };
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
import GatheringCardParticles from '../components/GatheringCardParticles';
import { gatheringParticlesAt, GATHERING_PARTICLE_SHADES } from '../utils/gatheringCardParticles';
const { act, create } = require('react-test-renderer');
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const WIDTH = 300;
const HEIGHT = 80;
let tree: any;

beforeEach(() => {
  mockRedraws.length = 0;
  mockFrames.length = 0;
});
afterEach(async () => {
  await act(async () => { tree?.unmount(); });
  tree = undefined;
});

async function render(props: Record<string, unknown>) {
  await act(async () => { tree = create(React.createElement(GatheringCardParticles, { running: true, ...props })); });
  await act(async () => {
    tree.root.findByProps({ testID: 'gathering-card-particles' }).props.onLayout({ nativeEvent: { layout: { width: WIDTH, height: HEIGHT } } });
  });
}

it('redraws every particle layer each frame from the same reused paths', async () => {
  await render({ lowPowerMode: false, thermalState: 'nominal' });
  const frame = mockFrames[0];
  frame.callback({ timeSincePreviousFrame: null });
  const paths = () => tree.root.findAllByType('Path').map((layer: any) => layer.props.path.value);
  const reused = paths();
  expect(reused).toHaveLength(GATHERING_PARTICLE_SHADES.length * 2);
  let time = 0;
  for (let step = 0; step < 40; step++) {
    mockRedraws.length = 0;
    frame.callback({ timeSincePreviousFrame: 50 });
    time += 50;
    const layers = tree.root.findAllByType('Path').map((layer: any) => layer.props.path);
    expect(new Set(mockRedraws)).toEqual(new Set(layers));
    paths().forEach((path: any, index: number) => expect(path).toBe(reused[index]));
    const glow = paths().slice(0, GATHERING_PARTICLE_SHADES.length).flatMap((path: any) => path.circles);
    const core = paths().slice(GATHERING_PARTICLE_SHADES.length).flatMap((path: any) => path.circles);
    const particles = gatheringParticlesAt(time, WIDTH, HEIGHT);
    expect(core).toHaveLength(particles.length);
    expect(glow).toHaveLength(particles.length);
    for (const { x, y, radius, shade } of particles) {
      expect(paths()[shade + GATHERING_PARTICLE_SHADES.length].circles).toContainEqual([x, y, radius]);
      expect(paths()[shade].circles).toContainEqual([x, y, radius * 1.65]);
    }
  }
  expect(time).toBe(2000);
  expect(gatheringParticlesAt(time, WIDTH, HEIGHT).length).toBeGreaterThan(0);
});

it.each([
  { name: 'unknown power state', lowPowerMode: null, thermalState: null },
  { name: 'unknown low power mode', lowPowerMode: null, thermalState: 'nominal' },
  { name: 'unknown thermal state', lowPowerMode: false, thermalState: null },
  { name: 'fair thermal state', lowPowerMode: false, thermalState: 'fair' },
  { name: 'serious thermal state', lowPowerMode: false, thermalState: 'serious' },
  { name: 'low power mode', lowPowerMode: true, thermalState: 'nominal' },
])('stays static without a canvas for $name', async power => {
  await render({ lowPowerMode: power.lowPowerMode, thermalState: power.thermalState });
  expect(tree.root.findAllByType('Canvas')).toHaveLength(0);
});

it('animates under nominal power and stops when the shared power gate closes', async () => {
  await render({ lowPowerMode: false, thermalState: 'nominal' });
  expect(tree.root.findAllByType('Canvas')).toHaveLength(1);
  await act(async () => { tree.update(React.createElement(GatheringCardParticles, { running: true, lowPowerMode: false, thermalState: 'fair' })); });
  expect(tree.root.findAllByType('Canvas')).toHaveLength(0);
  await act(async () => { tree.update(React.createElement(GatheringCardParticles, { running: true })); });
  expect(tree.root.findAllByType('Canvas')).toHaveLength(0);
});
