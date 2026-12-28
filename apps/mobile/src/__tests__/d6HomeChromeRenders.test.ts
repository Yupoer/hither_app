import React, { useState } from 'react';
import { useMountEffect } from '../hooks/useMountEffect';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { Destination } from '../types';

const mockRenders = { detector: 0, journeyButton: 0 };
const mockReactions = new Set<() => void>();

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
  function Pressable(props: { testID?: string; children?: React.ReactNode }) {
    if (props.testID === 'home-journey-action') mockRenders.journeyButton += 1;
    return createElement('Pressable', props);
  }
  return {
    View: 'View', Text: 'Text', Pressable, ScrollView: 'ScrollView', Modal: 'Modal',
    Platform: { OS: 'ios', Version: '26.0' },
    AccessibilityInfo: {
      isScreenReaderEnabled: async () => false, isReduceTransparencyEnabled: async () => false,
      addEventListener: () => ({ remove() {} }),
    },
    Alert: { alert: jest.fn() },
    Keyboard: { dismiss: jest.fn() },
    Animated: { Value, View: 'RNAnimatedView', timing: animation, spring: animation, sequence: animation },
    StyleSheet: {
      absoluteFill: {}, hairlineWidth: 1, create: (styles: unknown) => styles,
      flatten: (style: unknown) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean)),
    },
    useWindowDimensions: () => ({ height: 900, width: 390, fontScale: 1 }),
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
    default: { View: 'ReanimatedView', ScrollView: 'ReanimatedScrollView', createAnimatedComponent: (component: unknown) => component },
    Easing: { inOut: (value: unknown) => value, out: (value: unknown) => value, cubic: () => undefined, bezier: () => undefined },
    FadeIn: transition, FadeOut: transition, FadeInUp: transition, FadeInLeft: transition, FadeInRight: transition,
    LinearTransition: transition, ReduceMotion: { System: 'system' },
    LayoutAnimationConfig: ({ children }: { children: React.ReactNode }) => children,
    runOnJS: (callback: () => void) => callback,
    runOnUI: (callback: () => void) => callback,
    cancelAnimation: () => undefined,
    dispatchCommand: () => undefined,
    scrollTo: () => undefined,
    withTiming: (value: number) => value,
    withSpring: (value: number) => value,
    measure: () => ({ x: 0, y: 0, pageX: 0, pageY: 0, width: 300, height: 54 }),
    // Reanimated hands back the same style handle and scroll handler on every render.
    useAnimatedStyle: (style: () => object) => {
      const [handle] = useState<Record<string, unknown>>(() => ({}));
      for (const key of Object.keys(handle)) delete handle[key];
      return Object.assign(handle, style());
    },
    useAnimatedScrollHandler: (handler: (event: unknown) => void) => {
      const latest = useRef(handler);
      latest.current = handler;
      return useState(() => (event: unknown) => latest.current(event))[0];
    },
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
  function builder() {
    const chain: Record<string, unknown> = new Proxy({}, { get: () => () => chain });
    return chain;
  }
  // RNGH pushes every attached gesture's config to native whenever a detector renders.
  function GestureDetector({ children }: { children: React.ReactNode }) {
    mockRenders.detector += 1;
    return createElement('GestureDetector', null, children);
  }
  return { GestureDetector, GestureHandlerRootView: 'GestureHandlerRootView', Gesture: { Pan: builder, Native: builder, Tap: builder } };
});
jest.mock('react-native-gesture-handler/ReanimatedSwipeable', () => ({
  __esModule: true, default: 'Swipeable', SwipeDirection: { LEFT: 'left', RIGHT: 'right' },
}));
jest.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => null, requireNativeViewManager: () => 'Native' }));
jest.mock('expo-haptics', () => ({
  impactAsync: async () => undefined, selectionAsync: async () => undefined, notificationAsync: async () => undefined,
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Rigid: 'rigid' }, NotificationFeedbackType: { Success: 'success' },
}));
jest.mock('expo-blur', () => ({ BlurView: 'BlurView' }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'LinearGradient' }));
jest.mock('expo-font', () => ({ useFonts: () => [true] }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));
jest.mock('@expo/ui/community/masked-view', () => ({ MaskedView: 'MaskedView' }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 54, bottom: 34, left: 0, right: 0 }) }));
jest.mock('../../targets/live-activity/BarlowCondensed-ExtraBoldItalic.ttf', () => 1);
jest.mock('../components/AppText', () => ({ AppText: 'Text' }));
jest.mock('../components/HitherText', () => ({ HitherText: 'Text' }));
jest.mock('../components/SwiftUIGlassSurface', () => ({ __esModule: true, default: 'Glass' }));
jest.mock('../components/JourneyProgressFill', () => 'JourneyProgressFill');
jest.mock('../components/OverflowMarquee', () => 'Marquee');
jest.mock('../components/MapRecenterControl', () => 'RecenterControl');
jest.mock('../components/SheetPresentation', () => ({ __esModule: true, default: 'NativeSheet', PRESENTED_SHEET_CONTENT_TOP: 0 }));
jest.mock('../components/SheetHeaderAction', () => ({ __esModule: true, default: 'SheetHeaderAction' }));
jest.mock('../state/foregroundUi', () => ({ useForegroundUi: () => true, useVisibleUi: () => true }));
jest.mock('../native', () => ({ liquidGlass: { isLiquidGlassAvailable: () => true } }));
jest.mock('../native/d6Pane', () => ({
  nativeD6PaneAvailable: true, NativeD6PaneView: 'NativePane', NativeD6SurfaceView: 'NativeSurface', NativeD6GradientView: 'NativeGradient',
}));
jest.mock('../native/journeyHoldHaptics', () => ({ startJourneyHoldHaptics: () => () => undefined }));
jest.mock('../utils/haptics', () => ({ lightTap: jest.fn(), selectionTick: jest.fn() }));
jest.mock('../i18n', () => ({ useTranslation: () => ({ language: 'en', t: (key: string) => key }) }));
jest.mock('../utils/activityLog', () => ({ logError: jest.fn(), logEvent: jest.fn() }));

// eslint-disable-next-line import/first
import { D6HomeChrome } from '../screens/MapScreen/components/D6HomeChrome';
// eslint-disable-next-line import/first
import { D6RoutePane } from '../screens/MapScreen/components/D6RoutePane';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const STOPS: Destination[] = Array.from({ length: 4 }, (_, index) => ({
  id: `s${index}`, title: `Stop ${index}`, order: index, day: 1, coordinates: { latitude: 25, longitude: 121 },
}));
const NO_STAYS: never[] = [];
const NO_SUGGESTIONS: never[] = [];
const NO_COLORS = {};
const noop = () => undefined;
const resolveFalse = () => Promise.resolve(false);
const resolveTrue = () => Promise.resolve(true);
const celebration = { value: 0, get: () => 0, set() {} } as never;
let advance: (update: (value: number) => number) => void = () => undefined;
let teamBody: (sample: number) => React.ReactElement = sample => React.createElement('View', { testID: 'team-body', sample });

/** Stands in for MapScreen: a new chrome and pane element on every location sample, with stable callbacks and data. */
function Screen() {
  const [sample, setSample] = useState(0);
  useMountEffect(() => { advance = setSample; });
  return React.createElement(D6HomeChrome, {
    zh: false, pane: 'itinerary', onPaneChange: noop, stop: STOPS[0], phase: 'going', canLead: true, travelMode: 'walk',
    distance: 1200 - sample * 10, eta: 900 - sample, arrived: 0, total: 3, asked: false, busy: false, progress: 0.4,
    reduceMotion: false, marqueeEnabled: false, marqueeSpeed: 30, selfEmoji: 'x', selfColor: '#fff', statusColor: '#fff',
    commandsPresented: false, celebration, onAction: noop, onStop: resolveFalse,
    onProfile: () => undefined, onCommands: () => undefined, onFit: noop, onLocate: noop, onTopHeight: noop,
    itinerary: React.createElement(D6RoutePane, {
      accent: '#5B7CFF', destinations: STOPS, dailyAccommodations: NO_STAYS, departureDate: '2026-11-28', tripDays: 2,
      selectedDay: 1, onSelectDay: noop, canEdit: true, dayColors: NO_COLORS, onDayColor: noop, suggestions: NO_SUGGESTIONS,
      activeDestinationId: STOPS[0].id, onSuggestion: noop, onOpenStop: noop, onAdd: noop, onImport: noop,
      onReorder: resolveTrue, onDelete: resolveTrue, onTripDetails: resolveTrue, onAccommodation: resolveTrue,
    }),
    team: teamBody(sample),
  });
}

describe('D6HomeChrome render cost', () => {
  let renderer: ReactTestRenderer;

  beforeAll(() => {
    jest.useFakeTimers();
    globalThis.requestAnimationFrame = (fn) => Number(setTimeout(() => fn(0), 0));
    globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  });
  afterAll(() => {
    act(() => renderer.unmount());
    jest.useRealTimers();
  });

  it('updates the header and team body on a location sample without re-rendering pane frames, detectors or the CTA', async () => {
    await act(async () => {
      renderer = create(React.createElement(Screen), {
        createNodeMock: () => ({ scrollTo: noop, measureInWindow: (deliver: (...values: number[]) => void) => deliver(0, 0, 46, 62) }),
      });
    });
    await act(async () => { jest.advanceTimersByTime(100); });
    mockRenders.detector = 0;
    mockRenders.journeyButton = 0;

    for (let sample = 0; sample < 10; sample++) act(() => advance(value => value + 1));
    await act(async () => { jest.advanceTimersByTime(1000); });

    const text = (node: { children: unknown[] }): string => node.children.map(child => typeof child === 'string' ? child : text(child as never)).join('');
    expect(renderer.root.findAll(node => (node.type as unknown) === 'Text').map(text)).toContain('1.1 km');
    expect(renderer.root.findByProps({ testID: 'team-body' }).props.sample).toBe(10);
    expect(mockRenders).toEqual({ detector: 0, journeyButton: 0 });
  });

  it('keeps the chrome and itinerary mounted when the team pane body throws while rendering', async () => {
    act(() => renderer.unmount());
    function BrokenTeam(): React.ReactElement {
      throw new TypeError("Cannot read properties of undefined (reading 'userId')");
    }
    teamBody = () => React.createElement(BrokenTeam);
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await act(async () => {
        renderer = create(React.createElement(Screen), {
          createNodeMock: () => ({ scrollTo: noop, measureInWindow: (deliver: (...values: number[]) => void) => deliver(0, 0, 46, 62) }),
        });
      });
      expect(renderer.root.findAll(node => node.props.testID === 'section-error-d6_team_pane')).not.toHaveLength(0);
      expect(renderer.root.findAll(node => node.props.testID === 'd6-route-viewport')).not.toHaveLength(0);
    } finally {
      consoleError.mockRestore();
    }
  });
});

describe('D6HomeChrome gathering header', () => {
  type Node = ReactTestRenderer['root'];
  const texts = (node: Node): string[] => node.findAll(child => (child.type as unknown) === 'Text')
    .map(child => child.children.filter(part => typeof part === 'string').join(''));
  const style = (node: Node): Record<string, unknown> => Object.assign({}, ...[node.props.style].flat(Infinity).filter(Boolean));
  const ancestors = (node: Node): Node[] => node.parent ? [node.parent, ...ancestors(node.parent)] : [];

  it('shows the itinerary day above the title and keeps the countdown alone at the end of the row', async () => {
    const stop: Destination = { ...STOPS[0], title: 'Kinkaku-ji', day: 2, meetAt: new Date(Date.now() + 7 * 60_000).toISOString() };
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(React.createElement(D6HomeChrome, {
        zh: false, pane: null, onPaneChange: noop, stop, phase: 'ready', canLead: true, travelMode: 'walk',
        distance: 650, eta: 480, arrived: 0, total: 3, asked: false, busy: false, progress: null,
        reduceMotion: false, marqueeEnabled: false, marqueeSpeed: 30, selfEmoji: 'x', selfColor: '#fff', statusColor: '#fff',
        commandsPresented: false, celebration, onAction: noop, onStop: resolveFalse,
        onProfile: noop, onCommands: noop, onFit: noop, onLocate: noop, onTopHeight: noop,
        itinerary: React.createElement('View'), team: React.createElement('View'),
      }));
    });

    try {
      const title = renderer.root.find(node => (node.type as unknown) === 'Text' && node.children[0] === 'Kinkaku-ji');
      const countdown = renderer.root.find(node => (node.type as unknown) === 'Text' && node.props.testID === 'd6-home-meeting-time');
      const titlePath = [title, ...ancestors(title)];
      const countdownPath = [countdown, ...ancestors(countdown)];
      const row = countdownPath.find(node => titlePath.includes(node))!;
      const titleBlock = titlePath[titlePath.indexOf(row) - 1];
      const trailing = countdownPath[countdownPath.indexOf(row) - 1];

      expect(texts(titleBlock).slice(0, 2)).toEqual(['Day 2', 'Kinkaku-ji']);
      expect(texts(trailing)).toEqual(['Departing soon', '7:00']);
      expect(trailing.findByProps({ testID: 'd6-home-meeting-reminder' }).props.children).toBe('Departing soon');
      expect(row.children.filter(child => typeof child !== 'string').at(-1)).toBe(trailing);
      const freeSpaceBeforeTrailing = style(trailing).marginLeft === 'auto'
        || ['space-between', 'flex-end'].includes(style(row).justifyContent as string);
      expect(freeSpaceBeforeTrailing).toBe(true);
    } finally {
      act(() => renderer.unmount());
    }
  });
});
