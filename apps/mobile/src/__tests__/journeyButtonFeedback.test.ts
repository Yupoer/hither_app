import React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import type { SharedValue } from 'react-native-reanimated';
import { D6HomeChrome } from '../screens/MapScreen/components/D6HomeChrome';
import type { Destination } from '../types';

const mockSpring = jest.fn();
const mockTiming = jest.fn();
const mockImpact = jest.fn(async () => undefined);
const mockReactions = new Set<() => void>();
const mockTimingDone: ((finished: boolean) => void)[] = [];
const mockCancelled = { value: false, get() { return this.value; }, set(value: boolean) { this.value = value; } };
jest.mock('react-native', () => {
  class Value {
    constructor(public value: number) {}
    setValue(value: number) { this.value = value; }
    stopAnimation() {}
    __getValue() { return this.value; }
    interpolate({ inputRange, outputRange }: { inputRange: number[]; outputRange: number[] }) {
      return { __getValue: () => outputRange[0] + this.value / inputRange[1] * (outputRange[1] - outputRange[0]) };
    }
  }
  const animation = (value: Value, config: { toValue: number }) => ({ start: () => value.setValue(config.toValue) });
  return {
    View: 'View', Text: 'Text', Pressable: 'Pressable', Platform: { OS: 'ios' },
    AccessibilityInfo: { isScreenReaderEnabled: async () => false, addEventListener: () => ({ remove() {} }) },
    Animated: {
      Value, View: 'AnimatedView',
      timing: (value: Value, config: { toValue: number }) => { mockTiming(config); return animation(value, config); },
      spring: (value: Value, config: { toValue: number }) => { mockSpring(config); return animation(value, config); },
      sequence: () => ({ start() {} }),
    },
    StyleSheet: {
      absoluteFill: {}, create: (styles: unknown) => styles,
      flatten: (style: unknown) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean)),
    },
    useWindowDimensions: () => ({ height: 900, width: 390, fontScale: 1 }),
  };
});
let mockThemeName: 'night' | 'day' | 'dusk' | 'forest' = 'night';
jest.mock('../state/PreferencesContext', () => {
  const { themes } = jest.requireActual<typeof import('../theme')>('../theme');
  return {
    useTheme: () => ({ colors: themes[mockThemeName], themeName: mockThemeName }),
    usePreferences: () => ({ textScale: 1 }),
  };
});
jest.mock('react-native-reanimated', () => {
  const { useRef, useState } = jest.requireActual<typeof import('react')>('react');
  const { useMountEffect } = jest.requireActual<typeof import('../hooks/useMountEffect')>('../hooks/useMountEffect');
  const transition = { duration: () => transition, easing: () => transition };
  return {
    __esModule: true, default: { View: 'ReanimatedView' },
    Easing: { inOut: (value: unknown) => value, out: (value: unknown) => value, cubic: () => undefined },
    FadeIn: transition, FadeOut: transition, LinearTransition: transition,
    LayoutAnimationConfig: ({ children }: { children: unknown }) => children,
    cancelAnimation: () => undefined,
    runOnJS: (callback: () => void) => callback,
    useAnimatedStyle: (style: () => unknown) => style(),
    useDerivedValue: (compute: () => unknown) => ({ get: compute }),
    useSharedValue: (initial: unknown) => useState(() => {
      const shared = { value: initial, get: () => shared.value, set: (next: unknown) => { shared.value = next; } };
      return shared;
    })[0],
    withTiming: (value: number, _config?: unknown, done?: (finished: boolean) => void) => {
      if (done) mockTimingDone.push(done);
      return value;
    },
    withDelay: (_delay: number, value: number) => value,
    ReduceMotion: { Never: 'never' },
    withSequence: (...values: number[]) => values[values.length - 1],
    useAnimatedReaction: (prepare: () => boolean, reaction: (current: boolean, previous: boolean | null) => void) => {
      const callbacks = useRef({ prepare, reaction });
      callbacks.current = { prepare, reaction };
      useMountEffect(() => {
        const run = () => callbacks.current.reaction(callbacks.current.prepare(), null);
        mockReactions.add(run);
        return () => { mockReactions.delete(run); };
      });
    },
  };
});
jest.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => null }));
jest.mock('expo-haptics', () => ({
  impactAsync: () => mockImpact(), notificationAsync: async () => undefined,
  ImpactFeedbackStyle: { Medium: 'medium', Rigid: 'rigid' }, NotificationFeedbackType: { Success: 'success' },
}));
jest.mock('expo-blur', () => ({ BlurView: 'BlurView' }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'LinearGradient' }));
jest.mock('expo-font', () => ({ useFonts: () => [true] }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));
jest.mock('react-native-gesture-handler', () => ({ GestureDetector: 'GestureDetector' }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 54, bottom: 34 }) }));
jest.mock('../../targets/live-activity/BarlowCondensed-ExtraBoldItalic.ttf', () => 1);
jest.mock('../components/AppText', () => ({ AppText: 'Text' }));
jest.mock('../components/HitherText', () => ({ HitherText: 'Text' }));
jest.mock('../components/SwiftUIGlassSurface', () => 'Glass');
jest.mock('../components/JourneyProgressFill', () => 'JourneyProgressFill');
jest.mock('../components/OverflowMarquee', () => 'Marquee');
jest.mock('../components/MapRecenterControl', () => 'RecenterControl');
jest.mock('../state/foregroundUi', () => ({ useForegroundUi: () => true, useVisibleUi: () => true }));
jest.mock('../native', () => ({ liquidGlass: { isLiquidGlassAvailable: () => false } }));
jest.mock('../native/d6Pane', () => ({ NativeD6GradientView: null }));
const mockContentReports = new Map<number, (part: { leading?: number; content?: number | null }) => void>();
const mockOpenHeights = new Map<number, number | undefined>();
jest.mock('../screens/MapScreen/components/useD6PaneDrag', () => ({
  useD6PaneDrag: ({ closed, open, openHeight, direction, onContentHeight }: {
    closed: number; open: boolean; openHeight?: number; direction: number;
    onContentHeight: (part: { leading?: number; content?: number | null }) => void;
  }) => {
    mockContentReports.set(direction, onContentHeight);
    mockOpenHeights.set(direction, openHeight);
    return {
      pressCancelled: mockCancelled, detent: open ? 'half' : 'closed', preview: false,
      height: { get: () => open && openHeight != null ? openHeight : closed },
    };
  },
}));
let mockFrameRenders = 0;
jest.mock('../screens/MapScreen/components/D6PaneFrame', () => ({
  D6PaneFrame: ({ header, body, footer }: React.ComponentProps<typeof import('../screens/MapScreen/components/D6PaneFrame').D6PaneFrame>) => {
    mockFrameRenders += 1;
    return React.createElement(React.Fragment, null, header, body, footer);
  },
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const touch = { nativeEvent: { changedTouches: [{}] } };
function sharedProgress(value: number): SharedValue<number> {
  return { value, get: () => value, set: jest.fn(), addListener: jest.fn(), removeListener: jest.fn(), modify: jest.fn() };
}
const gatheringStop: Destination = {
  id: 'stop', title: '集合點', day: 1, order: 0, coordinates: { latitude: 25, longitude: 121 },
};
const props: React.ComponentProps<typeof D6HomeChrome> = {
  phase: 'ready', canLead: true, asked: false, busy: false, progress: null, reduceMotion: false,
  zh: true, stop: null, travelMode: 'walk', distance: null, eta: null,
  arrived: 0, total: 1, marqueeEnabled: false, marqueeSpeed: 20, pane: null,
  itinerary: null, team: null, selfEmoji: '🙂', selfColor: '#123456', statusColor: '#ffffff',
  celebration: sharedProgress(0), commandsPresented: false,
  onPaneChange: jest.fn(), onAction: jest.fn(),
  onStop: jest.fn(async () => true), onProfile: jest.fn(), onCommands: jest.fn(),
  onFit: jest.fn(), onLocate: jest.fn(), onTopHeight: jest.fn(),
};
async function render(overrides: Partial<typeof props> = {}) {
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(React.createElement(D6HomeChrome, { ...props, ...overrides })); });
  const button = () => tree.root.find(node => String(node.type) === 'Pressable' && node.props.testID === 'home-journey-action');
  const face = () => button().find(node => String(node.type) === 'AnimatedView');
  const shadow = () => Object.assign({}, ...button().props.style.filter(Boolean)).boxShadow;
  const depth = () => {
    const style = Object.assign({}, ...face().props.style.filter(Boolean));
    return style.transform[0].translateY.__getValue();
  };
  return { tree, button, shadow, depth };
}
beforeEach(() => { jest.clearAllMocks(); mockCancelled.set(false); mockTimingDone.length = 0; });

it.each(['ready', 'empty'] as const)('renders the %s press shadow and release spring through the home action', async phase => {
  const { tree, button, shadow, depth } = await render({ phase });
  const restingShadow = [{ offsetX: 0, offsetY: 4, blurRadius: 0, color: '#354FC5' }];
  expect(shadow()).toEqual(restingShadow);
  expect(depth()).toBe(0);
  await act(async () => { button().props.onPressIn(); });
  expect(shadow()).toBeUndefined();
  expect(depth()).toBe(4);
  expect(props.onAction).not.toHaveBeenCalled();
  await act(async () => { button().props.onPressOut(); });
  expect(shadow()).toEqual([expect.objectContaining({ offsetY: 4 })]);
  expect(depth()).toBe(0);
  expect(mockSpring).toHaveBeenCalledWith(expect.objectContaining({
    toValue: 0, stiffness: 340, damping: 18, mass: 0.8, useNativeDriver: true,
  }));
  expect(props.onAction).not.toHaveBeenCalled();
  await act(async () => { button().props.onPress(touch); });
  expect(props.onAction).toHaveBeenCalledTimes(1);
  await act(async () => { tree.unmount(); });
});
it('cancels a dragged press and rejects its stale release after the gesture resets', async () => {
  const { tree, button, depth } = await render();
  const mounted = mockReactions.size;
  expect(mounted).toBeGreaterThan(0);
  await act(async () => { button().props.onPressIn(); });
  expect(mockReactions.size).toBe(mounted);
  await act(async () => { mockCancelled.set(true); for (const reaction of mockReactions) reaction(); });
  expect(depth()).toBe(0);
  mockCancelled.set(false);
  await act(async () => { button().props.onPressOut(); button().props.onPress(touch); });
  expect(props.onAction).not.toHaveBeenCalled();
  await act(async () => { button().props.onPressIn(); button().props.onPressOut(); button().props.onPress(touch); });
  expect(props.onAction).toHaveBeenCalledTimes(1);
  await act(async () => { tree.unmount(); });
  expect(mockReactions.size).toBe(0);
});
it.each(['ready', 'empty'] as const)('keeps %s shadow feedback with reduced motion and skips face motion', async phase => {
  const { tree, button, shadow, depth } = await render({ phase, reduceMotion: true });
  await act(async () => { button().props.onPressIn(); });
  expect(shadow()).toBeUndefined();
  expect(depth()).toBe(0);
  await act(async () => { button().props.onPressOut(); });
  expect(shadow()).toEqual([expect.objectContaining({ offsetY: 4 })]);
  expect(depth()).toBe(0);
  expect(mockSpring).not.toHaveBeenCalled();
  expect(mockTiming).not.toHaveBeenCalled();
  await act(async () => { tree.unmount(); });
});
it('keeps unavailable actions disabled and gives them no depth feedback', async () => {
  const { tree, button, shadow, depth } = await render({ busy: true });
  expect(button().props.disabled).toBe(true);
  await act(async () => { button().props.onPressIn(); });
  expect(shadow()).toBeUndefined();
  expect(depth()).toBe(0);
  expect(mockImpact).not.toHaveBeenCalled();
  await act(async () => { tree.unmount(); });
});
it('keeps the navigation hold and prevents a short release from running the action', async () => {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
  const { tree, button, shadow, depth } = await render({ phase: 'going' });
  const restingShadow = shadow();
  expect(restingShadow).toEqual([expect.objectContaining({ offsetY: 4 })]);
  await act(async () => { button().props.onPressIn(); });
  expect(shadow()).toBeUndefined();
  expect(depth()).toBe(4);
  await act(async () => { button().props.onPressOut(); button().props.onPress(touch); });
  expect(shadow()).toEqual(restingShadow);
  expect(depth()).toBe(0);
  expect(props.onAction).not.toHaveBeenCalled();
  expect(props.onStop).not.toHaveBeenCalled();
  await act(async () => { button().props.onPressIn(); button().props.onLongPress(); });
  expect(props.onStop).toHaveBeenCalledTimes(1);
  await act(async () => { button().props.onPressOut(); button().props.onPress(touch); tree.unmount(); });
  expect(jest.getTimerCount()).toBe(0);
  jest.useRealTimers();
});

it('pulses at a fixed interval while held and stops when the user releases', async () => {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
  try {
    const { tree, button } = await render({ phase: 'going' });
    const pulses: number[] = [];
    mockImpact.mockImplementation(async () => { pulses.push(Date.now()); });
    await act(async () => { button().props.onPressIn(); jest.advanceTimersByTime(119); });
    expect(pulses.slice(1).map((time, index) => time - pulses[index])).toEqual([30, 30, 30]);
    await act(async () => { button().props.onPressOut(); jest.advanceTimersByTime(60); tree.unmount(); });
    expect(pulses).toHaveLength(4);
    expect(props.onStop).not.toHaveBeenCalled();
  } finally {
    mockImpact.mockImplementation(async () => undefined);
    jest.useRealTimers();
  }
});

it('shows only the trip day without a date or stop-count detail', async () => {
  const { tree } = await render({ stop: gatheringStop });
  const header = tree.root.find(node => String(node.type) === 'Pressable' && node.props.testID === 'home-itinerary-toggle');
  const labels = header.findAll(node => String(node.type) === 'Text').map(node => node.props.children);
  expect(labels).toContain('第 1 天');
  expect(labels.filter(label => typeof label === 'string' && /當日|\d+\/\d+/.test(label))).toEqual([]);
  expect(header.findAll(node => String(node.type) === 'Icon' && node.props.name === 'calendar-outline')).toHaveLength(0);
  await act(async () => { tree.unmount(); });
});

it('covers the visible expanded sheet with the completion cue and charges the 前往中 button, not the card', async () => {
  const { tree } = await render({ pane: 'itinerary', stop: gatheringStop, phase: 'going', celebration: sharedProgress(1) });
  const header = tree.root.find(node => String(node.type) === 'Pressable' && node.props.testID === 'home-itinerary-toggle');
  const button = tree.root.find(node => String(node.type) === 'Pressable' && node.props.testID === 'home-journey-action');
  const liquid = tree.root.findAll(node => String(node.type) === 'JourneyProgressFill');
  expect(liquid).toHaveLength(1);
  expect(button.findAll(node => String(node.type) === 'JourneyProgressFill')).toHaveLength(1);
  expect(liquid[0].props.running).toBe(true);
  expect(header.parent?.findAll(node => String(node.type) === 'JourneyProgressFill')).toHaveLength(0);
  const cue = tree.root.findByProps({ testID: 'home-gathering-celebration' });
  const itineraryFrame = tree.root.findByProps({ direction: 1 });
  expect(itineraryFrame.props.open).toBe(true);
  expect(cue.parent).toBe(itineraryFrame.parent);
  expect(Object.assign({}, ...cue.props.style)).toMatchObject({
    opacity: 1, alignItems: 'center', justifyContent: 'center',
  });
  await act(async () => { tree.unmount(); });
});

function flatten(node: ReactTestInstance) {
  return Object.assign({}, ...[node.props.style].flat(Infinity).filter(Boolean));
}

it('folds a completed last stop, check included, into the itinerary button instead of dropping the card', async () => {
  const arrived = { ...props, stop: gatheringStop, phase: 'arrived' as const, celebration: sharedProgress(1) };
  const { tree } = await render(arrived);
  const card = () => tree.root.findByProps({ direction: 1 }).parent!;
  const header = () => tree.root.findAll(node => String(node.type) === 'Pressable' && node.props.testID === 'home-itinerary-toggle');
  const cue = () => tree.root.findByProps({ testID: 'home-gathering-celebration' });
  const button = () => tree.root.findByProps({ testID: 'home-itinerary-button' }).parent!;
  const buttonIcon = () => tree.root.findByProps({ testID: 'home-itinerary-button-icon' });
  expect(tree.root.findAllByProps({ testID: 'home-itinerary-button' })).toHaveLength(0);

  await settle(tree, { ...arrived, stop: null, phase: 'empty' });
  expect(header()).toHaveLength(1);
  expect(header()[0].findAll(node => node.props.children === '全員到齊')).not.toHaveLength(0);
  expect(cue().parent).toBe(card());
  expect(card().props.pointerEvents).toBe('none');
  const folded = flatten(card());
  expect(folded.transform[0].scale * folded.height).toBeCloseTo(52);
  expect(flatten(cue()).opacity).toBe(0);
  expect(button().props.pointerEvents).toBe('none');
  expect(flatten(buttonIcon()).opacity).toBe(1);

  await act(async () => { for (const done of mockTimingDone.splice(0)) done(true); });
  expect(header()).toHaveLength(0);
  expect(button().props.pointerEvents).toBe('auto');
  expect(flatten(cue()).opacity).toBe(0);
  await act(async () => { tree.unmount(); });
});

it('drops the card at once when the itinerary is open as the last stop completes', async () => {
  const open = { ...props, pane: 'itinerary' as const, stop: gatheringStop, phase: 'arrived' as const };
  const { tree } = await render(open);
  await settle(tree, { ...open, stop: null, phase: 'empty' });
  expect(tree.root.findAllByProps({ testID: 'home-itinerary-toggle' })).toHaveLength(0);
  expect(mockTimingDone).toHaveLength(0);
  await act(async () => { tree.unmount(); });
});

async function settle(tree: ReactTestRenderer, overrides: Partial<typeof props>) {
  // The animated-style mock evaluates on render, so a second pass reads the offset set after mount.
  for (let pass = 0; pass < 2; pass++) {
    await act(async () => { tree.update(React.createElement(D6HomeChrome, { ...props, ...overrides })); });
  }
}
function islandShift(island: ReactTestInstance) {
  return Object.assign({}, ...island.props.style).transform[0].translateY;
}

it('slides the mounted team pane away while commands are presented', async () => {
  const commandProps = { pane: 'team' as const };
  const { tree } = await render(commandProps);
  const teamFrame = tree.root.findByProps({ direction: -1 });
  const viewport = tree.root.findByProps({ testID: 'd6-team-viewport' });
  const island = teamFrame.parent!;
  expect(island.props.pointerEvents).toBe('box-none');
  expect(islandShift(island)).toBe(0);
  await settle(tree, { ...commandProps, commandsPresented: true });
  expect(island.props.pointerEvents).toBe('none');
  expect(island.props.accessibilityElementsHidden).toBe(true);
  expect(islandShift(island)).toBeGreaterThan(0);
  expect(tree.root.findByProps({ testID: 'd6-team-viewport' })).toBe(viewport);
  await settle(tree, { ...commandProps, commandsPresented: false });
  expect(tree.root.findByProps({ direction: -1 })).toBe(teamFrame);
  expect(tree.root.findByProps({ testID: 'd6-team-viewport' })).toBe(viewport);
  expect(teamFrame.props.open).toBe(true);
  expect(island.props.pointerEvents).toBe('box-none');
  expect(islandShift(island)).toBe(0);
  await act(async () => { tree.unmount(); });
});

it('replaces the island with floating selection actions while they are present', async () => {
  const { tree } = await render();
  const island = tree.root.findByProps({ direction: -1 }).parent!;
  const actions = React.createElement('View', { testID: 'selection-actions' });
  await settle(tree, { floatingActions: actions });
  expect(tree.root.findAllByProps({ testID: 'selection-actions' })).toHaveLength(1);
  expect(island.props.pointerEvents).toBe('none');
  expect(islandShift(island)).toBeGreaterThan(0);
  await settle(tree, { floatingActions: undefined });
  expect(tree.root.findAllByProps({ testID: 'selection-actions' })).toHaveLength(0);
  expect(island.props.pointerEvents).toBe('box-none');
  expect(islandShift(island)).toBe(0);
  await act(async () => { tree.unmount(); });
});

it.each([
  ['going', undefined, 64],
  ['ready', 10, 62.5],
  ['ready', 60, 50],
] as const)('scales only the remaining time in phase %s at %s minutes', async (phase, minutes, fontSize) => {
  const stop = minutes == null ? gatheringStop
    : { ...gatheringStop, meetAt: new Date(Date.now() + minutes * 60_000).toISOString() };
  const { tree } = await render({ phase, stop, eta: 720 });
  const time = tree.root.findByProps({ testID: 'd6-home-meeting-time' });
  expect(Object.assign({}, ...time.props.style.filter(Boolean))).toMatchObject({ fontSize });
  await act(async () => { tree.unmount(); });
});

it.each([
  [null, 'Calculating', undefined],
  [5400, [1, 'h', 30, 'm'], '1 hours 30 minutes'],
] as const)('keeps the going facts visible alongside the ETA for %s seconds', async (eta, label, accessibilityLabel) => {
  const { tree } = await render({ phase: 'going', stop: gatheringStop, distance: 328, arrived: 1, total: 4, eta, zh: false });
  const header = tree.root.find(node => String(node.type) === 'Pressable' && node.props.testID === 'home-itinerary-toggle');
  const labels = header.findAll(node => String(node.type) === 'Text').map(node => node.props.children);
  expect(labels).toEqual(expect.arrayContaining(['集合點', '328 m', '1/4 arrived']));
  const time = header.findByProps({ testID: 'd6-home-meeting-time' });
  expect(time.props.accessibilityLabel).toBe(accessibilityLabel);
  expect(Array.isArray(label) ? time.findAll(node => String(node.type) === 'Text').map(node => node.props.children) : time.props.children).toEqual(label);
  await act(async () => { tree.unmount(); });
});

it('keeps both panes from rendering again when a pane reports the content height it already has', async () => {
  const { tree } = await render({ pane: 'itinerary' });
  const report = mockContentReports.get(1)!;
  await act(async () => { report({ leading: 70 }); report({ content: 240 }); });
  mockFrameRenders = 0;
  await act(async () => { report({ leading: 70 }); report({ content: 240 }); mockContentReports.get(-1)!({ content: null }); });
  expect(mockFrameRenders).toBe(0);
  await act(async () => { report({ content: 260 }); });
  expect(mockFrameRenders).toBe(2);
  await act(async () => { tree.unmount(); });
});

it('keys the island and presence transitions apart so both remount when commands and a sheet toggle', async () => {
  const errors = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  try {
    const { tree } = await render();
    await settle(tree, { commandsPresented: true, suspended: true });
    await settle(tree, { commandsPresented: false, suspended: false });
    expect(errors.mock.calls.flat().filter(message => String(message).includes('same key'))).toEqual([]);
    await act(async () => { tree.unmount(); });
  } finally {
    errors.mockRestore();
  }
});

it('draws the recenter capsule with the same surface as the gathering card and the island', async () => {
  const { tree } = await render({ stop: gatheringStop });
  const capsule = tree.root.find(node => String(node.type) === 'RecenterControl');
  const card = tree.root.findByProps({ direction: 1 });
  const island = tree.root.findByProps({ direction: -1 });
  expect(capsule.props.surface.type).toBe(island.props.surface.type);
  expect(capsule.props.surface.type).toBe(card.props.surface.type);
  expect(capsule.props.surface.props).toMatchObject({ radius: 25, outlined: false });
  await act(async () => { tree.unmount(); });
});

function fadedGlassAncestors(tree: ReactTestRenderer) {
  return tree.root.findAll(node => ['Glass', 'RecenterControl'].includes(String(node.type))).flatMap(glass => {
    const faded: string[] = [];
    for (let node = glass.parent; node; node = node.parent) if ((flatten(node).opacity ?? 1) !== 1) faded.push(node.props.testID ?? String(node.type));
    return faded;
  });
}

it('mounts the capsule glass opaque when a new team opens on the team pane', async () => {
  const { tree } = await render({ pane: 'team' });
  expect(tree.root.findAll(node => String(node.type) === 'RecenterControl')).toHaveLength(1);
  expect(fadedGlassAncestors(tree)).toEqual([]);
  await settle(tree, { pane: null });
  expect(fadedGlassAncestors(tree)).toEqual([]);
  await act(async () => { tree.unmount(); });
});

it('hides and returns the home chrome without ever fading an ancestor of its glass', async () => {
  const { tree } = await render();
  const capsule = tree.root.find(node => String(node.type) === 'RecenterControl');
  const controls = tree.root.findByProps({ testID: 'home-map-controls' });
  const offset = () => flatten(controls).transform[0].translateX;
  expect(tree.root.findAllByProps({ testID: 'home-itinerary-button' })).not.toHaveLength(0);
  expect(offset()).toBe(0);
  for (const hidden of [{ suspended: true }, { commandsPresented: true }]) {
    await settle(tree, hidden);
    expect(fadedGlassAncestors(tree)).toEqual([]);
    expect(offset()).toBeGreaterThan(0);
    expect(controls.props.pointerEvents).toBe('none');
    await settle(tree, {});
    expect(fadedGlassAncestors(tree)).toEqual([]);
    expect(offset()).toBe(0);
    expect(controls.props.pointerEvents).toBe('box-none');
  }
  expect(tree.root.find(node => String(node.type) === 'RecenterControl')).toBe(capsule);
  await act(async () => { tree.unmount(); });
});

it('updates the primary CTA and progress fill when the active theme changes', async () => {
  try {
    const faceColorOf = (tree: ReactTestRenderer) => {
      const action = tree.root.findByProps({ testID: 'home-journey-action' });
      const face = action.find(node => String(node.type) === 'AnimatedView');
      const styles = [face.props.style].flat(Infinity).filter(Boolean) as Record<string, unknown>[];
      return styles.map(entry => entry.backgroundColor).filter(Boolean).at(-1);
    };
    const shadowColorOf = (tree: ReactTestRenderer) => {
      const action = tree.root.findByProps({ testID: 'home-journey-action' });
      const styles = [action.props.style].flat(Infinity).filter(Boolean) as { boxShadow?: { color?: string }[] }[];
      return styles.flatMap(entry => entry.boxShadow ?? []).map(entry => entry.color).filter(Boolean).at(-1);
    };
    mockThemeName = 'night';
    const night = await render({ phase: 'empty', stop: null });
    expect(faceColorOf(night.tree)).toBe('#4C6FFF');
    expect(shadowColorOf(night.tree)).toBe('#354FC5');
    await act(async () => { night.tree.unmount(); });

    mockThemeName = 'dusk';
    const dusk = await render({ phase: 'empty', stop: null });
    expect(faceColorOf(dusk.tree)).toBe('#F08FB0');
    expect(shadowColorOf(dusk.tree)).toBe('#a36178');
    await settle(dusk.tree, { phase: 'going', stop: gatheringStop, progress: 0.5 });
    const fill = dusk.tree.root.find(node => String(node.type) === 'JourneyProgressFill');
    expect(fill.props.color).toBe('#F08FB0');
    await act(async () => { dusk.tree.unmount(); });
  } finally {
    mockThemeName = 'night';
  }
});

it('uses a tight itinerary floor and shrinks the itinerary pane when content shrinks', async () => {
  const { tree } = await render({ pane: 'itinerary', stop: null });
  const report = mockContentReports.get(1)!;
  expect(mockOpenHeights.get(1)).toBe(14 + 70);

  await act(async () => { report({ leading: 70, content: 260 }); });
  const grownHeight = mockOpenHeights.get(1)!;
  expect(grownHeight).toBe(14 + 14 + 70 + 260 + 8);

  await act(async () => { report({ leading: 70, content: 8 }); });
  expect(mockOpenHeights.get(1)).toBe(14 + 14 + 70 + 8 + 8);
  expect(mockOpenHeights.get(1)!).toBeLessThan(grownHeight);
  await act(async () => { tree.unmount(); });
});

it('renders daysDuration, reminder caption, live 1s countdown ticks, and up to 6 member arrival avatars', async () => {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
  try {
    const meetAt = new Date(Date.now() + 300_000).toISOString();
    const faces = Array.from({ length: 8 }, (_, index) => ({
      id: `m${index}`,
      emoji: '🦊',
      color: '#5FB36B',
      arrived: index < 2,
    }));
    const { tree } = await render({
      phase: 'going',
      stop: { ...gatheringStop, meetAt },
      eta: 594,
      distance: 420,
      arrived: 2,
      total: 8,
      memberFaces: faces,
      zh: true,
    });
    expect(tree.root.findByProps({ testID: 'd6-home-meeting-time' }).props.value).toBe('9:54');
    expect(tree.root.findByProps({ testID: 'd6-home-meeting-reminder' }).props.children).toBe('可能遲到');

    const avatars = tree.root.findByProps({ testID: 'd6-home-arrived-avatars' });
    expect(avatars.props.accessibilityLabel).toBe('2/8 已到');
    const avatarChildren = avatars.children as ReactTestInstance[];
    expect(avatarChildren).toHaveLength(7);
    expect(flatten(avatarChildren[0])).toMatchObject({ opacity: 1, borderWidth: 1.5, width: 22, height: 22 });
    expect(flatten(avatarChildren[2])).toMatchObject({ opacity: 0.38, width: 22, height: 22 });
    expect(avatarChildren[6].find(node => String(node.type) === 'Text').props.children).toBe('+2');

    await act(async () => { jest.advanceTimersByTime(1000); });
    expect(tree.root.findByProps({ testID: 'd6-home-meeting-time' }).props.value).toBe('9:53');

    await settle(tree, {
      phase: 'going',
      stop: gatheringStop,
      eta: 93240,
      distance: 50000,
      arrived: 0,
      total: 3,
      zh: true,
    });
    const daysMetric = tree.root.findByProps({ testID: 'd6-home-meeting-time' });
    expect(daysMetric.props.accessibilityLabel).toBe('1 天 1 小時');
    expect(daysMetric.findAll(node => String(node.type) === 'Text').map(node => node.props.children)).toEqual([1, 'd', 1, 'h']);

    await settle(tree, {
      phase: 'going',
      stop: gatheringStop,
      eta: 172800,
      distance: 100000,
      arrived: 0,
      total: 3,
      reduceMotion: true,
      zh: false,
    });
    const exactDaysMetric = tree.root.findByProps({ testID: 'd6-home-meeting-time' });
    expect(exactDaysMetric.props.accessibilityLabel).toBe('2 days');
    expect(exactDaysMetric.findAll(node => String(node.type) === 'Text').map(node => node.props.children)).toEqual([2, 'd']);

    await act(async () => { tree.unmount(); });
  } finally {
    jest.useRealTimers();
  }
});

it('separates the compact self avatar status ring from the avatar fill with a dark moat', async () => {
  const { tree } = await render({ selfColor: '#5FB36B', statusColor: '#34C759' });
  const profile = tree.root.findByProps({ testID: 'home-profile' });
  const disc = tree.root.findByProps({ testID: 'home-profile-disc' });
  expect(flatten(profile)).toMatchObject({
    width: 50,
    height: 50,
    borderWidth: 2.5,
    borderColor: '#34C759',
    padding: 2.5,
    backgroundColor: '#14191B',
  });
  expect(flatten(disc)).toMatchObject({
    flex: 1,
    width: '100%',
    borderRadius: 999,
    backgroundColor: '#5FB36B',
  });
  await act(async () => { tree.unmount(); });
});

it('shows 已抵達 / Arrived on JourneyButton while going when anyArrived is true and preserves hold-to-end', async () => {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
  try {
    const { tree, button } = await render({ phase: 'going', anyArrived: true, canLead: true, zh: true });
    expect(button().find(node => String(node.type) === 'Text').props.children).toBe('已抵達');
    expect(button().props.accessibilityLabel).toBe('已抵達，按住結束導航');
    await act(async () => { button().props.onPressIn(); button().props.onLongPress(); });
    expect(props.onStop).toHaveBeenCalledTimes(1);

    await settle(tree, { phase: 'going', anyArrived: true, canLead: true, zh: false });
    expect(button().find(node => String(node.type) === 'Text').props.children).toBe('Arrived');
    expect(button().props.accessibilityLabel).toBe('Arrived, hold to end navigation');
    await act(async () => { button().props.onPressOut(); tree.unmount(); });
  } finally {
    jest.useRealTimers();
  }
});
