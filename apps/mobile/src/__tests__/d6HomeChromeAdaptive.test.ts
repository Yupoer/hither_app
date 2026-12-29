import React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import type { Destination } from '../types';

const mockWindow = { width: 1366, height: 1024, fontScale: 1 };
const mockInsets = { top: 24, right: 0, bottom: 20, left: 0 };
const mockReactions = new Set<() => void>();
type PanCallbacks = {
  onTouchesDown?: () => void;
  onStart?: () => void;
  onUpdate?: (event: { translationY: number }) => void;
  onEnd?: (event: { translationY: number; velocityY: number }) => void;
  onFinalize?: () => void;
};
const mockPanGestures: PanCallbacks[] = [];

jest.mock('../state/PreferencesContext', () => {
  const { themes } = jest.requireActual<typeof import('../theme')>('../theme');
  return {
    useTheme: () => ({ colors: themes.night, themeName: 'night' }),
    usePreferences: () => ({ textScale: 1 }),
  };
});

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
    LayoutAnimationConfig: ({ children }: { children: unknown }) => children,
    LinearTransition: transition,
    ReduceMotion: { System: 'system' },
    runOnJS: (callback: () => void) => callback,
    runOnUI: (callback: () => void) => callback,
    cancelAnimation: () => undefined,
    dispatchCommand: () => undefined,
    scrollTo: () => undefined,
    withTiming: (value: number, config?: { duration?: number }, callback?: (finished?: boolean) => void) => {
      if (callback) setTimeout(() => callback(true), config?.duration ?? 0);
      return value;
    },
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
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  function builder(callbacks?: PanCallbacks) {
    const chain: Record<string, unknown> = new Proxy({}, {
      get: (_target, prop: string) => (...args: unknown[]) => {
        if (callbacks && typeof args[0] === 'function' && prop.startsWith('on')) {
          (callbacks as Record<string, unknown>)[prop] = args[0];
        }
        return chain;
      },
    });
    return chain;
  }
  return {
    GestureDetector: ({ children, gesture }: { children?: React.ReactNode; gesture?: unknown }) =>
      createElement('GestureDetector', { gesture }, children),
    GestureHandlerRootView: 'GestureHandlerRootView',
    Gesture: {
      Pan: () => {
        const callbacks: PanCallbacks = {};
        mockPanGestures.push(callbacks);
        return builder(callbacks);
      },
      Native: () => builder(),
      Tap: () => builder(),
    },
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
jest.mock('../components/JourneyProgressFill', () => 'JourneyProgressFill');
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
import { D6PaneInteractionContext } from '../screens/MapScreen/components/D6PaneInteraction';
// eslint-disable-next-line import/first
import { cardMorphFrame } from '../screens/MapScreen/components/d6CardMorph';
// eslint-disable-next-line import/first
import { D6_SURFACE_SOLID_COLOR, MAP_GATHERING_CORNER_RADIUS } from '../components/mapSheetChrome';
// eslint-disable-next-line import/first
import { updateRuntimePowerState } from '../state/runtimePowerState';
// eslint-disable-next-line import/first
import {
  ADAPTIVE_COMPACT_MAX_WIDTH,
  ADAPTIVE_CONTROLS_SLOT,
  ADAPTIVE_CONTROLS_WIDTH,
  ADAPTIVE_LOW_BUTTON_SIZE,
  ADAPTIVE_LOW_BUTTONS_GAP,
  ADAPTIVE_WIDE_BUTTON_INNER_GAP,
  ADAPTIVE_WIDE_BUTTON_SIZE,
  computeAdaptiveLayout,
} from '../utils/adaptiveLayout';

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

function expectZeroShadow(node: ReactTestInstance) {
  const style = flatStyle(node);
  expect(style.boxShadow).toBeUndefined();
  expect(style.shadowColor).toBeUndefined();
  expect(style.shadowOffset).toBeUndefined();
  expect(style.shadowOpacity ?? 0).toBe(0);
  expect(style.shadowRadius ?? 0).toBe(0);
  expect(style.elevation ?? 0).toBe(0);
}

function translateYOf(node: ReactTestInstance): number {
  const transform = flatStyle(node).transform as Record<string, number>[] | undefined;
  const entry = transform?.find(item => typeof item.translateY === 'number');
  return entry?.translateY ?? 0;
}

function translateXOf(node: ReactTestInstance): number {
  const transform = flatStyle(node).transform as Record<string, number>[] | undefined;
  const entry = transform?.find(item => typeof item.translateX === 'number');
  return entry?.translateX ?? 0;
}

function scaleOf(node: ReactTestInstance): number {
  const transform = flatStyle(node).transform as Record<string, number>[] | undefined;
  const entry = transform?.find(item => typeof item.scale === 'number');
  return entry?.scale ?? 1;
}

function iconPropsOf(node: ReactTestInstance): Record<string, unknown> {
  return node.find(child => (child.type as unknown) === 'Icon').props;
}

describe('D6HomeChrome adaptive layout', () => {
  beforeEach(() => {
    mockPanGestures.length = 0;
    updateRuntimePowerState({ thermalState: 'nominal', lowPowerMode: false });
  });

  it('keeps standard compact iPhone layout and reciprocally slides top card and bottom departure bar', async () => {
    setViewport(390, 852, { top: 59, right: 0, bottom: 34, left: 0 });
    const { tree, props } = await renderChrome({ pane: null });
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

      // At rest, both top gathering card and bottom departure bar sit at translateY 0 and accept touches.
      const topContainerRest = findHost(tree.root, 'home-compact-top-container');
      const islandContainerRest = findHost(tree.root, 'home-compact-island-container');
      expect(translateYOf(topContainerRest)).toBe(0);
      expect(topContainerRest.props.pointerEvents).toBe('box-none');
      expect(translateYOf(islandContainerRest)).toBe(0);
      expect(islandContainerRest.props.pointerEvents).toBe('box-none');

      // Opening bottom Team sheet slides top gathering card UP off-screen and disables its touches.
      await act(async () => {
        tree.update(React.createElement(D6HomeChrome, { ...props, pane: 'team' }));
      });
      const topContainerHidden = findHost(tree.root, 'home-compact-top-container');
      expect(translateYOf(topContainerHidden)).toBeLessThan(-(layout.topEdge + 80));
      expect(topContainerHidden.props.pointerEvents).toBe('none');

      // Closing Team sheet slides top gathering card smoothly back to 0 and restores touches.
      await act(async () => {
        tree.update(React.createElement(D6HomeChrome, { ...props, pane: null }));
      });
      const topContainerRestored = findHost(tree.root, 'home-compact-top-container');
      expect(translateYOf(topContainerRestored)).toBe(0);
      expect(topContainerRestored.props.pointerEvents).toBe('box-none');

      // Opening a short Itinerary sheet (<= 50% of screen height) keeps the bottom Departure Bar visible and interactive.
      await act(async () => {
        tree.update(React.createElement(D6HomeChrome, { ...props, pane: 'itinerary' }));
      });
      const islandContainerShort = findHost(tree.root, 'home-compact-island-container');
      expect(translateYOf(islandContainerShort)).toBe(0);
      expect(islandContainerShort.props.pointerEvents).toBe('box-none');

      // Expanding a tall Itinerary sheet (> 50% of screen height) slides the bottom Departure Bar off-screen and disables touches.
      let reportItineraryHeight: ((part: { leading?: number; content?: number }) => void) | undefined;
      function TallItinerary() {
        const interaction = React.useContext(D6PaneInteractionContext);
        reportItineraryHeight = interaction?.reportContent;
        return React.createElement('View', { testID: 'itinerary-content' });
      }
      await act(async () => {
        tree.update(React.createElement(D6HomeChrome, { ...props, pane: null, itinerary: React.createElement(TallItinerary) }));
      });
      await act(async () => {
        reportItineraryHeight?.({ leading: 68, content: 600 });
      });
      await act(async () => {
        tree.update(React.createElement(D6HomeChrome, { ...props, pane: 'itinerary', itinerary: React.createElement(TallItinerary) }));
      });
      const islandContainerHidden = findHost(tree.root, 'home-compact-island-container');
      expect(translateYOf(islandContainerHidden)).toBeGreaterThan(80);
      expect(islandContainerHidden.props.pointerEvents).toBe('none');

      // Closing Itinerary sheet slides bottom Departure Bar smoothly back to 0 and restores touches.
      await act(async () => {
        tree.update(React.createElement(D6HomeChrome, { ...props, pane: null, itinerary: React.createElement(TallItinerary) }));
      });
      const islandContainerRestored = findHost(tree.root, 'home-compact-island-container');
      expect(translateYOf(islandContainerRestored)).toBe(0);
      expect(islandContainerRestored.props.pointerEvents).toBe('box-none');
    } finally {
      await act(async () => { tree.unmount(); });
    }
  });

  it('keeps iPad left itinerary always expanded full-height with bottom-right pane buttons above recenter controls and people icon', async () => {
    setViewport(1366, 1024, { top: 24, right: 0, bottom: 20, left: 0 });
    const onPaneChange = jest.fn();
    const { tree } = await renderChrome({ pane: null, onPaneChange });
    try {
      const layout = computeAdaptiveLayout({ width: 1366, height: 1024, insets: mockInsets });
      expect(layout.tier).toBe('ipad');
      expect(layout.alwaysExpandedItinerary).toBe(true);

      // Always expanded full-height on iPad whenever a stop exists, with no chevron, toggle, or grabber.
      const wideItineraryPane = findHost(tree.root, 'home-wide-itinerary-pane');
      const paneStyle = flatStyle(wideItineraryPane);
      expect(paneStyle).toMatchObject({
        left: layout.leftEdge,
        top: layout.topEdge,
        width: layout.panelWidth,
        height: layout.leftPanelMaxHeight,
      });
      expect(paneStyle.opacity ?? 1).toBe(1);
      expect(wideItineraryPane.findAll(node => (node.type as unknown) === 'Glass').length).toBeGreaterThan(0);
      expect(findAllHost(tree.root, 'home-wide-itinerary-chevron')).toHaveLength(0);
      expect(findAllHost(tree.root, 'home-itinerary-toggle')).toHaveLength(0);
      expect(findAllHost(tree.root, 'home-itinerary-grabber')).toHaveLength(0);
      expect(findAllHost(tree.root, 'home-team-close')).toHaveLength(0);
      expect(findAllHost(tree.root, 'home-itinerary-switch')).toHaveLength(0);
      expect(findAllHost(wideItineraryPane, 'home-wide-itinerary-divider')).toHaveLength(1);
      expect(findAllHost(wideItineraryPane, 'd6-route-viewport')).toHaveLength(1);

      const dayPill = findHost(wideItineraryPane, 'home-wide-day-pill');
      expect(dayPill.find(node => (node.type as unknown) === 'Text').props.children).toBe('Day 1');

      // Header title maxWidth is derived from panelWidth (366), not full screenWidth (1366).
      const titleNode = tree.root.find(node => (node.type as unknown) === 'Text' && node.props.children === 'Tokyo Station');
      const headerMain = titleNode.parent!;
      expect(flatStyle(headerMain).maxWidth).toBe(layout.panelWidth / 2 + 64 - 16 - 1);

      // Bottom-right vertical pane button stack positioned directly above MapRecenterControl.
      const paneButtons = findHost(tree.root, 'home-wide-pane-buttons');
      expectZeroShadow(paneButtons);
      expect(flatStyle(paneButtons)).toMatchObject({
        right: layout.rightEdge,
        bottom: layout.widePaneButtonsBottom,
        width: ADAPTIVE_CONTROLS_WIDTH,
        gap: ADAPTIVE_WIDE_BUTTON_INNER_GAP,
      });

      const itineraryBtn = findHost(paneButtons, 'home-itinerary-button');
      expectZeroShadow(itineraryBtn);
      expect(flatStyle(itineraryBtn)).toMatchObject({
        width: ADAPTIVE_WIDE_BUTTON_SIZE,
        height: ADAPTIVE_WIDE_BUTTON_SIZE,
        borderRadius: ADAPTIVE_WIDE_BUTTON_SIZE / 2,
      });
      expect(iconPropsOf(itineraryBtn)).toMatchObject({ name: 'calendar', size: 21, color: '#fff' });
      expect(findAllHost(itineraryBtn, 'home-itinerary-button-active')).toHaveLength(1);

      const teamButton = findHost(paneButtons, 'home-team-toggle');
      expectZeroShadow(teamButton);
      expect(flatStyle(teamButton)).toMatchObject({
        width: ADAPTIVE_WIDE_BUTTON_SIZE,
        height: ADAPTIVE_WIDE_BUTTON_SIZE,
        borderRadius: ADAPTIVE_WIDE_BUTTON_SIZE / 2,
      });
      expect(iconPropsOf(teamButton)).toMatchObject({ name: 'people-outline', size: 21, color: '#fff' });
      expect(teamButton.findAll(node => (node.type as unknown) === 'Text')).toHaveLength(0);
      expect(findAllHost(teamButton, 'home-team-toggle-active')).toHaveLength(0);

      await act(async () => { itineraryBtn.props.onPress(); });
      expect(onPaneChange).toHaveBeenCalledWith('itinerary');

      await act(async () => { teamButton.props.onPress(); });
      expect(onPaneChange).toHaveBeenCalledWith('team');

      // Left-side Team pane is unmounted while closed.
      expect(findAllHost(tree.root, 'home-wide-team-pane')).toHaveLength(0);

      // Bottom-right departure dock shifted left by map controls slot.
      const wideDock = findHost(tree.root, 'home-wide-dock');
      expect(flatStyle(wideDock)).toMatchObject({
        right: layout.rightEdge + ADAPTIVE_CONTROLS_SLOT,
        bottom: layout.bottomEdge,
        width: layout.dockWidth,
      });
      expect(findAllHost(wideDock, 'home-profile')).toHaveLength(1);
      expect(flatStyle(findHost(wideDock, 'home-profile'))).toMatchObject({
        width: 50,
        height: 50,
        borderWidth: 2.5,
        padding: 2.5,
        backgroundColor: '#14191B',
      });
      expect(flatStyle(findHost(wideDock, 'home-profile-disc'))).toMatchObject({
        flex: 1,
        width: '100%',
        borderRadius: 999,
      });
      expect(findAllHost(wideDock, 'home-journey-action')).toHaveLength(1);
      expect(findAllHost(wideDock, 'home-commands')).toHaveLength(1);

      // Map controls flush with bottom edge and always visible/interactive on wide.
      const controls = tree.root.findByProps({ testID: 'home-map-controls' });
      expect(controls.props.pointerEvents).toBe('box-none');
      expect(tree.root.findByProps({ testID: 'home-wide-right-controls' }).props.accessibilityElementsHidden).toBe(false);
      expect(flatStyle(controls)).toMatchObject({
        right: layout.rightEdge,
        bottom: layout.bottomEdge,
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

  it.each([
    { name: 'serious thermal state', power: { thermalState: 'serious', lowPowerMode: false } },
    { name: 'critical thermal state', power: { thermalState: 'critical', lowPowerMode: false } },
    { name: 'Low Power Mode', power: { thermalState: 'nominal', lowPowerMode: true } },
  ])('keeps pane liquid glass under $name', async ({ power }) => {
    setViewport(1366, 1024, { top: 24, right: 0, bottom: 20, left: 0 });
    const { tree } = await renderChrome({ pane: null });
    const solidSurfaces = (pane: ReactTestInstance) => pane.findAll(node => (node.type as unknown) === 'View'
      && flatStyle(node).backgroundColor === D6_SURFACE_SOLID_COLOR);
    try {
      const pane = () => findHost(tree.root, 'home-wide-itinerary-pane');
      const glassCount = pane().findAll(node => (node.type as unknown) === 'Glass').length;
      expect(glassCount).toBeGreaterThan(0);
      await act(async () => { updateRuntimePowerState(power); });
      expect(pane().findAll(node => (node.type as unknown) === 'Glass')).toHaveLength(glassCount);
      expect(solidSurfaces(pane())).toHaveLength(0);
      expect(findAllHost(tree.root, 'd6-route-viewport')).toHaveLength(1);
    } finally {
      await act(async () => { tree.unmount(); });
    }
  });

  it('glides empty Itinerary in from top-left and collapses via top-left cardMorphFrame without hiding bottom-right button', async () => {
    jest.useFakeTimers();
    try {
      for (const viewport of [
        { name: 'iPad', width: 1366, height: 1024, insets: { top: 24, right: 0, bottom: 20, left: 0 } },
        { name: 'Duo', width: 951, height: 669, insets: { top: 20, right: 0, bottom: 16, left: 0 } },
      ]) {
        setViewport(viewport.width, viewport.height, viewport.insets);
        const onPaneChange = jest.fn();
        const { tree, props } = await renderChrome({ stop: null, pane: null, reduceMotion: false, onPaneChange });
        try {
          const layout = computeAdaptiveLayout({ width: viewport.width, height: viewport.height, insets: viewport.insets });
          expect(findAllHost(tree.root, 'home-wide-itinerary-pane')).toHaveLength(0);
          expect(findAllHost(tree.root, 'home-itinerary-grabber')).toHaveLength(0);

          const paneButtons = findHost(tree.root, 'home-wide-pane-buttons');
          expect(flatStyle(paneButtons)).toMatchObject({
            right: layout.rightEdge,
            bottom: layout.widePaneButtonsBottom,
          });
          const calendarBtn = findHost(paneButtons, 'home-itinerary-button');
          const teamBtn = findHost(paneButtons, 'home-team-toggle');
          expectZeroShadow(calendarBtn);
          expectZeroShadow(teamBtn);
          expect(iconPropsOf(calendarBtn)).toMatchObject({ name: 'calendar-outline', size: 21 });
          expect(iconPropsOf(teamBtn)).toMatchObject({ name: 'people-outline', size: 21 });

          await act(async () => { calendarBtn.props.onPress(); });
          expect(onPaneChange).toHaveBeenCalledWith('itinerary');

          // Opening from empty emerges from left/top-left (-64, -14, scale 0.9), never flying from bottom-right button.
          await act(async () => {
            tree.update(React.createElement(D6HomeChrome, { ...props, stop: null, pane: 'itinerary', reduceMotion: false, zh: true }));
          });
          const glidingOpen = findHost(tree.root, 'home-wide-itinerary-pane');
          expect(flatStyle(glidingOpen).opacity ?? 1).toBe(1);
          expect(translateXOf(glidingOpen)).toBe(-64);
          expect(translateYOf(glidingOpen)).toBe(-14);
          expect(scaleOf(glidingOpen)).toBeCloseTo(0.9, 4);
          expect(findAllHost(glidingOpen, 'home-wide-morph-icon')).toHaveLength(0);
          expect(flatStyle(findHost(tree.root, 'home-itinerary-button')).opacity).toBeUndefined();

          // After paint frame + 420ms glide, pane rests full-height and bottom-right button shows active state.
          await act(async () => { jest.advanceTimersByTime(16); });
          await act(async () => { jest.advanceTimersByTime(430); });
          const settledPane = findHost(tree.root, 'home-wide-itinerary-pane');
          expect(flatStyle(settledPane)).toMatchObject({
            left: layout.leftEdge,
            top: layout.topEdge,
            width: layout.panelWidth,
            height: layout.leftPanelMaxHeight,
          });
          expect(translateXOf(settledPane)).toBe(0);
          expect(translateYOf(settledPane)).toBe(0);
          expect(scaleOf(settledPane)).toBe(1);
          const emptyHeader = findHost(settledPane, 'home-wide-empty-header');
          expect(emptyHeader.find(node => (node.type as unknown) === 'Text').props.children).toBe('行程');
          expect(iconPropsOf(findHost(tree.root, 'home-itinerary-button'))).toMatchObject({ name: 'calendar', size: 21 });
          expect(findAllHost(tree.root, 'home-itinerary-button-active')).toHaveLength(1);

          // Tapping bottom-right Itinerary button while open requests collapse.
          await act(async () => { findHost(tree.root, 'home-itinerary-button').props.onPress(); });
          expect(onPaneChange).toHaveBeenCalledWith(null);

          // Collapse morph keeps card mounted with pointerEvents="none", reveals calendar icon,
          // anchors to top-left corner, and never hides bottom-right Itinerary button.
          await act(async () => {
            tree.update(React.createElement(D6HomeChrome, { ...props, stop: null, pane: null, reduceMotion: false, zh: true }));
          });
          const morphingClose = findHost(tree.root, 'home-wide-itinerary-pane');
          expect(morphingClose.props.pointerEvents).toBe('none');
          expect(findAllHost(morphingClose, 'home-wide-morph-icon')).toHaveLength(1);
          expect(flatStyle(findHost(tree.root, 'home-itinerary-button')).opacity).toBeUndefined();

          // Advance paint frame so collapse progress runs to 0; trigger re-render to read updated animated style at top-left anchor.
          await act(async () => { jest.advanceTimersByTime(16); });
          await act(async () => {
            tree.update(React.createElement(D6HomeChrome, { ...props, stop: null, pane: null, reduceMotion: false, zh: true, distance: 1 }));
          });
          const collapsingEnd = findHost(tree.root, 'home-wide-itinerary-pane');
          const expectedFrame0 = cardMorphFrame({
            progress: 0,
            height: layout.leftPanelMaxHeight,
            span: layout.leftPanelMaxHeight,
            width: layout.panelWidth,
            button: layout.widePaneButtonSize,
            radius: MAP_GATHERING_CORNER_RADIUS,
          });
          const topLeftAnchorX = layout.leftEdge + layout.widePaneButtonSize / 2;
          const topLeftAnchorY = layout.topEdge + layout.widePaneButtonSize / 2;
          const panelCenterX = layout.leftEdge + layout.panelWidth / 2;
          expect(flatStyle(collapsingEnd).height).toBeCloseTo(expectedFrame0.height, 2);
          expect(flatStyle(collapsingEnd).borderRadius).toBeCloseTo(expectedFrame0.radius, 2);
          expect(scaleOf(collapsingEnd)).toBeCloseTo(expectedFrame0.scale, 4);
          expect(translateXOf(collapsingEnd)).toBeCloseTo(topLeftAnchorX - panelCenterX, 2);
          expect(translateYOf(collapsingEnd)).toBeCloseTo(topLeftAnchorY - (layout.topEdge + expectedFrame0.height / 2), 2);
          expect(flatStyle(collapsingEnd).opacity).toBe(0);

          // After morph collapse completes (330ms after paint), card unmounts cleanly.
          await act(async () => { jest.advanceTimersByTime(330); });
          expect(findAllHost(tree.root, 'home-wide-itinerary-pane')).toHaveLength(0);
          expect(iconPropsOf(findHost(tree.root, 'home-itinerary-button'))).toMatchObject({ name: 'calendar-outline', size: 21 });
        } finally {
          await act(async () => { tree.unmount(); });
        }
      }
    } finally {
      jest.useRealTimers();
    }
  });

  it('runs paint-synchronized two-phase deck-swap (150ms + 300ms tuck) between Itinerary and Team in both directions', async () => {
    jest.useFakeTimers();
    setViewport(1366, 1024, { top: 24, right: 0, bottom: 20, left: 0 });
    const onPaneChange = jest.fn();
    const splitFooter = React.createElement('View', { testID: 'split-team-bar' });
    const { tree, props } = await renderChrome({ pane: null, reduceMotion: false, onPaneChange, footer: splitFooter });
    try {
      const layout = computeAdaptiveLayout({ width: 1366, height: 1024, insets: mockInsets });

      // Before first paint frame: outgoing stays rock-steady on top (zIndex 4, tx 0, scale 1) while incoming commits underneath (zIndex 2, -16, 18, 0.92).
      await act(async () => {
        tree.update(React.createElement(D6HomeChrome, { ...props, pane: 'team', reduceMotion: false }));
      });
      const exitingItinerary = findHost(tree.root, 'home-wide-swap-exiting');
      expect(exitingItinerary.props.pointerEvents).toBe('none');
      expect(flatStyle(exitingItinerary).zIndex).toBe(4);
      expect(translateXOf(exitingItinerary)).toBe(0);
      expect(scaleOf(exitingItinerary)).toBe(1);

      const wideTeamPane = findHost(tree.root, 'home-wide-team-pane');
      const teamPhase1Style = flatStyle(wideTeamPane);
      expect(teamPhase1Style).toMatchObject({
        left: layout.leftEdge,
        top: layout.topEdge,
        width: layout.panelWidth,
        height: layout.leftPanelMaxHeight,
        zIndex: 2,
      });
      expect(teamPhase1Style.opacity).toBeUndefined();
      expect(translateXOf(wideTeamPane)).toBe(-16);
      expect(translateYOf(wideTeamPane)).toBe(18);
      expect(scaleOf(wideTeamPane)).toBeCloseTo(0.92, 4);
      expect(wideTeamPane.findAll(node => (node.type as unknown) === 'Glass').length).toBeGreaterThan(0);
      expect(findAllHost(wideTeamPane, 'd6-team-viewport')).toHaveLength(1);
      expect(findAllHost(wideTeamPane, 'split-team-bar')).toHaveLength(1);
      expect(findAllHost(tree.root, 'home-wide-itinerary-pane')).toHaveLength(0);

      // Paint frame starts Phase 1; still Phase 1 at 140ms.
      await act(async () => { jest.advanceTimersByTime(0); });
      await act(async () => { jest.advanceTimersByTime(140); });
      expect(flatStyle(findHost(tree.root, 'home-wide-team-pane')).zIndex).toBe(2);
      expect(flatStyle(findHost(tree.root, 'home-wide-swap-exiting')).zIndex).toBe(4);

      // Phase 2 (150ms after paint): z-order flips — incoming Team jumps to zIndex 4, outgoing drops to zIndex 1.
      await act(async () => { jest.advanceTimersByTime(10); });
      expect(flatStyle(findHost(tree.root, 'home-wide-team-pane')).zIndex).toBe(4);
      expect(flatStyle(findHost(tree.root, 'home-wide-swap-exiting')).zIndex).toBe(1);

      // Phase 2 tucks the outgoing pane under the incoming one: still mounted halfway through the 300ms tuck.
      await act(async () => { jest.advanceTimersByTime(150); });
      expect(findAllHost(tree.root, 'home-wide-swap-exiting')).toHaveLength(1);
      // 450ms from paint: exiting layer unmounts cleanly.
      await act(async () => { jest.advanceTimersByTime(160); });
      expect(findAllHost(tree.root, 'home-wide-swap-exiting')).toHaveLength(0);

      // Bottom-right Team button shows active people icon; Itinerary button shows inactive calendar-outline.
      const teamBtn = findHost(tree.root, 'home-team-toggle');
      const itineraryBtn = findHost(tree.root, 'home-itinerary-button');
      expect(iconPropsOf(teamBtn)).toMatchObject({ name: 'people', size: 21 });
      expect(findAllHost(teamBtn, 'home-team-toggle-active')).toHaveLength(1);
      expect(iconPropsOf(itineraryBtn)).toMatchObject({ name: 'calendar-outline', size: 21 });
      expect(findAllHost(itineraryBtn, 'home-itinerary-button-active')).toHaveLength(0);

      await act(async () => { teamBtn.props.onPress(); });
      expect(onPaneChange).toHaveBeenCalledWith(null);

      await act(async () => { itineraryBtn.props.onPress(); });
      expect(onPaneChange).toHaveBeenCalledWith('itinerary');

      // Reverse swap (Team -> Itinerary): outgoing Team on top (zIndex 4), incoming Itinerary underneath (zIndex 2, opaque).
      await act(async () => {
        tree.update(React.createElement(D6HomeChrome, { ...props, pane: null, reduceMotion: false }));
      });
      expect(flatStyle(findHost(tree.root, 'home-wide-swap-exiting')).zIndex).toBe(4);
      const returnedItinerary = findHost(tree.root, 'home-wide-itinerary-pane');
      expect(flatStyle(returnedItinerary).zIndex).toBe(2);
      expect(flatStyle(returnedItinerary).height).toBe(layout.leftPanelMaxHeight);
      expect(flatStyle(returnedItinerary).opacity ?? 1).toBe(1);

      await act(async () => { jest.advanceTimersByTime(0); });
      await act(async () => { jest.advanceTimersByTime(150); });
      expect(flatStyle(findHost(tree.root, 'home-wide-itinerary-pane')).zIndex).toBe(4);
      expect(flatStyle(findHost(tree.root, 'home-wide-swap-exiting')).zIndex).toBe(1);

      await act(async () => { jest.advanceTimersByTime(310); });
      expect(findAllHost(tree.root, 'home-wide-swap-exiting')).toHaveLength(0);
    } finally {
      await act(async () => { tree.unmount(); });
      jest.useRealTimers();
    }
  });

  it('guarantees first-time swap when switching from empty Itinerary to Team and back', async () => {
    jest.useFakeTimers();
    setViewport(1366, 1024, { top: 24, right: 0, bottom: 20, left: 0 });
    const { tree, props } = await renderChrome({ stop: null, pane: null, reduceMotion: false });
    try {
      // First open empty Itinerary from empty -> left/top-left glide.
      await act(async () => {
        tree.update(React.createElement(D6HomeChrome, { ...props, stop: null, pane: 'itinerary', reduceMotion: false }));
      });
      expect(findAllHost(tree.root, 'home-wide-swap-exiting')).toHaveLength(0);
      await act(async () => { jest.advanceTimersByTime(0); });
      await act(async () => { jest.advanceTimersByTime(430); });

      // Now tap Team for the very first time while empty Itinerary is open -> MUST swap!
      await act(async () => {
        tree.update(React.createElement(D6HomeChrome, { ...props, stop: null, pane: 'team', reduceMotion: false }));
      });
      const exitingEmptyItinerary = findHost(tree.root, 'home-wide-swap-exiting');
      expect(flatStyle(exitingEmptyItinerary).zIndex).toBe(4);
      expect(translateXOf(exitingEmptyItinerary)).toBe(0);
      const firstTimeTeam = findHost(tree.root, 'home-wide-team-pane');
      expect(flatStyle(firstTimeTeam).zIndex).toBe(2);
      expect(translateXOf(firstTimeTeam)).toBe(-16);
      expect(translateYOf(firstTimeTeam)).toBe(18);
      expect(scaleOf(firstTimeTeam)).toBeCloseTo(0.92, 4);

      await act(async () => { jest.advanceTimersByTime(0); });
      await act(async () => { jest.advanceTimersByTime(150); });
      expect(flatStyle(findHost(tree.root, 'home-wide-team-pane')).zIndex).toBe(4);
      expect(flatStyle(findHost(tree.root, 'home-wide-swap-exiting')).zIndex).toBe(1);
      await act(async () => { jest.advanceTimersByTime(310); });
      expect(findAllHost(tree.root, 'home-wide-swap-exiting')).toHaveLength(0);

      // Switching back from Team to empty Itinerary also swaps.
      await act(async () => {
        tree.update(React.createElement(D6HomeChrome, { ...props, stop: null, pane: 'itinerary', reduceMotion: false }));
      });
      expect(flatStyle(findHost(tree.root, 'home-wide-swap-exiting')).zIndex).toBe(4);
      expect(flatStyle(findHost(tree.root, 'home-wide-itinerary-pane')).zIndex).toBe(2);
      await act(async () => { jest.advanceTimersByTime(0); });
      await act(async () => { jest.advanceTimersByTime(150); });
      expect(flatStyle(findHost(tree.root, 'home-wide-itinerary-pane')).zIndex).toBe(4);
      expect(flatStyle(findHost(tree.root, 'home-wide-swap-exiting')).zIndex).toBe(1);
      await act(async () => { jest.advanceTimersByTime(310); });
      expect(findAllHost(tree.root, 'home-wide-swap-exiting')).toHaveLength(0);
    } finally {
      await act(async () => { tree.unmount(); });
      jest.useRealTimers();
    }
  });

  it('swaps collapsed Duo Gathering Card out when opening Team', async () => {
    jest.useFakeTimers();
    setViewport(951, 669, { top: 20, right: 0, bottom: 16, left: 0 });
    const { tree, props } = await renderChrome({ pane: null, reduceMotion: false });
    try {
      expect(findAllHost(tree.root, 'home-wide-itinerary-pane')).toHaveLength(1);
      await act(async () => {
        tree.update(React.createElement(D6HomeChrome, { ...props, pane: 'team', reduceMotion: false }));
      });
      const exitingCollapsedCard = findHost(tree.root, 'home-wide-swap-exiting');
      expect(flatStyle(exitingCollapsedCard).zIndex).toBe(4);
      expect(flatStyle(exitingCollapsedCard).height as number).toBeLessThanOrEqual(144);
      expect(flatStyle(findHost(tree.root, 'home-wide-team-pane')).zIndex).toBe(2);

      await act(async () => { jest.advanceTimersByTime(0); });
      await act(async () => { jest.advanceTimersByTime(150); });
      expect(flatStyle(findHost(tree.root, 'home-wide-team-pane')).zIndex).toBe(4);
      expect(flatStyle(findHost(tree.root, 'home-wide-swap-exiting')).zIndex).toBe(1);
      await act(async () => { jest.advanceTimersByTime(310); });
      expect(findAllHost(tree.root, 'home-wide-swap-exiting')).toHaveLength(0);
    } finally {
      await act(async () => { tree.unmount(); });
      jest.useRealTimers();
    }
  });

  it('glides Team cleanly in from top-left and out to the left edge when stop is null', async () => {
    jest.useFakeTimers();
    setViewport(1366, 1024, { top: 24, right: 0, bottom: 20, left: 0 });
    const { tree, props } = await renderChrome({ stop: null, pane: null, reduceMotion: false });
    try {
      await act(async () => {
        tree.update(React.createElement(D6HomeChrome, { ...props, stop: null, pane: 'team', reduceMotion: false }));
      });
      const teamPane = findHost(tree.root, 'home-wide-team-pane');
      expect(flatStyle(teamPane).opacity).toBeUndefined();
      expect(translateXOf(teamPane)).toBe(-64);
      expect(translateYOf(teamPane)).toBe(-14);
      expect(scaleOf(teamPane)).toBeCloseTo(0.9, 4);
      expect(findAllHost(tree.root, 'home-wide-swap-exiting')).toHaveLength(0);

      await act(async () => { jest.advanceTimersByTime(0); });
      await act(async () => { jest.advanceTimersByTime(430); });

      // Closing Team to empty map glides it out left before unmounting.
      await act(async () => {
        tree.update(React.createElement(D6HomeChrome, { ...props, stop: null, pane: null, reduceMotion: false }));
      });
      expect(findAllHost(tree.root, 'home-wide-team-pane')).toHaveLength(0);
      const exitingTeam = findHost(tree.root, 'home-wide-team-exiting');
      expect(exitingTeam.props.pointerEvents).toBe('none');

      await act(async () => { jest.advanceTimersByTime(190); });
      expect(findAllHost(tree.root, 'home-wide-team-exiting')).toHaveLength(0);
    } finally {
      await act(async () => { tree.unmount(); });
      jest.useRealTimers();
    }
  });

  it('renders Duo unfolded draggable left itinerary sheet with grabber, bottom-right pane buttons, and pan drag detents', async () => {
    setViewport(951, 669, { top: 20, right: 0, bottom: 16, left: 0 });
    const onPaneChange = jest.fn();
    const { tree, props } = await renderChrome({ pane: null, onPaneChange });
    try {
      const layout = computeAdaptiveLayout({ width: 951, height: 669, insets: mockInsets });
      expect(layout.tier).toBe('duo');
      expect(layout.draggableWideItinerary).toBe(true);

      const sheet = findHost(tree.root, 'home-wide-itinerary-pane');
      const collapsedStyle = flatStyle(sheet);
      expect(collapsedStyle).toMatchObject({
        left: layout.leftEdge,
        top: layout.topEdge,
        width: layout.panelWidth,
      });
      expect(collapsedStyle.height as number).toBeGreaterThanOrEqual(130);
      expect(collapsedStyle.height as number).toBeLessThanOrEqual(144);
      expect(sheet.findAll(node => (node.type as unknown) === 'Glass').length).toBeGreaterThan(0);

      // No expand chevron; has bottom grabber pill and GestureDetector pan gestures.
      expect(findAllHost(tree.root, 'home-wide-itinerary-chevron')).toHaveLength(0);
      const grabber = findHost(sheet, 'home-itinerary-grabber');
      expect(grabber.props.accessibilityRole).toBe('adjustable');
      expect(sheet.findAll(node => (node.type as unknown) === 'GestureDetector')).toHaveLength(2);
      expect(findAllHost(sheet, 'd6-route-viewport')).toHaveLength(0);

      // Bottom-right buttons toggle Duo draggable Itinerary and Team with zero shadow and people icon.
      const paneButtons = findHost(tree.root, 'home-wide-pane-buttons');
      const itineraryBtn = findHost(paneButtons, 'home-itinerary-button');
      const teamButton = findHost(paneButtons, 'home-team-toggle');
      expectZeroShadow(itineraryBtn);
      expectZeroShadow(teamButton);
      expect(iconPropsOf(itineraryBtn)).toMatchObject({ name: 'calendar-outline', size: 21 });
      expect(iconPropsOf(teamButton)).toMatchObject({ name: 'people-outline', size: 21 });

      await act(async () => { itineraryBtn.props.onPress(); });
      expect(onPaneChange).toHaveBeenCalledWith('itinerary');

      // Panning down on the grabber gesture expands and reports onPaneChange('itinerary').
      const grabberPan = mockPanGestures.at(-1)!;
      await act(async () => {
        grabberPan.onTouchesDown?.();
        grabberPan.onStart?.();
        grabberPan.onUpdate?.({ translationY: 260 });
        grabberPan.onEnd?.({ translationY: 260, velocityY: 420 });
      });
      expect(onPaneChange).toHaveBeenCalledWith('itinerary');

      // External pane='itinerary' expands sheet to leftPanelMaxHeight and reveals divider + route viewport.
      await act(async () => {
        tree.update(React.createElement(D6HomeChrome, { ...props, pane: 'itinerary' }));
      });
      const expandedSheet = findHost(tree.root, 'home-wide-itinerary-pane');
      expect(flatStyle(expandedSheet).height).toBe(layout.leftPanelMaxHeight);
      expect(findAllHost(expandedSheet, 'home-wide-itinerary-divider')).toHaveLength(1);
      expect(findAllHost(expandedSheet, 'd6-route-viewport')).toHaveLength(1);
      expect(iconPropsOf(findHost(tree.root, 'home-itinerary-button'))).toMatchObject({ name: 'calendar', size: 21 });

      // Tapping Itinerary button while expanded collapses Duo draggable sheet.
      await act(async () => { findHost(tree.root, 'home-itinerary-button').props.onPress(); });
      expect(onPaneChange).toHaveBeenCalledWith(null);

      // Panning up collapses and reports onPaneChange(null).
      const activePan = mockPanGestures.at(-1)!;
      await act(async () => {
        activePan.onTouchesDown?.();
        activePan.onStart?.();
        activePan.onUpdate?.({ translationY: -260 });
        activePan.onEnd?.({ translationY: -260, velocityY: -420 });
      });
      expect(onPaneChange).toHaveBeenCalledWith(null);

      // Duo Team page opens full-height, mutually exclusive with Itinerary, with zero top-left switchers.
      await act(async () => {
        tree.update(React.createElement(D6HomeChrome, { ...props, pane: 'team' }));
      });
      const duoTeamPane = findHost(tree.root, 'home-wide-team-pane');
      expect(flatStyle(duoTeamPane).height).toBe(layout.leftPanelMaxHeight);
      expect(findAllHost(tree.root, 'home-wide-itinerary-pane')).toHaveLength(0);
      expect(findAllHost(tree.root, 'home-team-close')).toHaveLength(0);
      expect(findAllHost(tree.root, 'home-itinerary-switch')).toHaveLength(0);
      expect(iconPropsOf(findHost(tree.root, 'home-team-toggle'))).toMatchObject({ name: 'people', size: 21 });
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

  it('adapts wide-and-short Stage Manager windows (860x480, 1024x460) with low-height duo chrome and 44pt pane buttons', async () => {
    for (const viewport of [
      { width: 860, height: 480, insets: { top: 24, right: 0, bottom: 0, left: 0 } },
      { width: 1024, height: 460, insets: { top: 24, right: 0, bottom: 16, left: 0 } },
    ]) {
      setViewport(viewport.width, viewport.height, viewport.insets);
      const { tree } = await renderChrome({ pane: null });
      try {
        const layout = computeAdaptiveLayout({ width: viewport.width, height: viewport.height, insets: viewport.insets });
        expect(layout.wide).toBe(true);
        expect(layout.lowHeight).toBe(true);
        expect(layout.tier).toBe('duo');

        const sheet = findHost(tree.root, 'home-wide-itinerary-pane');
        expect(flatStyle(sheet).width).toBe(layout.panelWidth);
        expect(flatStyle(sheet).height as number).toBeLessThanOrEqual(144);
        expect(findAllHost(sheet, 'home-itinerary-grabber')).toHaveLength(1);

        const dock = findHost(tree.root, 'home-wide-dock');
        expect(flatStyle(dock)).toMatchObject({
          width: layout.dockWidth,
          paddingVertical: 7,
        });

        const paneButtons = findHost(tree.root, 'home-wide-pane-buttons');
        expect(flatStyle(paneButtons)).toMatchObject({
          bottom: layout.widePaneButtonsBottom,
          gap: ADAPTIVE_LOW_BUTTONS_GAP,
        });
        expect(flatStyle(findHost(paneButtons, 'home-itinerary-button'))).toMatchObject({
          width: ADAPTIVE_LOW_BUTTON_SIZE,
          height: ADAPTIVE_LOW_BUTTON_SIZE,
          borderRadius: ADAPTIVE_LOW_BUTTON_SIZE / 2,
        });
        expect(flatStyle(findHost(paneButtons, 'home-team-toggle'))).toMatchObject({
          width: ADAPTIVE_LOW_BUTTON_SIZE,
          height: ADAPTIVE_LOW_BUTTON_SIZE,
          borderRadius: ADAPTIVE_LOW_BUTTON_SIZE / 2,
        });
      } finally {
        await act(async () => { tree.unmount(); });
      }
    }
  });

  it('clamps ultra-flat windows below 420pt height (840x380) to centered max-466pt compact layout without horizontal stretch', async () => {
    setViewport(840, 380, { top: 24, right: 0, bottom: 0, left: 0 });
    const { tree } = await renderChrome({ pane: null });
    try {
      const layout = computeAdaptiveLayout({ width: 840, height: 380, insets: mockInsets });
      expect(layout.wide).toBe(false);
      expect(layout.tier).toBe('compact');
      expect(layout.lowHeight).toBe(true);
      expect(layout.panelWidth).toBe(ADAPTIVE_COMPACT_MAX_WIDTH);
      expect(layout.compactSideInset).toBe(Math.round((840 - ADAPTIVE_COMPACT_MAX_WIDTH) / 2));

      expect(findAllHost(tree.root, 'home-wide-dock')).toHaveLength(0);
      expect(findAllHost(tree.root, 'home-compact-island-container')).toHaveLength(1);

      const controls = tree.root.findByProps({ testID: 'home-map-controls' });
      expect(flatStyle(controls).right).toBe(layout.compactSideInset);
    } finally {
      await act(async () => { tree.unmount(); });
    }
  });

  it('transitions cleanly across iPad <-> Duo <-> compact window resizes', async () => {
    setViewport(1366, 1024, { top: 24, right: 0, bottom: 20, left: 0 });
    const { tree, props } = await renderChrome({ pane: null });
    try {
      // iPad: always expanded itinerary, no grabber.
      expect(findAllHost(tree.root, 'home-wide-itinerary-pane')).toHaveLength(1);
      expect(findAllHost(tree.root, 'home-itinerary-grabber')).toHaveLength(0);
      expect(findAllHost(tree.root, 'd6-route-viewport')).toHaveLength(1);

      // Resize across 1024pt into Duo unfolded (951x669): switches to collapsed draggable sheet with grabber.
      setViewport(951, 669, { top: 20, right: 0, bottom: 16, left: 0 });
      await act(async () => {
        tree.update(React.createElement(D6HomeChrome, { ...props, pane: null }));
      });
      const duoSheet = findHost(tree.root, 'home-wide-itinerary-pane');
      expect(flatStyle(duoSheet).height as number).toBeLessThanOrEqual(144);
      expect(findAllHost(tree.root, 'home-itinerary-grabber')).toHaveLength(1);

      // Resize down below 600pt (compact) with team open.
      setViewport(390, 852, { top: 59, right: 0, bottom: 34, left: 0 });
      await act(async () => {
        tree.update(React.createElement(D6HomeChrome, { ...props, pane: 'team' }));
      });
      expect(tree.root.findAllByProps({ testID: 'home-wide-team-pane' })).toHaveLength(0);
      expect(tree.root.findAllByProps({ testID: 'home-wide-dock' })).toHaveLength(0);
      expect(tree.root.findAllByProps({ testID: 'd6-team-viewport' })).toHaveLength(1);

      // Resize back up to Duo unfolded with team open.
      setViewport(951, 669, { top: 20, right: 0, bottom: 16, left: 0 });
      await act(async () => {
        tree.update(React.createElement(D6HomeChrome, { ...props, pane: 'team' }));
      });
      expect(findAllHost(tree.root, 'home-wide-team-pane')).toHaveLength(1);
      expect(findAllHost(tree.root, 'home-wide-dock')).toHaveLength(1);
      expect(findAllHost(tree.root, 'home-wide-pane-buttons')).toHaveLength(1);
      expect(findAllHost(tree.root, 'home-team-close')).toHaveLength(0);
    } finally {
      await act(async () => { tree.unmount(); });
    }
  });
});
