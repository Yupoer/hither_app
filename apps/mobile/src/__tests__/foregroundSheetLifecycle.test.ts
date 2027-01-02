import React from 'react';
import { useMountEffect } from '../hooks/useMountEffect';
const mockListeners = new Set<(state: string) => void>();
const mockAppState = { currentState: 'active', addEventListener: (_: string, listener: (state: string) => void) => {
  mockListeners.add(listener); return { remove: () => mockListeners.delete(listener) };
} };
const mockTimings: any[] = [];
const mockSprings: any[] = [];
const mockNativeTimings: any[] = [];
const mockGestures: any[] = [];
let mockDeferDerivedUpdates = false;
let mockThemeName = 'night';
const mockDerivedUpdates = new Set<() => void>();
function mockValue(initial: any): any {
  let value = initial;
  let animation: any;
  return { get value() { return value; }, set value(next: any) {
    if (animation && !animation.completed) { animation.cancelled = true; animation.callback?.(false); }
    animation = typeof next === 'object' && next?.animation ? next : undefined;
    value = animation ? animation.target : next;
  }, cancel() { if (animation && !animation.completed) { animation.cancelled = true; animation.callback?.(false); } } };
}
jest.mock('react-native', () => ({ AccessibilityInfo: {}, AppState: mockAppState, Platform: { OS: 'ios' },
  useWindowDimensions: () => ({ width: 390, height: 844 }), Text: 'Text', Pressable: 'Pressable',
  PanResponder: { create: (handlers: unknown) => ({ panHandlers: handlers }) },
  Animated: {
    Value: class { pending: any; constructor(public value: number) {} setValue(value: number) { this.stopAnimation(); this.value = value; }
      stopAnimation() { this.pending?.callback({ finished: false }); } interpolate() { return 0; } },
    View: 'NativeAnimatedView', add: () => 0, multiply: () => 0,
    timing: (value: any, config: any) => ({ start: (callback?: (result: any) => void) => {
      value.stopAnimation();
      const entry = { config, callback: (result: any) => {
        if (value.pending === entry) value.pending = undefined;
        callback?.(result);
      } }; value.pending = entry; mockNativeTimings.push(entry);
    } }),
    spring: () => ({ start: () => {} }),
  },
  View: 'View', ScrollView: 'ScrollView', StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {} },
}));
jest.mock('react-native-gesture-handler', () => ({ GestureDetector: 'GestureDetector', ScrollView: 'ScrollView',
  Gesture: { Pan: () => {
    const handlers: any = {};
    const chain: any = new Proxy(handlers, { get: (_, name) => (value: unknown) => { handlers[name] = value; return chain; } });
    mockGestures.push(handlers); return chain;
  } },
}));
jest.mock('react-native-reanimated', () => ({ __esModule: true,
  default: { View: 'AnimatedView', createAnimatedComponent: () => 'AnimatedScrollView' },
  useAnimatedRef: () => require('react').useRef(null),
  useSharedValue: (initial: unknown) => require('react').useRef(mockValue(initial)).current,
  useDerivedValue: (factory: () => unknown) => {
    const latest = require('react').useRef(factory);
    latest.current = factory;
    const committed = require('react').useRef(factory());
    if (!mockDeferDerivedUpdates) committed.current = factory();
    const update = require('react').useRef(() => { committed.current = latest.current(); }).current;
    mockDerivedUpdates.add(update);
    return require('react').useRef({ get value() {
      return mockDeferDerivedUpdates ? committed.current : latest.current();
    } }).current;
  },
  useAnimatedReaction: () => {}, useAnimatedScrollHandler: () => () => {},
  useAnimatedStyle: (factory: () => unknown) => factory(),
  cancelAnimation: (value: any) => value.cancel(),
  useReducedMotion: () => false,
  Easing: { linear: (value: unknown) => value }, withRepeat: (value: unknown) => value,
  withSpring: (target: number, _: unknown, callback?: unknown) => {
    const animation: any = { target, cancelled: false, completed: false, animation: true };
    animation.callback = (finished: boolean) => { animation.completed = true; (callback as any)?.(finished); };
    (callback ? mockTimings : mockSprings).push(animation); return animation;
  },
  withTiming: (target: number, _: unknown, callback: unknown) => {
    const animation: any = { target, cancelled: false, completed: false, animation: true };
    animation.callback = (finished: boolean) => { animation.completed = true; (callback as any)?.(finished); };
    mockTimings.push(animation); return animation;
  },
  runOnJS: (callback: unknown) => callback, scrollTo: () => {},
  interpolate: (value: number) => value, Extrapolation: { CLAMP: 'clamp' },
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
jest.mock('../native', () => ({ liquidGlass: { GlassView: 'GlassView', isLiquidGlassAvailable: () => true } }));
jest.mock('../components/SwiftUIGlassSurface', () => 'GlassSurface');
jest.mock('../components/SheetHeaderAction', () => 'HeaderAction');
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('expo-glass-effect', () => ({ isLiquidGlassAvailable: () => true }));
jest.mock('expo-blur', () => ({ BlurView: 'NativeBlur' }));
jest.mock('@expo/ui/swift-ui', () => ({ Host: 'SwiftUIHost', Spacer: 'Spacer', VStack: 'VStack' }));
jest.mock('@expo/ui/swift-ui/modifiers', () => ({ frame: (value: unknown) => value, glassEffect: (value: unknown) => value }));
jest.mock('../state/PreferencesContext', () => ({ useTheme: () => ({ themeName: mockThemeName, colors: { glass: 'rgba(1,2,3,0.9)' } }) }));
import BottomSheet from '../components/BottomSheet';
import SettingsSheetPanel from '../screens/MapScreen/components/SettingsSheetPanel';
import SwiftUIGlassSurface from '../components/SwiftUIGlassSurface.ios';
import { MAP_RECENTER_DAY_ICONS } from '../components/mapSheetChrome';
import { glass } from '../glass';
import OverlaySheet from '../components/OverlaySheet';
import { AmicroButton } from '../components/AmicroButton';
import { updateRuntimePowerState } from '../state/runtimePowerState';
import { usePendingPlaceEntrance } from '../screens/MapScreen/hooks/usePendingPlaceEntrance';
// createElement supplies children separately; these are the same production components.
const BottomSheetElement = BottomSheet as unknown as React.ComponentType<Omit<React.ComponentProps<typeof BottomSheet>, 'children'>>;
const OverlaySheetElement = OverlaySheet as React.ComponentType<Omit<React.ComponentProps<typeof OverlaySheet>, 'children'>>;
const { act, create } = require('react-test-renderer');
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
function transition(state: string) {
  mockAppState.currentState = state;
  for (const listener of mockListeners) listener(state);
}
beforeEach(() => {
  mockAppState.currentState = 'active';
  mockDeferDerivedUpdates = false;
  mockDerivedUpdates.clear();
  mockGestures.length = 0; mockTimings.length = 0; mockNativeTimings.length = 0; mockSprings.length = 0;
  updateRuntimePowerState({ thermalState: 'nominal', lowPowerMode: false });
});

it('renders one capsule with separate accessible team and self recenter actions', async () => {
  const { default: MapRecenterControl } = await import('../components/MapRecenterControl.ios');
  const onFitAll = jest.fn(), onLocate = jest.fn();
  let root: any;
  await act(async () => { root = create(React.createElement(MapRecenterControl, {
    onFitAll, onLocate, fitAllLabel: 'Show team', locateLabel: 'Show me',
  })); });
  expect(root.root.findAllByType('GlassSurface')).toHaveLength(1);
  expect(root.root.findByType('GlassSurface').props.shape).toBe('capsule');
  const fit = root.root.findByProps({ testID: 'map-fit-all' });
  const locate = root.root.findByProps({ testID: 'map-locate-me' });
  expect(fit.props.accessibilityRole).toBe('button');
  expect(fit.props.accessibilityLabel).toBe('Show team');
  expect(locate.props.accessibilityRole).toBe('button');
  expect(locate.props.accessibilityLabel).toBe('Show me');
  await act(async () => { fit.props.onPress(); });
  expect(onFitAll).toHaveBeenCalledTimes(1);
  expect(onLocate).not.toHaveBeenCalled();
  await act(async () => { locate.props.onPress(); });
  expect(onFitAll).toHaveBeenCalledTimes(1);
  expect(onLocate).toHaveBeenCalledTimes(1);
  await act(async () => { root.unmount(); });
});

it.each([
  { themeName: 'day', colorScheme: 'light', icons: Object.values(MAP_RECENTER_DAY_ICONS) },
  { themeName: 'night', colorScheme: 'dark', icons: [glass.textPrimary, glass.textPrimary] },
])('pairs the capsule glass with readable icons in the $themeName theme', async ({ themeName, colorScheme, icons }) => {
  mockThemeName = themeName;
  const { default: MapRecenterControl } = await import('../components/MapRecenterControl.ios');
  let root: any;
  await act(async () => { root = create(React.createElement(MapRecenterControl, {
    onFitAll: jest.fn(), onLocate: jest.fn(), fitAllLabel: 'Show team', locateLabel: 'Show me',
  })); });
  expect(root.root.findByType('GlassSurface').props.colorScheme).toBe(colorScheme);
  expect(root.root.findAllByType('Ionicons').map((icon: any) => icon.props.color)).toEqual(icons);
  await act(async () => { root.unmount(); });
  mockThemeName = 'night';
});

it('cancels mid-dismiss on lock, retains child drafts, and completes the current close once after resume', async () => {
  const height = mockValue(300), dismissY = mockValue(0);
  const completed = jest.fn(), mounted = jest.fn();
  function Draft() {
    const [text, setText] = React.useState('');
    useMountEffect(() => { mounted(); });
    return React.createElement('draft', { text, setText });
  }
  const sheet = (close: boolean, index = 0) => React.createElement(BottomSheetElement, {
    height, dismissTranslateY: dismissY, dismissRequested: !close,
    dismissDistance: 800, detents: [300, 600], index, bottomInset: 0,
    onIndexChange: jest.fn(), onDismissComplete: completed,
  }, React.createElement(Draft));
  let root: any;
  await act(async () => { root = create(sheet(false)); });
  await act(async () => { root.root.findByType('draft').props.setText('unsaved'); root.update(sheet(true)); });
  const original = mockTimings.at(-1);
  expect(original.cancelled).toBe(false);
  await act(async () => { transition('inactive'); transition('background'); });
  expect(original.cancelled).toBe(true);
  expect(completed).not.toHaveBeenCalled();
  expect(root.root.findByType('draft').props.text).toBe('unsaved');
  await act(async () => { transition('active'); transition('active'); });
  const resumed = mockTimings.at(-1);
  expect(resumed).not.toBe(original);
  expect(resumed.cancelled).toBe(false);
  // A detent/index update must not cancel the independent close animation.
  await act(async () => { root.update(sheet(true, 1)); });
  expect(resumed.cancelled).toBe(false);
  await act(async () => { resumed.callback(true); });
  expect(completed).toHaveBeenCalledTimes(1);
  expect(mounted).toHaveBeenCalledTimes(1);
  await act(async () => { root.unmount(); });
  expect(mockListeners.size).toBe(0);
});

it('keeps the same native glass host and its form draft through inactive and background', async () => {
  const mounted = jest.fn();
  function Draft() {
    const [text, setText] = React.useState('');
    useMountEffect(() => { mounted(); });
    return React.createElement('draft', { text, setText });
  }
  let root: any;
  await act(async () => { root = create(React.createElement(React.Fragment, null,
    React.createElement(SwiftUIGlassSurface, {}, React.createElement(Draft)))); });
  await act(async () => { for (const draft of root.root.findAllByType('draft')) draft.props.setText('unsaved'); });
  const host = root.root.findByType('SwiftUIHost');
  for (const state of ['inactive', 'background', 'active']) {
    await act(async () => { transition(state); });
    expect(root.root.findByType('SwiftUIHost')).toBe(host);
  }
  expect(root.root.findAllByType('draft').every((draft: any) => draft.props.text === 'unsaved')).toBe(true);
  expect(mounted).toHaveBeenCalledTimes(1);
  await act(async () => { root.unmount(); });
});

it('retains an overlay draft and does not repeat its open completion or entrance on foreground resume', async () => {
  const opened = jest.fn(), mounted = jest.fn();
  function Draft() {
    const [text, setText] = React.useState('');
    useMountEffect(() => { mounted(); });
    return React.createElement('draft', { text, setText });
  }
  let root: any;
  await act(async () => { root = create(React.createElement(OverlaySheetElement, { visible: true,
    onClose: jest.fn(), onOpenComplete: opened, title: 'edit', accent: '#ffffff', doneLabel: 'Done',
  }, React.createElement(Draft))); });
  await act(async () => { mockNativeTimings.at(-1).callback({ finished: true });
    root.root.findByType('draft').props.setText('unsaved'); });
  expect(opened).toHaveBeenCalledTimes(1);
  const count = mockNativeTimings.length;
  await act(async () => { transition('background'); });
  await act(async () => { transition('active'); transition('active'); });
  expect(mockNativeTimings).toHaveLength(count);
  expect(opened).toHaveBeenCalledTimes(1);
  expect(root.root.findByType('draft').props.text).toBe('unsaved');
  expect(mounted).toHaveBeenCalledTimes(1);
  await act(async () => { root.unmount(); });
});

it('suspends a committed overlay drag close without closing or clearing its draft, then closes once', async () => {
  const closed = jest.fn();
  function Draft() {
    const [text, setText] = React.useState('unsaved');
    return React.createElement('draft', { text, setText });
  }
  let root: any;
  await act(async () => { root = create(React.createElement(OverlaySheetElement, { visible: true,
    onClose: closed, title: 'edit', accent: '#ffffff',
  }, React.createElement(Draft))); });
  await act(async () => { mockNativeTimings.at(-1).callback({ finished: true }); });
  const grabber = root.root.findAllByType('View').find((node: any) => node.props.onPanResponderRelease);
  await act(async () => { grabber.props.onPanResponderRelease(null, { dy: 100, vy: 1 }); });
  const original = mockNativeTimings.at(-1);
  await act(async () => { transition('background'); });
  expect(closed).not.toHaveBeenCalled();
  expect(root.root.findByType('draft').props.text).toBe('unsaved');
  await act(async () => { transition('active'); transition('active'); });
  const resumed = mockNativeTimings.at(-1);
  expect(resumed).not.toBe(original);
  expect(resumed.config.toValue).toBe(844);
  await act(async () => { resumed.callback({ finished: true }); resumed.callback({ finished: true }); });
  expect(closed).toHaveBeenCalledTimes(1);
  await act(async () => { root.unmount(); });
});

it('keeps overlay content on close-reopen and fences stale native completions while using latest callbacks', async () => {
  const opened = jest.fn(), latestOpened = jest.fn(), closed = jest.fn(), done = jest.fn(), mounted = jest.fn();
  function Draft() {
    const [text, setText] = React.useState('draft');
    useMountEffect(() => { mounted(); });
    return React.createElement('draft', { text, setText });
  }
  const props = { visible: true, onClose: closed, onDone: done, onOpenComplete: opened, title: 'edit', accent: '#ffffff' };
  const sheet = (visible: boolean, onOpenComplete = opened) => React.createElement(OverlaySheetElement,
    { ...props, visible, onOpenComplete }, React.createElement(Draft));
  let root: any;
  await act(async () => { root = create(sheet(true)); });
  const opening = mockNativeTimings.at(-1);
  await act(async () => { root.update(sheet(true, latestOpened)); });
  await act(async () => { opening.callback({ finished: true }); });
  expect(opened).not.toHaveBeenCalled();
  expect(latestOpened).toHaveBeenCalledTimes(1);
  await act(async () => { root.root.findByType('HeaderAction').props.onPress(); });
  expect(done).toHaveBeenCalledTimes(1);
  expect(closed).not.toHaveBeenCalled();
  await act(async () => { root.update(sheet(false)); });
  const closing = mockNativeTimings.at(-1);
  await act(async () => { root.update(sheet(true, latestOpened)); });
  const reopened = mockNativeTimings.at(-1);
  await act(async () => { closing.callback({ finished: true }); opening.callback({ finished: true }); });
  expect(root.root.findByType('draft').props.text).toBe('draft');
  expect(latestOpened).toHaveBeenCalledTimes(1);
  await act(async () => { reopened.callback({ finished: true }); reopened.callback({ finished: true }); });
  expect(latestOpened).toHaveBeenCalledTimes(2);
  expect(mounted).toHaveBeenCalledTimes(1);
  await act(async () => { root.unmount(); });
});

it('fences old overlay gesture completion after suspension and unmount with StrictMode replay', async () => {
  const closed = jest.fn(), opened = jest.fn();
  let root: any;
  await act(async () => { root = create(React.createElement(React.StrictMode, null,
    React.createElement(OverlaySheetElement, { visible: true, onClose: closed, onOpenComplete: opened,
      title: 'edit', accent: '#ffffff' }, React.createElement('draft')))); });
  expect(mockNativeTimings).toHaveLength(2);
  await act(async () => { mockNativeTimings[0].callback({ finished: true }); });
  expect(opened).not.toHaveBeenCalled();
  await act(async () => { mockNativeTimings.at(-1).callback({ finished: true }); });
  expect(opened).toHaveBeenCalledTimes(1);
  const grabber = root.root.findAllByType('View').find((node: any) => node.props.onPanResponderRelease);
  await act(async () => { grabber.props.onPanResponderRelease(null, { dy: 100, vy: 1 }); });
  const original = mockNativeTimings.at(-1);
  await act(async () => { transition('background'); });
  await act(async () => { original.callback({ finished: true }); });
  expect(closed).not.toHaveBeenCalled();
  await act(async () => { transition('active'); });
  const resumed = mockNativeTimings.at(-1);
  await act(async () => { root.unmount(); });
  await act(async () => { resumed.callback({ finished: true }); });
  expect(closed).not.toHaveBeenCalled();
});

it.each([true, false])('retains a committed bottom-sheet gesture close during lock (translate=%s)', async (translate) => {
  const height = mockValue(300), dismissY = mockValue(0);
  const closed = jest.fn(), completed = jest.fn();
  let root: any;
  await act(async () => { root = create(React.createElement(BottomSheetElement, { height,
    ...(translate ? { dismissTranslateY: dismissY, dismissRequested: true } : {}),
    dismissDistance: 800, detents: [300, 600], index: 0, bottomInset: 0,
    dismissOnDownFromIndex: 0, onIndexChange: jest.fn(), onDismiss: closed,
    onDismissComplete: completed,
  }, React.createElement('draft', { text: 'unsaved' }))); });
  const gesture = mockGestures.at(-1);
  await act(async () => { gesture.onBegin(); gesture.onUpdate({ translationY: 100 });
    gesture.onEnd({ translationY: 100, velocityY: 800 }, true); });
  const original = mockTimings.at(-1);
  await act(async () => { transition('inactive'); transition('background'); });
  expect(original.cancelled).toBe(true);
  expect(closed).not.toHaveBeenCalled();
  await act(async () => { transition('active'); transition('active'); });
  const resumed = mockTimings.at(-1);
  expect(resumed).not.toBe(original);
  expect(resumed.target).toBe(translate ? 800 : 0);
  await act(async () => { resumed.callback(true); resumed.callback(true); });
  expect(closed).toHaveBeenCalledTimes(1);
  expect(completed).toHaveBeenCalledTimes(translate ? 1 : 0);
  expect(root.root.findByType('draft').props.text).toBe('unsaved');
  await act(async () => { root.unmount(); });
});

it.each([true, false])('does not commit an OS-cancelled downward gesture (background first=%s)', async (backgroundFirst) => {
  const height = mockValue(300), dismissY = mockValue(0);
  const closed = jest.fn(), completed = jest.fn();
  let root: any;
  await act(async () => { root = create(React.createElement(BottomSheetElement, { height,
    dismissTranslateY: dismissY, dismissRequested: true, dismissDistance: 800,
    detents: [300, 600], index: 0, bottomInset: 0, dismissOnDownFromIndex: 0,
    onIndexChange: jest.fn(), onDismiss: closed, onDismissComplete: completed,
  }, React.createElement('draft', { text: 'unsaved' }))); });
  const gesture = mockGestures.at(-1);
  await act(async () => { gesture.onBegin(); gesture.onUpdate({ translationY: 100 }); });
  const count = mockTimings.length;
  await act(async () => {
    if (backgroundFirst) transition('background');
    gesture.onEnd({ translationY: 100, velocityY: 800 }, false);
    if (!backgroundFirst) transition('background');
  });
  expect(mockTimings).toHaveLength(count);
  expect(closed).not.toHaveBeenCalled();
  expect(dismissY.value).toBe(0);
  await act(async () => { transition('active'); });
  expect(mockTimings).toHaveLength(count);
  expect(closed).not.toHaveBeenCalled();
  expect(completed).not.toHaveBeenCalled();
  expect(root.root.findByType('draft').props.text).toBe('unsaved');
  await act(async () => { root.unmount(); });
});

it.each(['background', 'fair'])('finishes an accepted Amicro operation once when visuals stop for %s', async (reason) => {
  const action = jest.fn();
  let release: () => void = () => {};
  action.mockImplementation(() => new Promise<void>((resolve) => { release = resolve; }));
  const haptic = jest.fn();
  let root: any;
  await act(async () => { root = create(React.createElement(AmicroButton, { icon: 'share', color: '#ffffff',
    accessibilityLabel: 'share', onPress: haptic, onAnimationComplete: action,
  })); });
  const press = () => root.root.findByType('Pressable').props.onPress();
  await act(async () => { press(); });
  const pending = mockTimings.at(-1);
  expect(action).not.toHaveBeenCalled();
  await act(async () => { if (reason === 'background') transition('background');
    else updateRuntimePowerState({ thermalState: 'fair', lowPowerMode: false }); });
  expect(pending.cancelled).toBe(true);
  expect(action).toHaveBeenCalledTimes(1);
  const count = mockTimings.length;
  await act(async () => { press(); transition('active');
    updateRuntimePowerState({ thermalState: 'nominal', lowPowerMode: false }); });
  expect(action).toHaveBeenCalledTimes(1);
  expect(haptic).toHaveBeenCalledTimes(1);
  expect(mockTimings).toHaveLength(count);
  await act(async () => { pending.callback(true); release(); });
  expect(action).toHaveBeenCalledTimes(1);
  await act(async () => { root.unmount(); });
});

it('restores the same pending map place to its final pose without replaying its entrance', async () => {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
  const height = mockValue(300);
  const first: any = { name: 'one', coordinates: { latitude: 1, longitude: 1 } };
  const next: any = { name: 'two', coordinates: { latitude: 2, longitude: 2 } };
  function Card({ place, visible }: any) {
    const entrance = usePendingPlaceEntrance(place, visible, height);
    return React.createElement(React.Fragment, null, entrance.lifecycle, React.createElement('card', entrance));
  }
  let root: any;
  await act(async () => { root = create(React.createElement(Card, { place: first, visible: true })); });
  await act(async () => { jest.runOnlyPendingTimers(); });
  const original = mockSprings.at(-1);
  expect(root.root.findByType('card').props.ready).toBe(true);
  expect(mockSprings).toHaveLength(1);
  await act(async () => { root.update(React.createElement(Card, { place: first, visible: false })); });
  expect(original.cancelled).toBe(true);
  expect(jest.getTimerCount()).toBe(0);
  await act(async () => { root.update(React.createElement(Card, { place: first, visible: true })); });
  await act(async () => { jest.runOnlyPendingTimers(); });
  expect(mockSprings).toHaveLength(1);
  expect(root.root.findByType('card').props.progress.value).toBe(1);
  // A new selection earns a new entrance; changing while suspended creates no timer.
  await act(async () => { root.update(React.createElement(Card, { place: next, visible: false })); });
  expect(jest.getTimerCount()).toBe(0);
  await act(async () => { root.update(React.createElement(Card, { place: next, visible: true })); });
  await act(async () => { jest.runOnlyPendingTimers(); });
  expect(mockSprings).toHaveLength(2);
  await act(async () => { root.update(React.createElement(Card, { place: next, visible: true })); });
  await act(async () => { jest.runOnlyPendingTimers(); });
  expect(mockSprings).toHaveLength(2);
  await act(async () => { root.update(React.createElement(Card, { place: { ...next }, visible: true })); });
  await act(async () => { jest.runOnlyPendingTimers(); });
  expect(mockSprings).toHaveLength(3);
  await act(async () => { root.update(React.createElement(Card, { place: first, visible: true })); });
  await act(async () => { jest.runOnlyPendingTimers(); });
  expect(mockSprings).toHaveLength(4);
  await act(async () => { root.update(React.createElement(Card, { place: null, visible: false })); });
  expect(root.root.findByType('card').props.ready).toBe(false);
  expect(root.root.findByType('card').props.progress.value).toBe(0);
  await act(async () => { root.unmount(); });
  expect(jest.getTimerCount()).toBe(0);
  jest.useRealTimers();
});


it('resumes a controlled detent after a tap or horizontal gesture cancels its spring', async () => {
  const height = mockValue(300), changed = jest.fn();
  let root: any;
  await act(async () => { root = create(React.createElement(BottomSheetElement, {
    height, detents: [300, 600], index: 1, bottomInset: 0, onIndexChange: changed,
  }, React.createElement('draft', { text: 'hotel saved' }))); });
  // Recognition may fail before activation, with no onEnd for a tap/swipe.
  height.value = 430;
  const gesture = mockGestures.at(-1);
  await act(async () => { gesture.onBegin(); gesture.onFinalize?.({}, false); });
  expect(height.value).toBe(600);
  expect(changed).not.toHaveBeenCalled();
  expect(root.root.findByType('draft').props.text).toBe('hotel saved');
  await act(async () => { root.unmount(); });
});

it('reconciles a failed gesture to the latest controlled index after foreground interruption', async () => {
  const height = mockValue(300), changed = jest.fn();
  let root: any;
  const props = { height, detents: [300, 600], index: 1, bottomInset: 0, onIndexChange: changed };
  await act(async () => { root = create(React.createElement(BottomSheetElement, props, React.createElement('draft'))); });
  height.value = 430;
  const gesture = mockGestures.at(-1);
  await act(async () => { gesture.onBegin(); transition('background'); });
  const count = mockSprings.length;
  await act(async () => { gesture.onFinalize?.({}, false); });
  expect(mockSprings).toHaveLength(count);
  expect(height.value).toBe(600);
  await act(async () => { root.update(React.createElement(BottomSheetElement, { ...props, index: 0 }, React.createElement('draft'))); transition('active'); });
  expect(height.value).toBe(300);
  expect(changed).not.toHaveBeenCalled();
  await act(async () => { root.unmount(); });
});

it('keeps the release spring running when the parent accepts the gesture detent', async () => {
  const height = mockValue(300), changed = jest.fn();
  const sheet = (index: number, detents = [300, 600]) => React.createElement(BottomSheetElement, {
    height, detents, index, bottomInset: 0, onIndexChange: changed,
  }, React.createElement('draft'));
  let root: any;
  await act(async () => { root = create(sheet(0)); });
  const gesture = mockGestures.at(-1);
  await act(async () => {
    gesture.onBegin();
    gesture.onUpdate({ translationY: -100 });
    gesture.onEnd({ translationY: -100, velocityY: -500 }, true);
  });
  const release = mockSprings.at(-1);
  expect(release.target).toBe(600);
  expect(changed).toHaveBeenCalledWith(1);
  await act(async () => { root.update(sheet(1)); });
  expect(release.cancelled).toBe(false);

  await act(async () => { root.update(sheet(1, [320, 660])); });
  expect(height.value).toBe(660);
  await act(async () => { root.update(sheet(0, [320, 660])); });
  expect(height.value).toBe(320);
  await act(async () => { root.unmount(); });
});

it('keeps native scroll and gesture owners on equal detents and remeasures without restarting controlled close', async () => {
  const height = mockValue(300), dismissY = mockValue(0), completed = jest.fn(), latestComplete = jest.fn();
  const props = { height, dismissTranslateY: dismissY, dismissRequested: true, dismissDistance: 800,
    detents: [300, 600], index: 0, bottomInset: 0, onIndexChange: jest.fn(), onDismissComplete: completed };
  const sheet = (next = props) => React.createElement(BottomSheetElement, next, React.createElement('draft'));
  let root: any;
  await act(async () => { root = create(sheet()); });
  const scroll = root.root.findByType('AnimatedScrollView');
  const gesture = mockGestures.at(-1), initialSpring = mockSprings.at(-1);
  const springCount = mockSprings.length;
  await act(async () => { root.update(sheet({ ...props, detents: [...props.detents] })); });
  expect(mockSprings).toHaveLength(springCount);
  expect(initialSpring.cancelled).toBe(false);
  expect(mockGestures.at(-1)).toBe(gesture);
  await act(async () => { root.update(sheet({ ...props, dismissRequested: false })); });
  const closing = mockTimings.at(-1);
  const closeCount = mockTimings.length;
  await act(async () => { root.update(sheet({ ...props, dismissRequested: false, detents: [320, 660], index: 1,
    dismissDistance: 900, onDismissComplete: latestComplete })); });
  expect(mockTimings).toHaveLength(closeCount);
  expect(closing.cancelled).toBe(false);
  expect(height.value).toBe(660);
  expect(root.root.findByType('AnimatedScrollView')).toBe(scroll);
  await act(async () => { closing.callback(true); closing.callback(true); });
  expect(completed).not.toHaveBeenCalled();
  expect(latestComplete).toHaveBeenCalledTimes(1);
  await act(async () => { root.update(sheet({ ...props, dismissDistance: 900 })); });
  await act(async () => { root.update(sheet({ ...props, dismissRequested: false, dismissDistance: 900 })); });
  expect(mockTimings.at(-1).target).toBe(900);
  await act(async () => { root.unmount(); });
});

it('orders same-commit background close and remeasure before resume and fences reopened close callbacks', async () => {
  const height = mockValue(300), dismissY = mockValue(0), completed = jest.fn();
  const props = { height, dismissTranslateY: dismissY, dismissRequested: true, dismissDistance: 800,
    detents: [300, 600], index: 0, bottomInset: 0, onIndexChange: jest.fn(), onDismissComplete: completed };
  const sheet = (dismissRequested: boolean, detents = props.detents, index = 0) => React.createElement(BottomSheetElement,
    { ...props, dismissRequested, detents, index }, React.createElement('draft'));
  let root: any;
  await act(async () => { root = create(sheet(true)); });
  await act(async () => { root.update(sheet(false, [320, 660], 1)); transition('background'); });
  expect(mockTimings).toHaveLength(0);
  await act(async () => { transition('active'); });
  const resumed = mockTimings.at(-1);
  expect(resumed.target).toBe(800);
  expect(resumed.cancelled).toBe(false);
  await act(async () => { root.update(sheet(true, [340, 680], 1)); });
  expect(resumed.cancelled).toBe(true);
  await act(async () => { resumed.callback(true); });
  expect(completed).not.toHaveBeenCalled();
  expect(dismissY.value).toBe(0);
  await act(async () => { root.update(sheet(false, [340, 680], 1)); });
  const current = mockTimings.at(-1);
  await act(async () => { current.callback(true); });
  expect(completed).toHaveBeenCalledTimes(1);
  await act(async () => { root.unmount(); });
});

it('replays bottom-sheet motion in StrictMode and releases the committed shared-value owner on unmount', async () => {
  const height = mockValue(300), dismissY = mockValue(0), completed = jest.fn();
  let root: any;
  await act(async () => { root = create(React.createElement(React.StrictMode, null,
    React.createElement(BottomSheetElement, { height, dismissTranslateY: dismissY, dismissRequested: false,
      detents: [300, 600], index: 0, bottomInset: 0, onIndexChange: jest.fn(), onDismissComplete: completed },
    React.createElement('draft')))); });
  expect(mockTimings).toHaveLength(2);
  expect(mockTimings[0].cancelled).toBe(true);
  expect(mockTimings[1].cancelled).toBe(false);
  await act(async () => { mockTimings[0].callback(true); });
  expect(completed).not.toHaveBeenCalled();
  await act(async () => { root.unmount(); });
  expect(mockTimings[1].cancelled).toBe(true);
  await act(async () => { mockTimings[1].callback(true); });
  expect(completed).not.toHaveBeenCalled();
});

it.each([false, true])('restores full settings height when a compact-page back tap ends during the page transition with deferred UI inputs=%s', async deferred => {
  const props = {
    visible: true, home: true, singleStage: true, title: '', onClose: jest.fn(),
    children: React.createElement('draft'),
  };
  let root!: import('react-test-renderer').ReactTestRenderer;
  const page = (scrollResetKey: string, fitContent: boolean) => React.createElement(SettingsSheetPanel, {
    ...props, scrollResetKey, fitContent,
  });
  await act(async () => { root = create(page('root', false)); });
  const sheet = root.root.findByProps({ dismissRequested: true });
  const scroll = root.root.findByProps({ showsVerticalScrollIndicator: false });
  const header = root.root.find(node => typeof node.props.onLayout === 'function');
  await act(async () => { header.props.onLayout({ nativeEvent: { layout: { height: 78 } } }); });
  for (const { name, contentHeight } of [
    { name: 'mapJourney', contentHeight: 380 },
    { name: 'advanced', contentHeight: 294 },
  ]) {
    await act(async () => { root.update(page(name, true)); });
    await act(async () => { scroll.props.onContentSizeChange(390, contentHeight); });
    expect(sheet.props.height.value).toBe(contentHeight + 78);
    const gesture = mockGestures.at(-1);
    await act(async () => { gesture.onBegin(); });
    mockDeferDerivedUpdates = deferred;
    await act(async () => { root.update(page('root', false)); });
    await act(async () => { gesture.onFinalize({}, false); });
    for (const update of mockDerivedUpdates) update();
    mockDeferDerivedUpdates = false;
    expect(root.root.findByProps({ dismissRequested: true })).toBe(sheet);
    expect(root.root.findByProps({ showsVerticalScrollIndicator: false })).toBe(scroll);
    expect(sheet.props.height.value).toBe(794);
    expect(sheet.props.dismissTranslateY.value).toBe(0);
  }
  await act(async () => { root.unmount(); });
});
