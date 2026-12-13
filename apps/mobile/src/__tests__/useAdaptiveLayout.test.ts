import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { computeAdaptiveLayout, type AdaptiveLayout } from '../utils/adaptiveLayout';

const mockDimensions = { width: 393, height: 852 };
jest.mock('react-native', () => ({ useWindowDimensions: () => mockDimensions }));
jest.mock('react-native-safe-area-context', () => {
  const { createContext } = jest.requireActual<typeof import('react')>('react');
  return { SafeAreaInsetsContext: createContext(null) };
});

// eslint-disable-next-line import/first
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
// eslint-disable-next-line import/first
import { useAdaptiveLayout } from '../hooks/useAdaptiveLayout';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ZERO = { top: 0, right: 0, bottom: 0, left: 0 };

function renderLayout(insets: typeof ZERO | null, dockClosedHeight?: number) {
  const seen: AdaptiveLayout[] = [];
  function Probe() {
    seen.push(useAdaptiveLayout(dockClosedHeight));
    return null;
  }
  const element = () => React.createElement(
    SafeAreaInsetsContext.Provider as React.Provider<typeof ZERO | null>,
    { value: insets },
    React.createElement(Probe),
  );
  let tree!: ReactTestRenderer;
  act(() => { tree = create(element()); });
  return { seen, rerender: () => act(() => { tree.update(element()); }), unmount: () => act(() => tree.unmount()) };
}

describe('useAdaptiveLayout', () => {
  afterEach(() => {
    mockDimensions.width = 393;
    mockDimensions.height = 852;
  });

  it('computes the layout from window size and safe-area insets', () => {
    const insets = { top: 62, right: 0, bottom: 34, left: 0 };
    const { seen, unmount } = renderLayout(insets);
    expect(seen.at(-1)).toEqual(computeAdaptiveLayout({ width: 393, height: 852, insets }));
    unmount();
  });

  it('falls back to zero insets outside a SafeAreaProvider and forwards the dock height', () => {
    mockDimensions.width = 1366;
    mockDimensions.height = 1024;
    const { seen, unmount } = renderLayout(null, 90);
    const layout = seen.at(-1);
    expect(layout).toEqual(computeAdaptiveLayout({ width: 1366, height: 1024, insets: ZERO, dockClosedHeight: 90 }));
    expect(layout?.wide).toBe(true);
    unmount();
  });

  it('keeps the same layout object across renders with unchanged inputs', () => {
    const { seen, rerender, unmount } = renderLayout(ZERO);
    rerender();
    expect(seen).toHaveLength(2);
    expect(seen[1]).toBe(seen[0]);
    unmount();
  });
});
