import React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import type { Destination } from '../types';

const mockWindow = { width: 1366, height: 1024, fontScale: 1 };
const mockInsets = { top: 24, right: 0, bottom: 20, left: 0 };
const mockReactions = new Set<() => void>();

jest.mock('react-native', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  class Value {
    constructor(public value: number) {}
    setValue(value: number) { this.value = value; }
    stopAnimation() {}
    interpolate() { return this; }
  }
  const animation = () => ({ start: () => undefined });
  return {
    View: 'View',
    Text: 'Text',
    Pressable: (props: Record<string, unknown>) => createElement('Pressable', props),
    ScrollView: 'ScrollView',
    Modal: 'Modal',
    Platform: { OS: 'ios', Version: '26.0' },
    AccessibilityInfo: {
      isScreenReaderEnabled: async () => false,
      isReduceTransparencyEnabled: async () => false,
      addEventListener: () => ({ remove() {} }),
    },
    Alert: { alert: jest.fn() },
    Keyboard: { dismiss: jest.fn() },
    Animated: { Value, View: 'RNAnimatedView', timing: animation, spring: animation, sequence: animation },
    StyleSheet: { absoluteFill: {}, hairlineWidth: 1, create: (styles: unknown) => styles },
    useWindowDimensions: () => ({ ...mockWindow }),
    processColor: (value: unknown) => value,
  };
});

jest.mock('react-native-reanimated', () => {
  const { useRef, useState } = jest.requireActual<typeof import('react')>('react');
  const { useMountEffect } = jest.requireActual<typeof import('../hooks/useMountEffect')>('../hooks/useMountEffect');
  const transition: Record<string, () => unknown> = {};
  for (const key of ['duration', 'easing', 'reduceMotion', 'withInitialValues', 'delay']) transition[key] = () => transition;
  const flush = () => { for (const run of [...mockReactions]) run(); };
  function shared(initial: unknown) {
    const value = { value: initial, get: () => value.value, set: (next: unknown) => { value.value = next; flush(); } };
    return value;
  }
  return {
    __esModule: true,
    default: {
      View: 'ReanimatedView',
      ScrollView: 'ReanimatedScrollView',
      createAnimatedComponent: (component: unknown) => component,
    },
    Easing: { inOut: (value: unknown) => value, out: (value: unknown) => value, cubic: () => undefined, bezier: () => undefined },
    FadeIn: transition,
    FadeOut: transition,
    LinearTransition: transition,
    ReduceMotion: { System: 'system' },
    runOnJS: (callback: () => void) => callback,
    runOnUI: (callback: () => void) => callback,
    cancelAnimation: () => undefined,
    dispatchCommand: () => undefined,
    scrollTo: () => undefined,
    withTiming: (value: number) => value,
    withSpring: (value: number) => value,
    useAnimatedStyle: (style: () => object) => style(),
    useAnimatedScrollHandler: () => () => undefined,
    useAnimatedRef: () => useState(() => () => ({ attached: true }))[0],
    useDerivedValue: (compute: () => unknown) => {
      const current = useRef(compute);
      current.current = compute;
      return useState(() => ({ get: () => current.current(), set() {} }))[0];
    },
    useSharedValue: (initial: unknown) => useState(() => shared(initial))[0],
    useAnimatedReaction: (prepare: () => unknown, respond: (next: unknown, previous: unknown) => void) => {
      const callbacks = useRef({ prepare, respond });
      callbacks.current = { prepare, respond };
      useMountEffect(() => {
        let previous: unknown = null;
        const run = () => {
          const next = callbacks.current.prepare();
          if (Object.is(next, previous)) return;
          const last = previous;
          previous = next;
          callbacks.current.respond(next, last);
        };
        mockReactions.add(run);
        run();
        return () => { mockReactions.delete(run); };
      });
    },
  };
});

jest.mock('react-native-gesture-handler', () => {
  function builder() {
    const chain: Record<string, unknown> = new Proxy({}, { get: () => () => chain });
    return chain;
  }
  return {
    GestureDetector: 'GestureDetector',
    GestureHandlerRootView: 'GestureHandlerRootView',
    Gesture: { Pan: builder, Native: builder, Tap: builder },
  };
});

jest.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => null, requireNativeViewManager: () => 'Native' }));
jest.mock('expo-haptics', () => ({
  impactAsync: async () => undefined,
  selectionAsync: async () => undefined,
  notificationAsync: async () => undefined,
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Rigid: 'rigid' },
  NotificationFeedbackType: { Success: 'success' },
}));
jest.mock('expo-blur', () => ({ BlurView: 'BlurView' }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'LinearGradient' }));
jest.mock('expo-font', () => ({ useFonts: () => [true] }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));
jest.mock('@expo/ui/community/masked-view', () => ({ MaskedView: 'MaskedView' }));
jest.mock('react-native-safe-area-context', () => {
  const { createContext } = jest.requireActual<typeof import('react')>('react');
  const SafeAreaInsetsContext = createContext({ top: 0, right: 0, bottom: 0, left: 0 });
  return {
    SafeAreaInsetsContext,
    useSafeAreaInsets: () => ({ ...mockInsets }),
  };
});
jest.mock('../../targets/live-activity/BarlowCondensed-ExtraBoldItalic.ttf', () => 1);
jest.mock('../components/AppText', () => ({ AppText: 'Text' }));
jest.mock('../components/HitherText', () => ({ HitherText: 'Text' }));
jest.mock('../components/SwiftUIGlassSurface', () => ({ __esModule: true, default: 'Glass' }));
jest.mock('../components/GatheringCardParticles', () => 'Particles');
jest.mock('../components/OverflowMarquee', () => 'Marquee');
jest.mock('../components/MapRecenterControl', () => 'RecenterControl');
jest.mock('../state/foregroundUi', () => ({ useForegroundUi: () => true, useVisibleUi: () => true }));
jest.mock('../native', () => ({ liquidGlass: { isLiquidGlassAvailable: () => true } }));
jest.mock('../native/d6Pane', () => ({
  nativeD6PaneAvailable: false,
  NativeD6PaneView: null,
  NativeD6SurfaceView: null,
  NativeD6GradientView: null,
}));
jest.mock('../native/journeyHoldHaptics', () => ({ startJourneyHoldHaptics: () => () => undefined }));
jest.mock('../utils/haptics', () => ({ lightTap: jest.fn(), selectionTick: jest.fn() }));
jest.mock('../utils/activityLog', () => ({ logError: jest.fn(), logEvent: jest.fn() }));

// eslint-disable-next-line import/first
import { D6HomeChrome } from '../screens/MapScreen/components/D6HomeChrome';
// eslint-disable-next-line import/first
import { ADAPTIVE_CONTROLS_SLOT, computeAdaptiveLayout } from '../utils/adaptiveLayout';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const STOP: Destination = {
  id: 'stop-1',
  title: 'Tokyo Station',
  order: 0,
  day: 1,
  meetAt: new Date(Date.now() + 15 * 60_000).toISOString(),
  coordinates: { latitude: 35.6812, longitude: 139.7671 },
};

const celebration = { value: 0, get: () => 0, set() {} } as never;

function flatStyle(node: ReactTestInstance): Record<string, unknown> {
  return Object.assign({}, ...[node.props.style].flat(Infinity).filter(Boolean));
}

function findAllHost(root: ReactTestInstance, testID: string): ReactTestInstance[] {
  return root.findAll(node => typeof node.type === 'string' && node.props.testID === testID);
}

function findHost(root: ReactTestInstance, testID: string): ReactTestInstance {
  const matches = findAllHost(root, testID);
  if (matches.length !== 1) {
    throw new Error(`Expected 1 host node for testID="${testID}", found ${matches.length}`);
  }
  return matches[0];
}

function setViewport(
  width: number,
  height: number,
  insets: { top: number; right: number; bottom: number; left: number },
) {
  mockWindow.width = width;
  mockWindow.height = height;
  Object.assign(mockInsets, insets);
}

function makeProps(overrides: Partial<React.ComponentProps<typeof D6HomeChrome>> = {}): React.ComponentProps<typeof D6HomeChrome> {
  return {
    zh: false,
    pane: null,
    onPaneChange: jest.fn(),
    stop: STOP,
    phase: 'ready',
    canLead: true,
    travelMode: 'walk',
    distance: 420,
    eta: 300,
    arrived: 0,
    total: 4,
    asked: false,
    busy: false,
    progress: null,
    reduceMotion: true,
    marqueeEnabled: false,
    marqueeSpeed: 30,
    selfEmoji: '🦊',
    selfColor: '#F3C443',
    statusColor: '#4ADE80',
    teamEmoji: '🧭',
    teamColor: '#2F855A',
    commandsPresented: false,
    celebration,
    onAction: jest.fn(),
    onStop: jest.fn(async () => true),
    onProfile: jest.fn(),
    onCommands: jest.fn(),
    onFit: jest.fn(),
    onLocate: jest.fn(),
    onTopHeight: jest.fn(),
    itinerary: React.createElement('View', { testID: 'itinerary-content' }),
    team: React.createElement('View', { testID: 'team-content' }),
    ...overrides,
  };
}

async function renderChrome(overrides: Partial<React.ComponentProps<typeof D6HomeChrome>> = {}) {
  let tree!: ReactTestRenderer;
  const props = makeProps(overrides);
  await act(async () => {
    tree = create(React.createElement(D6HomeChrome, props));
  });
  return { tree, props };
}

describe('D6HomeChrome adaptive layout', () => {
  it('keeps standard compact iPhone layout, grabbers, and bottom team sheet below 600pt', async () => {
    setViewport(390, 852, { top: 59, right: 0, bottom: 34, left: 0 });
    const { tree } = await renderChrome({ pane: 'team' });
    try {
      expect(tree.root.findAllByProps({ testID: 'home-wide-team-pane' })).toHaveLength(0);
      expect(tree.root.findAllByProps({ testID: 'home-wide-itinerary-pane' })).toHaveLength(0);
      expect(tree.root.findAllByProps({ testID: 'home-wide-dock' })).toHaveLength(0);
      expect(tree.root.findAllByProps({ testID: 'home-team-close' })).toHaveLength(0);
      expect(tree.root.findAllByProps({ testID: 'home-itinerary-switch' })).toHaveLength(0);

      expect(findAllHost(tree.root, 'home-itinerary-grabber')).toHaveLength(1);
      const teamToggle = findHost(tree.root, 'home-team-toggle');
      expect(teamToggle.props.accessibilityRole).toBe('adjustable');

      const controls = tree.root.findByProps({ testID: 'home-map-controls' });
      const layout = computeAdaptiveLayout({ width: 390, height: 852, insets: mockInsets });
      expect(flatStyle(controls).bottom).toBe(layout.controlsBottom);
    } finally {
      await act(async () => { tree.unmount(); });
    }
  });

  it('renders tailored wide Gathering Card with chevron, no grabber, icon-only team button, and dock + controls in iPad landscape', async () => {
    setViewport(1366, 1024, { top: 24, right: 0, bottom: 20, left: 0 });
    const onPaneChange = jest.fn();
    const { tree } = await renderChrome({ pane: null, onPaneChange });
    try {
      const layout = computeAdaptiveLayout({ width: 1366, height: 1024, insets: mockInsets });

      // Wide Gathering Card has tailored header, no grabber bar, no morph scaling, and natural collapsed height.
      const wideItineraryPane = findHost(tree.root, 'home-wide-itinerary-pane');
      const paneStyle = flatStyle(wideItineraryPane);
      expect(paneStyle).toMatchObject({
        left: layout.leftEdge,
        top: layout.topEdge,
        width: layout.panelWidth,
      });
      expect(paneStyle.height).toBeUndefined();
      expect(paneStyle.transform).toBeUndefined();
      expect(wideItineraryPane.findAll(node => (node.type as unknown) === 'Glass').length).toBeGreaterThan(0);
      expect(findAllHost(tree.root, 'home-itinerary-grabber')).toHaveLength(0);
      expect(findAllHost(tree.root, 'home-wide-itinerary-divider')).toHaveLength(0);
      expect(findAllHost(tree.root, 'd6-route-viewport')).toHaveLength(0);

      const toggle = findHost(wideItineraryPane, 'home-itinerary-toggle');
      expect(flatStyle(toggle)).toMatchObject({ paddingVertical: 14, paddingHorizontal: 16 });
      const dayPill = findHost(wideItineraryPane, 'home-wide-day-pill');
      expect(dayPill.find(node => (node.type as unknown) === 'Text').props.children).toBe('Day 1');
      const chevronWrap = findHost(wideItineraryPane, 'home-wide-itinerary-chevron');
      expect(chevronWrap.find(node => (node.type as unknown) === 'Icon').props.name).toBe('chevron-down');

      await act(async () => { toggle.props.onPress(); });
      expect(onPaneChange).toHaveBeenCalledWith('itinerary');

      // Header title maxWidth is derived from cardWidth (366), not full screenWidth (1366).
      const titleNode = tree.root.find(node => (node.type as unknown) === 'Text' && node.props.children === 'Tokyo Station');
      const headerMain = titleNode.parent!;
      expect(flatStyle(headerMain).maxWidth).toBe(layout.panelWidth / 2 + 64 - 16 - 1);

      // Top-left icon-only Team switcher button positioned right of the gathering card.
      const teamButton = findHost(tree.root, 'home-team-toggle');
      const teamButtonWrap = teamButton.parent!.parent!;
      expect(flatStyle(teamButtonWrap)).toMatchObject({
        top: layout.topEdge,
        left: layout.leftEdge + layout.panelWidth + layout.switcherGap,
        width: layout.switcherSize,
        height: layout.switcherSize,
      });
      const teamButtonTexts = teamButton.findAll(node => (node.type as unknown) === 'Text').map(node => node.props.children);
      expect(teamButtonTexts).toEqual(['🧭']);

      await act(async () => { teamButton.props.onPress(); });
      expect(onPaneChange).toHaveBeenCalledWith('team');

      // Left-side Team pane is unmounted while closed (zero hidden Glass).
      expect(findAllHost(tree.root, 'home-wide-team-pane')).toHaveLength(0);

      // Bottom-right departure dock shifted left by map controls slot, with no grabber.
      const wideDock = findHost(tree.root, 'home-wide-dock');
      expect(flatStyle(wideDock)).toMatchObject({
        right: layout.rightEdge + ADAPTIVE_CONTROLS_SLOT,
        bottom: layout.bottomEdge,
        width: layout.dockWidth,
      });
      expect(findAllHost(wideDock, 'home-profile')).toHaveLength(1);
      expect(findAllHost(wideDock, 'home-journey-action')).toHaveLength(1);
      expect(findAllHost(wideDock, 'home-commands')).toHaveLength(1);

      // Map controls flush with bottom edge and always visible/interactive on wide.
      const controls = tree.root.findByProps({ testID: 'home-map-controls' });
      expect(controls.props.pointerEvents).toBe('box-none');
      expect(controls.props.accessibilityElementsHidden).toBe(false);
      expect(flatStyle(controls)).toMatchObject({
        right: layout.rightEdge,
        bottom: layout.bottomEdge,
        opacity: 1,
      });

      // Celebration overlay aligns with the left column.
      const celebrationLayer = tree.root.findByProps({ testID: 'home-gathering-celebration' });
      expect(flatStyle(celebrationLayer)).toMatchObject({
        top: layout.topEdge,
        left: layout.leftEdge,
        width: layout.panelWidth,
      });
    } finally {
      await act(async () => { tree.unmount(); });
    }
  });

  it('expands wide Itinerary full-height to leftPanelMaxHeight with chevron-up, hairline divider, and no grabber or morph scaling', async () => {
    setViewport(1366, 1024, { top: 24, right: 0, bottom: 20, left: 0 });
    const onPaneChange = jest.fn();
    const { tree } = await renderChrome({ pane: 'itinerary', onPaneChange });
    try {
      const layout = computeAdaptiveLayout({ width: 1366, height: 1024, insets: mockInsets });
      const wideItineraryPane = findHost(tree.root, 'home-wide-itinerary-pane');
      const paneStyle = flatStyle(wideItineraryPane);
      expect(paneStyle).toMatchObject({
        left: layout.leftEdge,
        top: layout.topEdge,
        width: layout.panelWidth,
        height: layout.leftPanelMaxHeight,
      });
      expect(paneStyle.transform).toBeUndefined();
      expect(findAllHost(tree.root, 'home-itinerary-grabber')).toHaveLength(0);
      expect(findAllHost(wideItineraryPane, 'home-wide-itinerary-divider')).toHaveLength(1);
      expect(findAllHost(wideItineraryPane, 'd6-route-viewport')).toHaveLength(1);

      const chevronWrap = findHost(wideItineraryPane, 'home-wide-itinerary-chevron');
      expect(chevronWrap.find(node => (node.type as unknown) === 'Icon').props.name).toBe('chevron-up');

      const toggle = findHost(wideItineraryPane, 'home-itinerary-toggle');
      await act(async () => { toggle.props.onPress(); });
      expect(onPaneChange).toHaveBeenCalledWith(null);
    } finally {
      await act(async () => { tree.unmount(); });
    }
  });

  it('collapses empty itinerary to top-left calendar button with no morph card and expands full-height with tidy header + close button', async () => {
    setViewport(1366, 1024, { top: 24, right: 0, bottom: 20, left: 0 });
    const onPaneChange = jest.fn();
    const { tree, props } = await renderChrome({ stop: null, pane: null, onPaneChange });
    try {
      const layout = computeAdaptiveLayout({ width: 1366, height: 1024, insets: mockInsets });
      expect(findAllHost(tree.root, 'home-wide-itinerary-pane')).toHaveLength(0);
      expect(findAllHost(tree.root, 'home-itinerary-grabber')).toHaveLength(0);

      const calendarBtn = findHost(tree.root, 'home-itinerary-button');
      expect(flatStyle(calendarBtn.parent!.parent!)).toMatchObject({
        top: layout.topEdge,
        left: layout.leftEdge,
      });

      const teamButton = findHost(tree.root, 'home-team-toggle');
      expect(flatStyle(teamButton.parent!.parent!)).toMatchObject({
        top: layout.topEdge,
        left: layout.leftEdge + layout.switcherSize + layout.switcherGap,
      });

      await act(async () => { calendarBtn.props.onPress(); });
      expect(onPaneChange).toHaveBeenCalledWith('itinerary');

      // Expand empty itinerary full-height on wide: tidy header + close button, no grabber, team button shifts beside panel.
      await act(async () => {
        tree.update(React.createElement(D6HomeChrome, { ...props, stop: null, pane: 'itinerary', zh: true }));
      });
      expect(findAllHost(tree.root, 'home-itinerary-button')).toHaveLength(0);
      expect(findAllHost(tree.root, 'home-itinerary-grabber')).toHaveLength(0);
      const wideItineraryPane = findHost(tree.root, 'home-wide-itinerary-pane');
      expect(flatStyle(wideItineraryPane)).toMatchObject({
        left: layout.leftEdge,
        top: layout.topEdge,
        width: layout.panelWidth,
        height: layout.leftPanelMaxHeight,
      });
      const emptyHeader = findHost(wideItineraryPane, 'home-wide-empty-header');
      expect(emptyHeader.find(node => (node.type as unknown) === 'Text').props.children).toBe('行程');
      expect(findAllHost(wideItineraryPane, 'd6-route-viewport')).toHaveLength(1);

      const closeBtn = findHost(wideItineraryPane, 'home-itinerary-close');
      await act(async () => { closeBtn.props.onPress(); });
      expect(onPaneChange).toHaveBeenCalledWith(null);

      const shiftedTeamBtn = findHost(tree.root, 'home-team-toggle');
      expect(flatStyle(shiftedTeamBtn.parent!.parent!)).toMatchObject({
        top: layout.topEdge,
        left: layout.leftEdge + layout.panelWidth + layout.switcherGap,
      });
    } finally {
      await act(async () => { tree.unmount(); });
    }
  });

  it('expands wide Team full-height with no grabber, unmounts Itinerary completely, and shows Close + Itinerary stack', async () => {
    setViewport(1366, 1024, { top: 24, right: 0, bottom: 20, left: 0 });
    const onPaneChange = jest.fn();
    const splitFooter = React.createElement('View', { testID: 'split-team-bar' });
    const { tree } = await renderChrome({ pane: 'team', onPaneChange, footer: splitFooter });
    try {
      const layout = computeAdaptiveLayout({ width: 1366, height: 1024, insets: mockInsets });

      // Left-side Team page is full height with Glass surface, no grabber, and split-team footer inside its body.
      const wideTeamPane = findHost(tree.root, 'home-wide-team-pane');
      expect(flatStyle(wideTeamPane)).toMatchObject({
        left: layout.leftEdge,
        top: layout.topEdge,
        width: layout.panelWidth,
        height: layout.leftPanelMaxHeight,
      });
      expect(wideTeamPane.findAll(node => (node.type as unknown) === 'Glass').length).toBeGreaterThan(0);
      expect(findAllHost(tree.root, 'home-wide-team-grabber')).toHaveLength(0);
      expect(findAllHost(wideTeamPane, 'd6-team-viewport')).toHaveLength(1);
      expect(findAllHost(wideTeamPane, 'split-team-bar')).toHaveLength(1);

      // Itinerary is completely unmounted while Team is open (zero overlap, zero hidden Glass).
      expect(findAllHost(tree.root, 'home-wide-itinerary-pane')).toHaveLength(0);
      expect(findAllHost(tree.root, 'home-itinerary-button')).toHaveLength(0);
      expect(findAllHost(tree.root, 'd6-route-viewport')).toHaveLength(0);

      // Top-left switcher shows vertical Close + Itinerary stack, and not home-team-toggle.
      expect(findAllHost(tree.root, 'home-team-toggle')).toHaveLength(0);
      const closeBtn = findHost(tree.root, 'home-team-close');
      const itinerarySwitch = findHost(tree.root, 'home-itinerary-switch');
      expect(flatStyle(closeBtn.parent!.parent!)).toMatchObject({
        top: layout.topEdge,
        left: layout.leftEdge + layout.panelWidth + layout.switcherGap,
        gap: layout.switcherGap,
      });

      await act(async () => { closeBtn.props.onPress(); });
      expect(onPaneChange).toHaveBeenCalledWith(null);

      await act(async () => { itinerarySwitch.props.onPress(); });
      expect(onPaneChange).toHaveBeenCalledWith('itinerary');

      // Map controls remain visible & bottom-aligned while Team page is open.
      const controls = tree.root.findByProps({ testID: 'home-map-controls' });
      expect(controls.props.pointerEvents).toBe('box-none');
      expect(flatStyle(controls).opacity).toBe(1);
    } finally {
      await act(async () => { tree.unmount(); });
    }
  });

  it('aligns floating selection actions to the bottom-right dock footprint on wide screens', async () => {
    setViewport(951, 669, { top: 20, right: 0, bottom: 16, left: 0 });
    const actions = React.createElement('View', { testID: 'wide-selection-actions' });
    const { tree } = await renderChrome({ pane: 'itinerary', floatingActions: actions });
    try {
      const layout = computeAdaptiveLayout({ width: 951, height: 669, insets: mockInsets });
      const selectionNode = tree.root.findByProps({ testID: 'wide-selection-actions' });
      expect(flatStyle(selectionNode.parent!)).toMatchObject({
        right: layout.dockRight,
        width: layout.dockWidth,
        bottom: layout.bottomEdge,
      });
    } finally {
      await act(async () => { tree.unmount(); });
    }
  });

  it('tightens dock padding and keeps controls clear in narrow low-height Stage Manager windows', async () => {
    setViewport(640, 440, { top: 28, right: 0, bottom: 0, left: 0 });
    const { tree } = await renderChrome({ pane: null });
    try {
      const layout = computeAdaptiveLayout({ width: 640, height: 440, insets: mockInsets });
      expect(layout.wide).toBe(true);
      expect(layout.lowHeight).toBe(true);

      const wideDock = tree.root.findByProps({ testID: 'home-wide-dock' });
      expect(flatStyle(wideDock).paddingVertical).toBe(7);
      expect(flatStyle(wideDock).width).toBe(layout.dockWidth);

      const teamButtonWrap = findHost(tree.root, 'home-team-toggle').parent!.parent!;
      const left = flatStyle(teamButtonWrap).left as number;
      expect(left + layout.switcherSize).toBeLessThan(640 - layout.rightEdge);
    } finally {
      await act(async () => { tree.unmount(); });
    }
  });

  it('transitions cleanly across Stage Manager wide <-> compact window resizes', async () => {
    setViewport(1366, 1024, { top: 24, right: 0, bottom: 20, left: 0 });
    const { tree, props } = await renderChrome({ pane: 'team' });
    try {
      expect(tree.root.findAllByProps({ testID: 'home-wide-team-pane' })).toHaveLength(1);
      expect(tree.root.findAllByProps({ testID: 'home-wide-dock' })).toHaveLength(1);

      // Resize down below 600pt (compact)
      setViewport(390, 852, { top: 59, right: 0, bottom: 34, left: 0 });
      await act(async () => {
        tree.update(React.createElement(D6HomeChrome, { ...props, pane: 'team' }));
      });
      expect(tree.root.findAllByProps({ testID: 'home-wide-team-pane' })).toHaveLength(0);
      expect(tree.root.findAllByProps({ testID: 'home-wide-dock' })).toHaveLength(0);
      expect(tree.root.findAllByProps({ testID: 'd6-team-viewport' })).toHaveLength(1);

      // Resize back up to Duo unfolded (951x669)
      setViewport(951, 669, { top: 20, right: 0, bottom: 16, left: 0 });
      await act(async () => {
        tree.update(React.createElement(D6HomeChrome, { ...props, pane: 'team' }));
      });
      expect(findAllHost(tree.root, 'home-wide-team-pane')).toHaveLength(1);
      expect(findAllHost(tree.root, 'home-wide-dock')).toHaveLength(1);
      expect(findAllHost(tree.root, 'home-team-close')).toHaveLength(1);
    } finally {
      await act(async () => { tree.unmount(); });
    }
  });
});
