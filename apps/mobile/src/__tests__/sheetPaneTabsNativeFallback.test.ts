import type { ReactTestRenderer } from 'react-test-renderer';

let mockNativeModule: object | null = null;
const mockRequireNativeView = jest.fn((_name: string) => 'native-sheet-pane-tabs');
jest.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => mockNativeModule }));
jest.mock('expo', () => ({ requireNativeView: (name: string) => mockRequireNativeView(name) }));
jest.mock('react-native', () => ({ View: 'View', StyleSheet: { create: (styles: object) => styles, absoluteFill: {} } }));
jest.mock('@expo/ui/community/segmented-control', () => ({ SegmentedControl: 'segmented-control' }));
jest.mock('../utils/haptics', () => ({ selectionTick: jest.fn() }));
jest.mock('../screens/MapScreen/components/MemberInboxBadge', () => ({ MemberInboxBadge: 'badge' }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OPTIONS = [{ key: 'members', label: 'Members' }, { key: 'route', label: 'Route' }] as const;

let act: typeof import('react-test-renderer').act;

function renderTabs(): ReactTestRenderer {
  let renderer!: ReactTestRenderer;
  jest.isolateModules(() => {
    const React: typeof import('react') = require('react');
    const testRenderer: typeof import('react-test-renderer') = require('react-test-renderer');
    act = testRenderer.act;
    const { SheetPaneTabs }: typeof import('../screens/MapScreen/components/SheetPaneTabs.ios')
      = require('../screens/MapScreen/components/SheetPaneTabs.ios');
    act(() => {
      renderer = testRenderer.create(React.createElement(SheetPaneTabs, { options: [...OPTIONS], selectedSection: 'route', onChange: jest.fn() }));
    });
  });
  return renderer;
}

describe('iOS sheet pane tabs', () => {
  beforeEach(() => mockRequireNativeView.mockClear());

  it('loads and falls back to the segmented selector on a binary without the native view', () => {
    mockNativeModule = null;
    const renderer = renderTabs();
    expect(mockRequireNativeView).not.toHaveBeenCalled();
    const segmented = renderer.root.findByType('segmented-control' as never);
    expect(segmented.props.values).toEqual(['Members', 'Route']);
    expect(segmented.props.selectedIndex).toBe(1);
    act(() => renderer.unmount());
  });

  it('uses the native selector when the binary provides it', () => {
    mockNativeModule = {};
    const renderer = renderTabs();
    expect(mockRequireNativeView).toHaveBeenCalledWith('HitherSheetPaneTabs');
    expect(renderer.root.findByType('native-sheet-pane-tabs' as never).props.selectedIndex).toBe(1);
    expect(renderer.root.findAllByType('segmented-control' as never)).toHaveLength(0);
    act(() => renderer.unmount());
  });
});
