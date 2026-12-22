import React from 'react';
import * as Reanimated from 'react-native-reanimated';
import { Dimensions, Modal, StyleSheet, View } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { translate, type TranslationKey } from '../i18n';
import { DepartureFlow } from '../screens/MapScreen/components/DepartureFlow';
import { RollCallModal, type RollCallModalProps } from '../screens/MapScreen/components/RollCallModal';
import { rollCallDemoStartedAt, startRollCallDemo } from '../state/rollCallDemo';
import { computeAdaptiveLayout, MODAL_SUPPORTED_ORIENTATIONS } from '../utils/adaptiveLayout';
import { buildRollCall, type RollCallMember } from '../utils/rollCall';

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../state/PreferencesContext', () => {
  const { themes } = jest.requireActual<typeof import('../theme')>('../theme');
  return {
    usePreferences: () => ({ textScale: 1 }),
    useTheme: () => ({ colors: themes.night, themeName: 'night' }),
  };
});
jest.mock('../api/client', () => ({ sendCommand: jest.fn(), setDestinationMeetTime: jest.fn() }));
jest.mock('../native', () => ({ notifications: { scheduleLocalNotification: jest.fn() } }));
jest.mock('../components/SwiftUIGlassSurface', () => ({ __esModule: true, default: 'Glass' }));
jest.mock('../components/NativeGlassButton', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const { Pressable, Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    __esModule: true,
    default: ({ label, onPress, testID }: { label: string; onPress: () => void; testID: string }) =>
      createElement(Pressable, { onPress, testID, accessibilityRole: 'button' }, createElement(Text, null, label)),
  };
});

const t = (key: TranslationKey, params?: Record<string, string | number>) => translate('zh', key, params);
const ORIGIN = { latitude: 25.0339, longitude: 121.5645 };
const NOW = Date.parse('2026-12-12T03:00:00.000Z');
const fresh = new Date(NOW - 5_000).toISOString();
const north = (meters: number) => ({ latitude: ORIGIN.latitude + meters / 111_195, longitude: ORIGIN.longitude });

function rollCall(arrived: readonly string[]) {
  const members: RollCallMember[] = [
    { userId: 'a', name: '曉雯', coordinates: north(10), capturedAt: fresh },
    { userId: 'b', name: 'Ken', coordinates: north(arrived.includes('b') ? 10 : 400), capturedAt: fresh },
    { userId: 'c', name: '小林', coordinates: north(140), capturedAt: new Date(NOW - 18 * 60_000).toISOString() },
    { userId: 'd', name: 'Mika', coordinates: north(arrived.includes('d') ? 10 : 260), capturedAt: fresh },
  ];
  return buildRollCall(members, ORIGIN, NOW, 50);
}

function modal(overrides: Partial<RollCallModalProps> = {}): RollCallModalProps {
  return {
    originTitle: '台北 101',
    rollCall: rollCall([]),
    meetAtMs: NOW + 3 * 60_000 - 1,
    nowMs: NOW,
    isLeader: true,
    canReportLate: false,
    t,
    onPostpone: jest.fn(),
    onDepart: jest.fn(),
    onRunningLate: jest.fn(),
    onClosed: jest.fn(),
    ...overrides,
  };
}

const names = () => screen.getAllByText(/^(曉雯|Ken|小林|Mika)$/).map(node => node.props.children);

describe('roll call card', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('lists who is still missing, nearest first, above the collapsible arrived section', () => {
    render(<RollCallModal {...modal()} />);
    expect(screen.getByText('集合點名')).toBeTruthy();
    expect(screen.getByText('1 / 4 已到 · 還剩 3 分鐘')).toBeTruthy();
    expect(screen.getByText('集合處：台北 101')).toBeTruthy();
    expect(screen.getByLabelText('1 / 4 位成員已到集合處')).toBeTruthy();
    expect(names()).toEqual(['Mika', 'Ken', '小林', '曉雯']);
    expect(screen.getByText('位置太舊 · 18 分鐘前')).toBeTruthy();

    fireEvent.press(screen.getByText('已到 (1)'));
    expect(names()).toEqual(['Mika', 'Ken', '小林']);
    fireEvent.press(screen.getByText('已到 (1)'));
    expect(names()).toEqual(['Mika', 'Ken', '小林', '曉雯']);
  });

  it('moves a member to the arrived section as soon as their location lands at the origin', () => {
    const props = modal();
    render(<RollCallModal {...props} />);
    screen.rerender(<RollCallModal {...props} rollCall={rollCall(['d'])} />);
    expect(screen.getByText('2 / 4 已到 · 還剩 3 分鐘')).toBeTruthy();
    expect(screen.getByText('已到 (2)')).toBeTruthy();
    expect(names()).toEqual(['Ken', '小林', '曉雯', 'Mika']);
  });

  it('gives the leader postpone and depart, and closes after either', () => {
    const props = modal();
    render(<RollCallModal {...props} />);
    expect(screen.queryByText('關閉')).toBeNull();
    fireEvent.press(screen.getByText('出發'));
    expect(props.onDepart).toHaveBeenCalledTimes(1);
    expect(props.onClosed).toHaveBeenCalledTimes(1);

    const postpone = modal();
    render(<RollCallModal {...postpone} />);
    fireEvent.press(screen.getByText('延後 5 分'));
    expect(postpone.onPostpone).toHaveBeenCalledTimes(1);
    expect(postpone.onClosed).toHaveBeenCalledTimes(1);
  });

  it('lets a member who is still on the way say they will be late', () => {
    const late = modal({ isLeader: false, canReportLate: true });
    render(<RollCallModal {...late} />);
    expect(screen.queryByText('出發')).toBeNull();
    fireEvent.press(screen.getByText('我會晚到'));
    expect(late.onRunningLate).toHaveBeenCalledTimes(1);
    expect(late.onClosed).toHaveBeenCalledTimes(1);

    const arrived = modal({ isLeader: false, canReportLate: false });
    render(<RollCallModal {...arrived} />);
    expect(screen.queryByText('我會晚到')).toBeNull();
    fireEvent.press(screen.getByText('關閉'));
    expect(arrived.onClosed).toHaveBeenCalledTimes(1);
  });

  it('marks a new arrival in its row, then counts it once its check reaches the ring', async () => {
    jest.useFakeTimers();
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(false);
    jest.spyOn(View.prototype as unknown as { measureInWindow: (callback: (...rect: number[]) => void) => void }, 'measureInWindow')
      .mockImplementation(callback => callback(0, 0, 40, 40));
    const props = modal();
    render(<RollCallModal {...props} />);
    screen.rerender(<RollCallModal {...props} rollCall={rollCall(['d'])} />);
    expect(screen.getByText('1 / 4 已到 · 還剩 3 分鐘')).toBeTruthy();
    expect(screen.getAllByText('已到')).toHaveLength(2);
    expect(screen.getByText('已到 (1)')).toBeTruthy();

    await act(async () => {
      jest.advanceTimersByTime(220);
    });
    expect(screen.getByText('2 / 4 已到 · 還剩 3 分鐘')).toBeTruthy();
    expect(screen.getByText('已到 (2)')).toBeTruthy();
    expect(names()).toEqual(['Ken', '小林', '曉雯', 'Mika']);
  });

  it('supports landscape orientations on the modal', () => {
    render(<RollCallModal {...modal()} />);
    const modalNode = screen.UNSAFE_getByType(Modal);
    expect(modalNode.props.supportedOrientations).toEqual([...MODAL_SUPPORTED_ORIENTATIONS]);
    expect(modalNode.props.supportedOrientations).toContain('landscape');
  });

  it('keeps compact centered layout on phone widths and uses a centered rectangular dialog on wide windows', () => {
    const initialWindow = Dimensions.get('window');
    try {
      Dimensions.set({ window: { width: 390, height: 844, scale: 3, fontScale: 1 } });
      const props = modal();
      const { rerender } = render(<RollCallModal {...props} />);
      expect(StyleSheet.flatten(screen.getByTestId('roll-call-container').props.style)).toMatchObject({
        alignItems: 'center',
        justifyContent: 'center',
      });
      expect(StyleSheet.flatten(screen.getByTestId('roll-call-card-frame').props.style)).toMatchObject({
        width: '100%',
        maxWidth: 420,
      });

      const ipadLayout = computeAdaptiveLayout({ width: 1024, height: 768 });
      expect(ipadLayout.rollCallWidth).toBe(420);
      act(() => {
        Dimensions.set({ window: { width: 1024, height: 768, scale: 2, fontScale: 1 } });
      });
      rerender(<RollCallModal {...props} gatheringHeight={120} />);
      expect(StyleSheet.flatten(screen.getByTestId('roll-call-container').props.style)).toMatchObject({
        alignItems: 'center',
        justifyContent: 'center',
        paddingTop: ipadLayout.topEdge,
        paddingBottom: ipadLayout.bottomEdge,
      });
      expect(StyleSheet.flatten(screen.getByTestId('roll-call-card-frame').props.style)).toMatchObject({
        width: 420,
        maxWidth: 420,
      });
      expect(StyleSheet.flatten(screen.getByTestId('roll-call-card').props.style)).toMatchObject({
        maxHeight: ipadLayout.dialogMaxHeight,
        paddingHorizontal: 22,
      });

      const duoLayout = computeAdaptiveLayout({ width: 951, height: 669 });
      expect(duoLayout.rollCallWidth).toBe(390);
      act(() => {
        Dimensions.set({ window: { width: 951, height: 669, scale: 3, fontScale: 1 } });
      });
      rerender(<RollCallModal {...props} />);
      expect(StyleSheet.flatten(screen.getByTestId('roll-call-container').props.style)).toMatchObject({
        alignItems: 'center',
        justifyContent: 'center',
      });
      expect(StyleSheet.flatten(screen.getByTestId('roll-call-card-frame').props.style)).toMatchObject({
        width: 390,
        maxWidth: 390,
      });

      const lowHeightLayout = computeAdaptiveLayout({ width: 720, height: 440 });
      act(() => {
        Dimensions.set({ window: { width: 720, height: 440, scale: 2, fontScale: 1 } });
      });
      rerender(<RollCallModal {...props} />);
      expect(StyleSheet.flatten(screen.getByTestId('roll-call-container').props.style)).toMatchObject({
        alignItems: 'center',
        justifyContent: 'center',
      });
      expect(StyleSheet.flatten(screen.getByTestId('roll-call-card-frame').props.style)).toMatchObject({
        width: lowHeightLayout.rollCallWidth,
        maxWidth: lowHeightLayout.rollCallWidth,
      });
      expect(StyleSheet.flatten(screen.getByTestId('roll-call-card').props.style)).toMatchObject({
        maxHeight: lowHeightLayout.dialogMaxHeight,
        paddingHorizontal: 22,
      });

      fireEvent.press(screen.getByTestId('roll-call-backdrop'));
      expect(props.onClosed).toHaveBeenCalledTimes(1);
    } finally {
      act(() => {
        Dimensions.set({ window: initialWindow });
      });
    }
  });
});

describe('roll-call QA scenario', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('plays the scripted group on the map until the leader closes it', () => {
    jest.useFakeTimers({ now: NOW });
    startRollCallDemo(NOW);
    render(
      <DepartureFlow groupId="group" userId="me" canLead scopeId={null} members={[]} destinations={[]}
        dailyAccommodations={[]} departureDate={null} tripDays={null} session={null} defaultRedMinutes={5}
        t={t} departNow={jest.fn()} />,
    );
    expect(screen.getByText('2 / 6 已到 · 還剩 4 分鐘')).toBeTruthy();
    expect(screen.getByText('集合處：台北 101')).toBeTruthy();
    act(() => {
      jest.advanceTimersByTime(4_250);
    });
    expect(screen.getByText('3 / 6 已到 · 還剩 4 分鐘')).toBeTruthy();
    act(() => {
      jest.advanceTimersByTime(6_500);
    });
    expect(screen.getByText('5 / 6 已到 · 還剩 4 分鐘')).toBeTruthy();
    expect(screen.getByText('小林')).toBeTruthy();

    fireEvent.press(screen.getByText('出發'));
    expect(rollCallDemoStartedAt()).toBeNull();
    expect(screen.queryByText('集合點名')).toBeNull();
  });
});
