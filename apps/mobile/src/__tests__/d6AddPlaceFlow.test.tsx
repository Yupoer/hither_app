import React from 'react';
import { Dimensions, Keyboard, StyleSheet, View } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { D6AddPlace, D6StopCard } from '../screens/MapScreen/components/D6StopCards';
import { createArrivalRadiusPreview } from '../components/arrivalRadiusPreview';

const mockSheet = jest.fn();

jest.mock('../components/SheetPresentation', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  return {
    __esModule: true,
    PRESENTED_SHEET_CONTENT_TOP: 0,
    default: (props: { visible: boolean; children: React.ReactNode }) => {
      mockSheet(props);
      return props.visible ? createElement('SheetPresentation', null, props.children) : null;
    },
  };
});
jest.mock('../components/AppText', () => {
  const { Text, TextInput } = jest.requireActual<typeof import('react-native')>('react-native');
  return { AppText: Text, AppTextInput: TextInput };
});
jest.mock('../components/HitherText', () => ({ HitherText: jest.requireActual<typeof import('react-native')>('react-native').Text }));
jest.mock('../components/OverflowMarquee', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return { __esModule: true, default: ({ text }: { text: string }) => createElement(Text, null, text) };
});
jest.mock('../state/PreferencesContext', () => {
  const { themes } = jest.requireActual<typeof import('../theme')>('../theme');
  return { useTheme: () => ({ colors: themes.night, themeName: 'night' }) };
});
jest.mock('../components/MotionView', () => ({ MotionView: jest.requireActual<typeof import('react-native')>('react-native').View }));
jest.mock('../components/MotionPressable', () => ({ __esModule: true, default: jest.requireActual<typeof import('react-native')>('react-native').Pressable }));
jest.mock('../components/SystemToggle', () => ({ __esModule: true, default: jest.requireActual<typeof import('react-native')>('react-native').View }));
jest.mock('../components/SwiftUIGlassSurface', () => ({ __esModule: true, default: jest.requireActual<typeof import('react-native')>('react-native').View }));
jest.mock('../components/SheetHeaderAction', () => ({ __esModule: true, default: jest.requireActual<typeof import('react-native')>('react-native').Pressable }));
jest.mock('../components/ScrollEdgeFade', () => {
  const { ScrollView } = jest.requireActual<typeof import('react-native')>('react-native');
  return { EdgeFadeScrollView: ScrollView, ScrollEdgeFade: 'ScrollEdgeFade' };
});
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
jest.mock('@react-native-community/slider', () => ({ __esModule: true, default: 'Slider' }));
jest.mock('react-native-gesture-handler', () => {
  const tap = { numberOfTaps: () => tap, runOnJS: () => tap, onEnd: () => tap };
  return { Gesture: { Tap: () => tap }, GestureDetector: ({ children }: { children: React.ReactNode }) => children };
});
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, right: 0, bottom: 34, left: 0 }) }));
jest.mock('../native', () => ({ maps: { searchPlaces: jest.fn(async () => []) } }));
jest.mock('../state/foregroundUi', () => ({ useVisibleUi: () => true }));
jest.mock('../utils/haptics', () => ({ lightTap: jest.fn() }));
jest.mock('../screens/MapScreen/components/D6HomeChrome', () => ({
  D6_ACCENT: '#4C6FFF',
  D6IconButton: 'D6IconButton',
  D6Surface: 'D6Surface',
  d6ChromeStyles: { text: {}, primary: {}, softButton: {} },
}));

const PLACE = { id: 'place-1', name: 'Coffee stop', address: '1 Long Address Road, A Very Long District, City', coordinates: { latitude: 25, longitude: 121 } };

function renderAdd(overrides: Partial<React.ComponentProps<typeof D6AddPlace>> = {}) {
  const props: React.ComponentProps<typeof D6AddPlace> = {
    session: { day: 1, stay: false, placement: { kind: 'last' } },
    place: PLACE, title: PLACE.name, favoritePlaces: [], tripDays: 2, stops: [], color: '#4C6FFF',
    canEdit: true, canSetStay: false, quota: false, favorite: false, favoriteBusy: false, busy: false,
    sheetVisible: true, onSheetDismiss: jest.fn(), zh: false, onClose: jest.fn(), onCenter: jest.fn(), onPick: jest.fn(),
    onClearPlace: jest.fn(), onVisibleBand: jest.fn(), onTitle: jest.fn(), onDay: jest.fn(), onPlacement: jest.fn(),
    onStay: jest.fn(), onFavorite: jest.fn(), onImport: jest.fn(), onCommit: jest.fn(),
    ...overrides,
  };
  render(<D6AddPlace {...props} />);
  return props;
}

function lastDetents(): readonly { height?: number; fraction?: number }[] {
  return mockSheet.mock.calls.filter(([props]) => props.testID === 'd6-add-sheet').at(-1)![0].detents;
}

function lastStopSheetProps() {
  return mockSheet.mock.calls.filter(([props]) => props.testID === 'd6-stop-sheet').at(-1)![0];
}

beforeEach(() => {
  jest.useFakeTimers();
  mockSheet.mockClear();
  Dimensions.set({ window: { width: 390, height: 844, scale: 3, fontScale: 1 } });
});
afterEach(() => { jest.useRealTimers(); });

const radiusPreview = createArrivalRadiusPreview();

function StopCard({
  onIcon,
  ...overrides
}: { onIcon: (emoji: string) => Promise<boolean> } & Partial<React.ComponentProps<typeof D6StopCard>>) {
  const [edit, setEdit] = React.useState<React.ComponentProps<typeof D6StopCard>['edit']>(overrides.edit ?? null);
  return (
    <D6StopCard visible onDismiss={jest.fn()} color="#4C6FFF" zh current={false} canEdit canSetStay={false} stays={false} busy={false}
      stop={{ id: 'stop-1', title: 'Hotel', day: 1, order: 0, emoji: '📍', coordinates: PLACE.coordinates }}
      edit={edit} onEdit={setEdit} radius={50} radiusPreview={radiusPreview} onRadius={jest.fn()}
      travelMode="auto" modeEtas={{ walk: null, transit: null, drive: null, bicycle: null }} onMode={jest.fn()} onTime={jest.fn(async () => true)}
      onIcon={onIcon} onStay={jest.fn(async () => true)} onClose={jest.fn()} onMaps={jest.fn()} onDelete={jest.fn()}
      {...overrides} />
  );
}

describe('stop card', () => {
  it('changes the icon from the place tile in the centered picker instead of an icon row', () => {
    const onIcon = jest.fn(async () => true);
    render(<StopCard onIcon={onIcon} />);
    expect(screen.queryByText('圖標')).toBeNull();
    fireEvent.press(screen.getByTestId('d6-stop-icon'));
    expect(screen.getByTestId('d6-stop-icon-menu')).toBeTruthy();
    fireEvent.press(screen.getByTestId('d6-stop-icon-✈️'));
    expect(onIcon).toHaveBeenCalledWith('✈️');
    expect(screen.queryByTestId('d6-stop-icon-menu')).toBeNull();
  });

  it('runs its scroll content to the sheet edge and still clears the home indicator at the end', () => {
    render(<StopCard onIcon={jest.fn(async () => true)} />);
    expect(mockSheet.mock.lastCall![0].contentToBottomEdge).toBe(true);
    expect(StyleSheet.flatten(screen.getByTestId('d6-stop-card').props.style).paddingBottom).toBeUndefined();
    expect(StyleSheet.flatten(screen.getByTestId('d6-stop-scroll').props.contentContainerStyle).paddingBottom).toBeGreaterThan(34);
  });

  it('omits the generic stop title row and done button while preserving maps, close, history, and delete actions', () => {
    const onMaps = jest.fn();
    const onClose = jest.fn();
    const onHistory = jest.fn();
    const onDelete = jest.fn();
    const { rerender } = render(
      <StopCard onIcon={jest.fn(async () => true)} onMaps={onMaps} onClose={onClose} onHistory={onHistory} onDelete={onDelete} />,
    );
    expect(screen.queryByText('集合點')).toBeNull();
    expect(screen.queryByText('Stop')).toBeNull();
    expect(screen.queryByTestId('d6-stop-done')).toBeNull();
    expect(screen.getByText('Hotel')).toBeTruthy();
    expect(screen.getByText('抵達紀錄')).toBeTruthy();
    expect(screen.getByText('刪除')).toBeTruthy();
    fireEvent.press(screen.getByTestId('d6-stop-maps'));
    fireEvent.press(screen.getByTestId('d6-stop-close'));
    expect(onMaps).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(<StopCard onIcon={jest.fn(async () => true)} zh={false} canEdit={false} />);
    expect(screen.queryByText('Stop')).toBeNull();
    expect(screen.queryByTestId('d6-stop-done')).toBeNull();
    expect(screen.queryByTestId('d6-stop-actions')).toBeNull();
  });

  it('fits the compact detent tightly to measured content, clamps bounds, and expands for inline editors', () => {
    render(<StopCard onIcon={jest.fn(async () => true)} />);
    const windowHeight = Dimensions.get('window').height;
    const maxStopHeight = Math.round(windowHeight * 0.87);
    expect(lastStopSheetProps().detents[0]).toEqual({ height: expect.any(Number) });
    expect(lastStopSheetProps().detents[1]).toEqual({ fraction: 0.87 });
    expect(lastStopSheetProps().selection).toEqual(lastStopSheetProps().detents[0]);

    const header = screen.getByTestId('d6-stop-header');
    const scroll = screen.getByTestId('d6-stop-scroll');
    act(() => {
      header.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 358, height: 60 } } });
      scroll.props.onContentSizeChange(358, 190);
      jest.advanceTimersByTime(200);
    });
    expect(lastStopSheetProps().detents).toEqual([{ height: 266 }, { fraction: 0.87 }]);
    expect(lastStopSheetProps().selection).toEqual({ height: 266 });

    act(() => {
      scroll.props.onContentSizeChange(358, 80);
      jest.advanceTimersByTime(200);
    });
    expect(lastStopSheetProps().detents).toEqual([{ height: 200 }, { fraction: 0.87 }]);

    act(() => {
      scroll.props.onContentSizeChange(358, 900);
      jest.advanceTimersByTime(200);
    });
    expect(lastStopSheetProps().detents).toEqual([{ height: maxStopHeight }, { fraction: 0.87 }]);

    act(() => {
      scroll.props.onContentSizeChange(358, 190);
      jest.advanceTimersByTime(200);
    });
    expect(lastStopSheetProps().selection).toEqual({ height: 266 });

    fireEvent.press(screen.getByTestId('d6-stop-icon'));
    expect(lastStopSheetProps().selection).toEqual({ height: 266 });
    fireEvent.press(screen.getAllByLabelText('關閉圖示選擇器')[0]);

    fireEvent.press(screen.getByLabelText('集合出發時間'));
    expect(lastStopSheetProps().selection).toEqual({ fraction: 0.87 });
    act(() => {
      scroll.props.onContentSizeChange(358, 520);
      jest.advanceTimersByTime(200);
    });
    expect(lastStopSheetProps().detents[0]).toEqual({ height: 266 });

    fireEvent.press(screen.getByLabelText('集合出發時間'));
    expect(lastStopSheetProps().selection).toEqual({ height: 266 });

    act(() => {
      lastStopSheetProps().onSelectionChange({ fraction: 0.87 });
      scroll.props.onContentSizeChange(358, 520);
      jest.advanceTimersByTime(150);
    });
    expect(lastStopSheetProps().selection).toEqual({ height: 266 });
    expect(lastStopSheetProps().detents[0]).toEqual({ height: 266 });
  });
});

describe('add place flow', () => {
  it('fits the confirm sheet to the measured fields, hides the drag indicator, and caps height at half-screen', () => {
    const props = renderAdd();
    const opening = lastDetents()[0].height!;
    const windowHeight = Dimensions.get('window').height;
    expect(opening).toBe(Math.round(windowHeight * 0.42));
    expect(mockSheet.mock.calls.filter(([p]) => p.testID === 'd6-add-sheet').at(-1)![0].dragIndicator).toBe('hidden');
    const fields = screen.getByTestId('d6-add-fields-scroll');
    const frame = screen.getByTestId('d6-add-fields');
    act(() => {
      frame.props.onLayout({ nativeEvent: { layout: { y: 80, height: 180, x: 0, width: 300 } } });
      fields.props.onContentSizeChange(300, 210);
      jest.advanceTimersByTime(200);
    });
    expect(lastDetents()[0].height).toBe(opening + 30);
    expect(props.onVisibleBand).toHaveBeenLastCalledWith({ top: expect.any(Number), bottom: windowHeight - (opening + 30) });
  });

  it('keeps the sheet height while the keyboard is up', () => {
    const listeners = new Map<string, () => void>();
    jest.spyOn(Keyboard, 'addListener').mockImplementation(((event: string, listener: () => void) => {
      listeners.set(event, listener);
      return { remove: jest.fn() };
    }) as unknown as typeof Keyboard.addListener);
    renderAdd();
    const opening = lastDetents()[0].height!;
    const fields = screen.getByTestId('d6-add-fields-scroll');
    const frame = screen.getByTestId('d6-add-fields');
    act(() => {
      listeners.get('keyboardWillShow')!();
      frame.props.onLayout({ nativeEvent: { layout: { y: 120, height: 100, x: 0, width: 300 } } });
      fields.props.onContentSizeChange(300, 360);
      jest.advanceTimersByTime(200);
    });
    expect(lastDetents()[0].height).toBe(opening);
  });

  it('shows at most four suggestion rows before the list scrolls', () => {
    renderAdd({ place: null });
    fireEvent(screen.getByTestId('map-search-input'), 'focus');
    const list = screen.UNSAFE_getAllByType(View).find(node => StyleSheet.flatten(node.props.style)?.maxHeight != null);
    expect(StyleSheet.flatten(list!.props.style).maxHeight).toBe(48 * 4 + 8);
  });

  it('dismisses the keyboard and suggestions when tapping outside the search field', () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    renderAdd({ place: null });
    expect(screen.queryByTestId('d6-add-search-backdrop')).toBeNull();
    fireEvent(screen.getByTestId('map-search-input'), 'focus');
    fireEvent.press(screen.getByTestId('d6-add-search-backdrop'));
    expect(dismiss).toHaveBeenCalled();
    expect(screen.queryByTestId('d6-add-search-backdrop')).toBeNull();
  });

  it('starts a new search from the search bar while a place sheet is showing', () => {
    const props = renderAdd();
    fireEvent(screen.getByTestId('map-search-input'), 'focus');
    expect(props.onClearPlace).toHaveBeenCalledTimes(1);
  });

  it('opens the centered icon picker modal with expanded options when tapping the place icon and reports the chosen emoji', () => {
    const onEmoji = jest.fn();
    renderAdd({ onEmoji });
    expect(screen.queryByTestId('d6-add-icon-menu')).toBeNull();
    fireEvent.press(screen.getByTestId('d6-add-icon'));
    expect(screen.getByTestId('d6-add-icon-menu')).toBeTruthy();
    expect(screen.getByTestId('d6-add-icon-✈️')).toBeTruthy();
    expect(screen.getByTestId('d6-add-icon-♨️')).toBeTruthy();
    fireEvent.press(screen.getByTestId('d6-add-icon-🍜'));
    expect(onEmoji).toHaveBeenCalledWith('🍜');
    expect(screen.queryByTestId('d6-add-icon-menu')).toBeNull();
  });

  it('opens inline name editing from the dedicated edit button', () => {
    renderAdd();
    expect(screen.queryByTestId('confirm-place-name')).toBeNull();
    fireEvent.press(screen.getByTestId('d6-place-edit-button'));
    expect(screen.getByTestId('confirm-place-name')).toBeTruthy();
  });

  it('shrinks the confirm sheet below the initial height for short content and expands up to the 46% cap', () => {
    const props = renderAdd({ tripDays: 1, canEdit: false, canSetStay: false });
    const windowHeight = Dimensions.get('window').height;
    const opening = lastDetents()[0].height!;
    const maxCap = Math.round(windowHeight * 0.46);
    expect(opening).toBe(Math.round(windowHeight * 0.42));

    const header = screen.getByTestId('d6-add-header');
    const fields = screen.getByTestId('d6-add-fields-scroll');
    const footer = screen.getByTestId('d6-add-footer');
    act(() => {
      header.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 350, height: 70 } } });
      fields.props.onContentSizeChange(350, 92);
      footer.props.onLayout({ nativeEvent: { layout: { x: 0, y: 162, width: 350, height: 74 } } });
      jest.advanceTimersByTime(200);
    });
    expect(lastDetents()[0].height).toBe(254);
    expect(lastDetents()[0].height).toBeLessThan(opening);
    expect(props.onVisibleBand).toHaveBeenLastCalledWith({ top: expect.any(Number), bottom: windowHeight - 254 });

    act(() => {
      fields.props.onContentSizeChange(350, 340);
      jest.advanceTimersByTime(200);
    });
    expect(lastDetents()[0].height).toBe(maxCap);

    act(() => {
      header.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 350, height: 30 } } });
      fields.props.onContentSizeChange(350, 20);
      footer.props.onLayout({ nativeEvent: { layout: { x: 0, y: 50, width: 350, height: 30 } } });
      jest.advanceTimersByTime(200);
    });
    expect(lastDetents()[0].height).toBe(140);
  });

  it('re-fits the confirm sheet when error clears, stay toggles, or switching to a shorter place', () => {
    const baseProps: React.ComponentProps<typeof D6AddPlace> = {
      session: { day: 1, stay: false, placement: { kind: 'last' } },
      place: PLACE, title: PLACE.name, favoritePlaces: [], tripDays: 2, stops: [], color: '#4C6FFF',
      canEdit: true, canSetStay: true, quota: false, favorite: false, favoriteBusy: false, busy: false,
      sheetVisible: true, onSheetDismiss: jest.fn(), zh: false, error: 'Failed to add',
      onClose: jest.fn(), onCenter: jest.fn(), onPick: jest.fn(), onClearPlace: jest.fn(), onVisibleBand: jest.fn(),
      onTitle: jest.fn(), onDay: jest.fn(), onPlacement: jest.fn(), onStay: jest.fn(), onFavorite: jest.fn(),
      onImport: jest.fn(), onCommit: jest.fn(),
    };
    const { rerender } = render(<D6AddPlace {...baseProps} />);
    act(() => {
      screen.getByTestId('d6-add-header').props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 350, height: 72 } } });
      screen.getByTestId('d6-add-fields-scroll').props.onContentSizeChange(350, 150);
      screen.getByTestId('d6-add-error').props.onLayout({ nativeEvent: { layout: { x: 0, y: 222, width: 350, height: 24 } } });
      screen.getByTestId('d6-add-footer').props.onLayout({ nativeEvent: { layout: { x: 0, y: 246, width: 350, height: 74 } } });
      jest.advanceTimersByTime(200);
    });
    expect(lastDetents()[0].height).toBe(338);

    rerender(<D6AddPlace {...baseProps} error={null} />);
    act(() => {
      jest.advanceTimersByTime(200);
    });
    expect(lastDetents()[0].height).toBe(314);

    rerender(<D6AddPlace {...baseProps} error={null} session={{ ...baseProps.session, stay: true }} />);
    act(() => {
      screen.getByTestId('d6-add-fields-scroll').props.onContentSizeChange(350, 110);
      jest.advanceTimersByTime(200);
    });
    expect(lastDetents()[0].height).toBe(274);

    const shorterPlace = { ...PLACE, id: 'place-2', name: 'Cafe' };
    rerender(<D6AddPlace {...baseProps} error={null} place={shorterPlace} title={shorterPlace.name} />);
    act(() => {
      screen.getByTestId('d6-add-header').props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 350, height: 60 } } });
      screen.getByTestId('d6-add-fields-scroll').props.onContentSizeChange(350, 90);
      screen.getByTestId('d6-add-footer').props.onLayout({ nativeEvent: { layout: { x: 0, y: 150, width: 350, height: 74 } } });
      jest.advanceTimersByTime(200);
    });
    expect(lastDetents()[0].height).toBe(242);
  });
});
