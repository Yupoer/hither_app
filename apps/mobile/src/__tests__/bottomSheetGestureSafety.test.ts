import React from 'react';

const mockGestures: any[] = [];
const mockScrollHandlers: ((event: { contentOffset: { y: number } }) => void)[] = [];
function mockValue(initial: any): any {
  let value = initial;
  return {
    get value() { return value; },
    set value(next: any) { value = typeof next === 'object' && next?.animation ? next.target : next; },
  };
}
// Native scrollTo re-dispatches onScroll synchronously, like RCTScrollViewComponentView.
const mockScrollTo = jest.fn((_ref: unknown, _x: number, y: number) => {
  mockScrollHandlers.at(-1)?.({ contentOffset: { y } });
});

jest.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
  Platform: { OS: 'ios' },
  View: 'View', ScrollView: 'ScrollView', StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {}, hairlineWidth: 1 },
}));
jest.mock('react-native-gesture-handler', () => ({ GestureDetector: 'GestureDetector', ScrollView: 'ScrollView',
  Gesture: { Pan: () => {
    const handlers: any = {};
    const chain: any = new Proxy(handlers, { get: (_, name) => (value: unknown) => { handlers[name] = value; return chain; } });
    mockGestures.push(handlers);
    return chain;
  } },
}));
jest.mock('react-native-reanimated', () => ({ __esModule: true,
  default: { View: 'AnimatedView', createAnimatedComponent: () => 'AnimatedScrollView' },
  useAnimatedRef: () => require('react').useRef(null),
  useSharedValue: (initial: unknown) => require('react').useRef(mockValue(initial)).current,
  useDerivedValue: (factory: () => unknown) => ({ get value() { return factory(); } }),
  useAnimatedReaction: () => {},
  useAnimatedScrollHandler: (handler: (event: { contentOffset: { y: number } }) => void) => {
    mockScrollHandlers.push(handler);
    return handler;
  },
  useAnimatedStyle: (factory: () => unknown) => factory(),
  cancelAnimation: () => {},
  withSpring: (target: number) => ({ target, animation: true }),
  withTiming: (target: number) => ({ target, animation: true }),
  runOnJS: (callback: unknown) => callback,
  scrollTo: (...args: [unknown, number, number]) => mockScrollTo(...args),
  interpolate: (value: number) => value,
  Extrapolation: { CLAMP: 'clamp' },
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('../native', () => ({ liquidGlass: { GlassView: 'GlassView' } }));
jest.mock('../components/SwiftUIGlassSurface', () => 'GlassSurface');

import BottomSheet from '../components/BottomSheet';
import { subscribeGestureFailures } from '../screens/MapScreen/components/d6GestureGuard';

const BottomSheetElement = BottomSheet as unknown as React.ComponentType<Omit<React.ComponentProps<typeof BottomSheet>, 'children'>>;
const { act, create } = require('react-test-renderer');
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
Object.assign(globalThis, { __DEV__: false });

async function renderSheet() {
  const height = mockValue(300);
  let root: any;
  await act(async () => {
    root = create(React.createElement(BottomSheetElement, {
      height, detents: [300, 600], index: 0, bottomInset: 0, onIndexChange: jest.fn(),
    }, React.createElement('draft')));
  });
  return { height, root, gesture: mockGestures.at(-1), scroll: mockScrollHandlers.at(-1)! };
}

beforeEach(() => {
  mockGestures.length = 0;
  mockScrollHandlers.length = 0;
  mockScrollTo.mockClear();
});

it('resizes the sheet without re-dispatching scroll until the content drifts from the drag start', async () => {
  const { height, root, gesture, scroll } = await renderSheet();
  await act(async () => {
    gesture.onBegin();
    gesture.onUpdate({ translationY: -10 });
    gesture.onUpdate({ translationY: -20 });
    gesture.onUpdate({ translationY: -30 });
  });
  expect(height.value).toBe(330);
  expect(mockScrollTo).not.toHaveBeenCalled();

  await act(async () => {
    scroll({ contentOffset: { y: 12 } });
    gesture.onUpdate({ translationY: -40 });
    gesture.onUpdate({ translationY: -50 });
  });
  expect(mockScrollTo).toHaveBeenCalledTimes(1);
  expect(mockScrollTo).toHaveBeenCalledWith(expect.anything(), 0, 0, false);
  expect(height.value).toBe(350);
  await act(async () => { root.unmount(); });
});

it('restores the controlled detent and reports a throwing drag instead of letting it escape the UI runtime', async () => {
  const { height, root, gesture, scroll } = await renderSheet();
  const failures = jest.fn();
  const unsubscribe = subscribeGestureFailures(failures);
  mockScrollTo.mockImplementationOnce(() => {
    throw new RangeError('Maximum call stack size exceeded (native stack depth)');
  });
  await act(async () => {
    gesture.onBegin();
    gesture.onUpdate({ translationY: -20 });
    scroll({ contentOffset: { y: 8 } });
  });
  expect(height.value).toBe(320);
  await act(async () => {
    expect(() => gesture.onUpdate({ translationY: -30 })).not.toThrow();
  });
  unsubscribe();
  expect(failures).toHaveBeenCalledWith('sheet-update', 'RangeError: Maximum call stack size exceeded (native stack depth)');
  expect(height.value).toBe(300);
  await act(async () => { root.unmount(); });
});
