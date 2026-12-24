import React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import type { FootprintPoint } from '../state/journeyFootprints';

const mockPlatform = { OS: 'ios' };
jest.mock('react-native', () => ({
  Platform: mockPlatform, View: 'View', StyleSheet: { create: (styles: unknown) => styles },
}));
jest.mock('react-native-maps', () => ({ Marker: 'Marker', Polyline: 'Polyline' }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));
let mockNow = 0;
jest.mock('../state/foregroundUi', () => ({ useForegroundClock: () => ({ now: mockNow, lifecycle: null }) }));

import { FootprintTrail } from '../components/FootprintTrail';
import { FOOTPRINT_FADED_OPACITY } from '../utils/footprintTrail';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const START = 1_800_000_000_000;
const points: FootprintPoint[] = Array.from({ length: 31 }, (_, index) => ({
  latitude: 25 + index * 25 / 111_320, longitude: 121.5, t: START + index * 20_000,
}));

describe('FootprintTrail', () => {
  let tree: ReactTestRenderer;
  let frames: Array<(now: number) => void>;
  const render = (props: Partial<React.ComponentProps<typeof FootprintTrail>> = {}) =>
    React.createElement(FootprintTrail, { points, metersPerPoint: 1, replay: false, playing: true, mapHeading: 0, ...props });
  const isCursor = (node: ReactTestInstance) => node.props.testID === 'footprint-replay-cursor';
  const markers = () => tree.root.findAllByType('Marker' as unknown as React.ComponentType);
  const cursor = () => markers().find(isCursor)!;
  const dots = () => markers().filter(node => !isCursor(node));
  const playFrame = (now: number) => act(() => { frames.shift()!(now); });

  beforeEach(() => {
    mockPlatform.OS = 'ios';
    mockNow = START + 600_000;
    frames = [];
    globalThis.requestAnimationFrame = callback => frames.push(callback);
    globalThis.cancelAnimationFrame = () => { frames = []; };
    jest.useFakeTimers();
  });
  afterEach(() => { act(() => tree.unmount()); jest.useRealTimers(); });

  it('draws view dots that dim with age while live, without a replay cursor', () => {
    act(() => { tree = create(render()); });
    const opacities = dots().map(dot => dot.props.opacity as number);
    expect(opacities[0]).toBe(FOOTPRINT_FADED_OPACITY);
    expect(opacities[opacities.length - 1]).toBe(1);
    expect(opacities).toEqual([...opacities].sort((a, b) => a - b));
    expect(new Set(opacities).size).toBeGreaterThan(4);
    expect(dots().every(dot => dot.props.tappable === false && dot.props.tracksViewChanges === false)).toBe(true);
    expect(cursor()).toBeUndefined();
  });

  it('replays at full brightness with an arrow that moves, points along the path and stops when paused', () => {
    act(() => { tree = create(render({ replay: true, mapHeading: 90 })); });
    expect(dots().every(dot => dot.props.opacity === 1)).toBe(true);
    playFrame(1_000);
    playFrame(6_000);
    expect(cursor().props.coordinate.latitude).toBeCloseTo(points[15].latitude, 6);
    expect(cursor().props.children.props.style[1].transform).toEqual([{ rotate: '-90deg' }]);
    act(() => tree.update(render({ replay: true, playing: false })));
    expect(frames).toHaveLength(0);
    expect(cursor().props).toMatchObject({ opacity: 1, coordinate: { latitude: points[30].latitude } });
  });

  it('lets Android recapture a dot bitmap only while its colour changes and rotates the arrow natively', () => {
    mockPlatform.OS = 'android';
    act(() => { tree = create(render({ replay: true })); });
    expect(dots()[0].props.tracksViewChanges).toBe(true);
    act(() => { jest.advanceTimersByTime(600); });
    expect(dots()[0].props.tracksViewChanges).toBe(false);
    expect(cursor().props).toMatchObject({ flat: true, rotation: expect.closeTo(0, 3) });
  });
});
