import React from 'react';
import { Dimensions, Modal, Platform, StyleSheet, Text } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import SheetPresentationIos from '../components/SheetPresentation.ios';
import SettingsChildSheetIos from '../screens/MapScreen/components/SettingsChildSheet.ios';
import { MAP_SHEET_CORNER_RADIUS } from '../components/mapSheetChrome';
import { computeAdaptiveLayout, MODAL_SUPPORTED_ORIENTATIONS } from '../utils/adaptiveLayout';

// Load the non-iOS fallback module explicitly under jest-expo's default iOS resolver.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const SheetPresentationFallback = (require('../components/SheetPresentation.tsx') as {
  default: typeof SheetPresentationIos;
}).default;

jest.mock('react-native-gesture-handler', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return { GestureHandlerRootView: View };
});

jest.mock('@expo/ui/swift-ui', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  const passthrough = (name: string) => ({ children, ...props }: { children?: React.ReactNode; [key: string]: unknown }) =>
    createElement(View, { ...props, accessibilityHint: name }, children);
  return {
    BottomSheet: passthrough('SwiftUIBottomSheet'),
    ConcentricRectangle: passthrough('ConcentricRectangle'),
    EdgeCornerStyle: { fixed: (radius: number) => ({ fixed: radius }), concentric: () => ({ concentric: true }) },
    Group: passthrough('Group'),
    Host: passthrough('Host'),
    RNHostView: passthrough('RNHostView'),
    ZStack: passthrough('ZStack'),
  };
});

const mockPresentationCornerRadius = jest.fn((..._args: unknown[]) => ({ type: 'presentationCornerRadius' }));

jest.mock('@expo/ui/swift-ui/modifiers', () => ({
  interactiveDismissDisabled: () => ({}),
  onAppear: () => ({}),
  presentationBackground: () => ({}),
  presentationBackgroundInteraction: () => ({}),
  presentationCornerRadius: (...args: unknown[]) => mockPresentationCornerRadius(...args),
  presentationDetents: () => ({}),
  presentationDragIndicator: () => ({}),
  foregroundStyle: () => ({}),
  ignoreSafeArea: () => ({}),
}));

jest.mock('../components/SwiftUIGlassSurface', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    __esModule: true,
    default: (props: Record<string, unknown>) => createElement(View, { testID: 'swiftui-glass-surface', ...props }),
  };
});

jest.mock('../components/SheetHeaderAction', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const { Pressable } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    __esModule: true,
    default: ({ testID, onPress }: { testID?: string; onPress: () => void }) =>
      createElement(Pressable, { testID, onPress, accessibilityRole: 'button' }),
  };
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

describe('SheetPresentation adaptive dialog presentation', () => {
  const initialWindow = Dimensions.get('window');

  afterEach(() => {
    act(() => {
      Dimensions.set({ window: initialWindow });
    });
    jest.restoreAllMocks();
  });

  function setWindow(width: number, height: number) {
    act(() => {
      Dimensions.set({ window: { width, height, scale: 2, fontScale: 1 } });
    });
  }

  it('renders the standard SwiftUI BottomSheet on compact phone width (390x844)', () => {
    setWindow(390, 844);
    render(
      <SheetPresentationIos visible onClose={jest.fn()} testID="settings-sheet">
        <Text>Compact Content</Text>
      </SheetPresentationIos>,
    );

    expect(screen.getByTestId('settings-sheet-presentation')).toBeTruthy();
    expect(screen.getByTestId('settings-sheet')).toBeTruthy();
    expect(screen.queryByTestId('settings-sheet-backdrop')).toBeNull();
    expect(screen.UNSAFE_queryByType(Modal)).toBeNull();
  });

  it('renders the standard bottom-aligned sheet on compact fallback (390x844)', () => {
    setWindow(390, 844);
    render(
      <SheetPresentationFallback visible onClose={jest.fn()} testID="fallback-sheet">
        <Text>Fallback Content</Text>
      </SheetPresentationFallback>,
    );

    const modalNode = screen.UNSAFE_getByType(Modal);
    expect(modalNode.props.animationType).toBe('slide');
    expect(screen.queryByTestId('fallback-sheet-backdrop')).toBeNull();
    expect(StyleSheet.flatten(screen.getByTestId('fallback-sheet').props.style)).toMatchObject({
      borderRadius: MAP_SHEET_CORNER_RADIUS,
      height: '50%',
    });
  });

  it.each([
    ['iPad 1024x768', 1024, 768],
    ['iPhone Duo unfolded 951x669', 951, 669],
  ])('renders centered Modal dialog with adaptive width and backdrop dismiss on %s', (_label, width, height) => {
    setWindow(width, height);
    const expectedLayout = computeAdaptiveLayout({ width, height });
    const onClose = jest.fn();
    const onDismiss = jest.fn();
    const onOpenComplete = jest.fn();

    render(
      <SheetPresentationIos
        visible
        onClose={onClose}
        onDismiss={onDismiss}
        onOpenComplete={onOpenComplete}
        testID="wide-sheet"
        detents={[{ fraction: 1 }]}
        selection={{ fraction: 1 }}
        useSystemBackground
      >
        <Text>Wide Content</Text>
      </SheetPresentationIos>,
    );

    expect(screen.queryByTestId('wide-sheet-presentation')).toBeNull();
    const modalNode = screen.UNSAFE_getByType(Modal);
    expect(modalNode.props.transparent).toBe(true);
    expect(modalNode.props.visible).toBe(true);
    expect(modalNode.props.animationType).toBe('none');
    expect(modalNode.props.supportedOrientations).toEqual([...MODAL_SUPPORTED_ORIENTATIONS]);
    expect(modalNode.props.onDismiss).toBe(onDismiss);
    expect(modalNode.props.onShow).toBe(onOpenComplete);
    expect(modalNode.props.onRequestClose).toBe(onClose);

    const card = screen.getByTestId('wide-sheet');
    expect(StyleSheet.flatten(card.props.style)).toMatchObject({
      width: expectedLayout.dialogWidth,
      height: expectedLayout.dialogMaxHeight,
      maxHeight: expectedLayout.dialogMaxHeight,
      borderRadius: MAP_SHEET_CORNER_RADIUS,
    });
    expect(screen.getByTestId('swiftui-glass-surface')).toBeTruthy();

    fireEvent.press(screen.getByTestId('wide-sheet-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('respects custom wideWidth and wideHeight while clamping safely to window bounds', () => {
    setWindow(1024, 768);
    const ipadLayout = computeAdaptiveLayout({ width: 1024, height: 768 });

    const { rerender } = render(
      <SheetPresentationIos
        visible
        onClose={jest.fn()}
        testID="settings-wide"
        wideWidth={ipadLayout.settingsDialogWidth}
        wideHeight={ipadLayout.settingsDialogHeight}
        wideFlushContent
      >
        <Text>Split Settings</Text>
      </SheetPresentationIos>,
    );

    expect(StyleSheet.flatten(screen.getByTestId('settings-wide').props.style)).toMatchObject({
      width: 740,
      height: 600,
      maxHeight: ipadLayout.dialogMaxHeight,
    });

    setWindow(640, 580);
    const narrowWideLayout = computeAdaptiveLayout({ width: 640, height: 580 });
    rerender(
      <SheetPresentationIos
        visible
        onClose={jest.fn()}
        testID="settings-wide"
        wideWidth={800}
        wideHeight={700}
      >
        <Text>Clamped Settings</Text>
      </SheetPresentationIos>,
    );

    expect(StyleSheet.flatten(screen.getByTestId('settings-wide').props.style)).toMatchObject({
      width: 608,
      height: narrowWideLayout.dialogMaxHeight,
    });
  });

  it('blocks backdrop dismiss and onRequestClose when dismissDisabled is true on wide windows', () => {
    setWindow(1024, 768);
    const onClose = jest.fn();

    render(
      <SheetPresentationIos visible dismissDisabled onClose={onClose} testID="locked-sheet">
        <Text>Locked Content</Text>
      </SheetPresentationIos>,
    );

    const modalNode = screen.UNSAFE_getByType(Modal);
    expect(modalNode.props.onRequestClose).toBeUndefined();
    fireEvent.press(screen.getByTestId('locked-sheet-backdrop'));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('clamps wide dialog height across detent variants and works in the fallback module too', () => {
    setWindow(951, 669);
    const layout = computeAdaptiveLayout({ width: 951, height: 669 });
    const onClose = jest.fn();

    const { rerender } = render(
      <SheetPresentationFallback
        visible
        onClose={onClose}
        testID="fallback-wide"
        selection="medium"
      >
        <Text>Medium</Text>
      </SheetPresentationFallback>,
    );

    expect(StyleSheet.flatten(screen.getByTestId('fallback-wide').props.style)).toMatchObject({
      width: layout.dialogWidth,
      height: Math.round(layout.dialogMaxHeight * 0.72),
      maxHeight: layout.dialogMaxHeight,
    });

    rerender(
      <SheetPresentationFallback
        visible
        onClose={onClose}
        testID="fallback-wide"
        selection={{ height: 999 }}
      >
        <Text>Tall</Text>
      </SheetPresentationFallback>,
    );
    expect(StyleSheet.flatten(screen.getByTestId('fallback-wide').props.style)).toMatchObject({
      height: layout.dialogMaxHeight,
    });

    rerender(
      <SheetPresentationFallback
        visible
        onClose={onClose}
        testID="fallback-wide"
        selection={{ height: 120 }}
      >
        <Text>Short</Text>
      </SheetPresentationFallback>,
    );
    expect(StyleSheet.flatten(screen.getByTestId('fallback-wide').props.style)).toMatchObject({
      height: 280,
    });

    fireEvent.press(screen.getByTestId('fallback-wide-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('forwards wideWidth, wideHeight, and hideWideHeader from SettingsChildSheet.ios on wide layouts', () => {
    setWindow(1024, 768);
    render(
      <SettingsChildSheetIos
        visible
        home
        singleStage
        testID="settings-panel"
        title="Settings"
        navigation="root"
        onClose={jest.fn()}
        wrapContentInScrollView={false}
        wideWidth={740}
        wideHeight={600}
        hideWideHeader
      >
        <Text>Split Body</Text>
      </SettingsChildSheetIos>,
    );

    expect(StyleSheet.flatten(screen.getByTestId('settings-panel').props.style)).toMatchObject({
      width: 740,
      height: 600,
    });
    expect(screen.queryByTestId('settings-root-close')).toBeNull();
    expect(screen.getByText('Split Body')).toBeTruthy();
  });

  describe('floating sheet corners on iOS 26', () => {
    beforeEach(() => {
      mockPresentationCornerRadius.mockClear();
      jest.spyOn(Platform, 'Version', 'get').mockReturnValue('26.2');
      setWindow(402, 874);
    });

    it('omits presentationCornerRadius so the floating sheet stays concentric with the physical display bezel', () => {
      render(
        <SheetPresentationIos visible onClose={jest.fn()} testID="commands-sheet" useSystemBackground surfaceTint={['#000', '#111']}>
          <Text>Commands</Text>
        </SheetPresentationIos>,
      );
      expect(mockPresentationCornerRadius).not.toHaveBeenCalled();
      const surfaces = screen.UNSAFE_getAllByProps({ accessibilityHint: 'ConcentricRectangle' });
      expect(surfaces.length).toBeGreaterThan(0);
      for (const surface of surfaces) {
        expect(surface.props.corners).toEqual({
          topLeadingCorner: { concentric: true },
          topTrailingCorner: { concentric: true },
          bottomLeadingCorner: { concentric: true },
          bottomTrailingCorner: { concentric: true },
        });
      }
    });
  });
});
