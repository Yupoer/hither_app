import React, { useContext } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { D6PaneFrame } from '../screens/MapScreen/components/D6PaneFrame';
import { D6PaneInteractionContext } from '../screens/MapScreen/components/D6PaneInteraction';

jest.mock('react-native', () => ({
  View: 'View',
  StyleSheet: { create: (styles: object) => styles, absoluteFill: {}, hairlineWidth: 1 },
  processColor: (color: unknown) => color,
}));
jest.mock('react-native-reanimated', () => {
  const { useState } = jest.requireActual<typeof import('react')>('react');
  return {
    __esModule: true,
    default: { View: 'AnimatedView' },
    useAnimatedRef: () => useState(() => () => null)[0],
    useAnimatedStyle: (style: () => object) => style(),
  };
});
jest.mock('react-native-gesture-handler', () => ({ GestureDetector: 'GestureDetector' }));
jest.mock('@expo/ui/community/masked-view', () => ({ MaskedView: 'MaskedView' }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'LinearGradient' }));
jest.mock('../native/d6Pane', () => ({ NativeD6PaneView: 'NativePane', NativeD6SurfaceView: 'NativeSurface' }));
jest.mock('../native', () => ({ liquidGlass: { isLiquidGlassAvailable: () => true } }));
jest.mock('../state/foregroundUi', () => ({ useVisibleUi: () => true }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Interaction = NonNullable<React.ContextType<typeof D6PaneInteractionContext>>;
const seen: Interaction[] = [];
function Probe() {
  const interaction = useContext(D6PaneInteractionContext);
  if (interaction) seen.push(interaction);
  return null;
}

const panel = {
  nativeRef: () => null, full: 600, closed: 100, layoutHeight: 600, animatedStyle: {},
  owner: { get: () => 'idle' }, contentGesture: {}, scrollGesture: {}, headerGesture: {}, footerGesture: {},
  height: { get: () => 100 }, onContentHeight: () => undefined,
  scrollRef: () => null, scrollHandler: () => undefined, scrollContent: {}, scrollViewport: {}, scrollOffset: {},
} as unknown as React.ComponentProps<typeof D6PaneFrame>['panel'];

function frame(open: boolean) {
  return React.createElement(D6PaneFrame, {
    panel, direction: 1, cornerRadius: 26, style: {}, surface: null, open,
    body: React.createElement(Probe), grabber: null,
  });
}

it('keeps the viewport its rows measure while the pane opens and closes', async () => {
  let renderer: ReactTestRenderer;
  await act(async () => { renderer = create(frame(true)); });
  await act(async () => { renderer.update(frame(false)); });
  await act(async () => { renderer.update(frame(true)); });
  expect(seen.map(interaction => interaction.open)).toEqual([true, false, true]);
  expect(new Set(seen.map(interaction => interaction.viewport)).size).toBe(1);
  await act(async () => { renderer.unmount(); });
});
