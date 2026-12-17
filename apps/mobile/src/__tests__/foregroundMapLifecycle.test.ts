import React from 'react';
const mockListeners = new Set<(state: string) => void>();
const mockAppState = { currentState: 'active', addEventListener: (_: string, listener: (state: string) => void) => {
  mockListeners.add(listener); return { remove: () => mockListeners.delete(listener) };
} };
const mockCamera = { center: { latitude: 25, longitude: 121 }, pitch: 30, heading: 12, zoom: 16, altitude: 800 };
const mockSurface = { getCamera: jest.fn(async () => mockCamera), animateToRegion: jest.fn(),
  setCamera: jest.fn(), animateCamera: jest.fn(), fitToCoordinates: jest.fn() };
const mockColors = new Proxy({}, { get: (_, key) => key === 'accent' ? '#ff0000' : '#ffffff' });
jest.mock('react-native', () => ({ AppState: mockAppState, Platform: { OS: 'ios' },
  StyleSheet: { absoluteFill: {}, create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ width: 390, height: 844 }), View: 'View', Text: 'Text', Pressable: 'Pressable',
  AccessibilityInfo: { isReduceMotionEnabled: async () => false, addEventListener: () => ({ remove() {} }) },
}));
jest.mock('react-native-maps', () => ({ __esModule: true,
  default: require('react').forwardRef((props: any, ref: any) => {
    require('react').useImperativeHandle(ref, () => mockSurface);
    return require('react').createElement('NativeMap', props, props.children);
  }), Marker: 'Marker', Polyline: 'Polyline',
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('../state/PreferencesContext', () => ({ usePreferences: () => ({ dayColors: {} }),
  useTheme: () => ({ colors: mockColors, themeName: 'day' }) }));
jest.mock('../components/HitherText', () => ({ HitherText: 'Text' }));
jest.mock('../i18n', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('../utils/activityLog', () => ({ logError: jest.fn(), logEvent: jest.fn() }));
jest.mock('../native/maps', () => ({ platformizedMapLifecycle: () => () => {}, platformizedMapViewProps: () => ({}) }));
jest.mock('../native/mapTransitDefaults', () => ({ defaultMapTransitProps: () => ({}) }));
jest.mock('../utils/routeLod', () => {
  const real = jest.requireActual('../utils/routeLod');
  return { ...real, displayRoutePoints: jest.fn(real.displayRoutePoints) };
});
jest.mock('../utils/advanceRouteToCoordinate', () => {
  const real = jest.requireActual('../utils/advanceRouteToCoordinate');
  return { ...real, advanceRouteToCoordinate: jest.fn(real.advanceRouteToCoordinate) };
});
import GroupMap, { type GroupMapCameraState, type GroupMapHandle } from '../components/GroupMap';
import { displayRoutePoints } from '../utils/routeLod';
import { advanceRouteToCoordinate } from '../utils/advanceRouteToCoordinate';
import { energyObservability } from '../state/energyObservability';
const { act, create } = require('react-test-renderer');
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
function transition(state: string) {
  mockAppState.currentState = state;
  for (const listener of mockListeners) listener(state);
}

it('snaps oblique selection when requested and preserves the default camera animation', async () => {
  const ref = React.createRef<GroupMapHandle>();
  let root: ReturnType<typeof create>;
  await act(async () => { root = create(React.createElement(GroupMap, { ref, members: [] })); });
  mockSurface.animateCamera.mockClear();
  mockSurface.setCamera.mockClear();
  const point = { latitude: 25.04, longitude: 121.52 };
  act(() => ref.current?.focusOblique(point, { animated: false }));
  expect(mockSurface.setCamera).toHaveBeenCalledWith(expect.objectContaining({ pitch: 30, center: point }));
  expect(mockSurface.animateCamera).not.toHaveBeenCalled();
  act(() => ref.current?.focusOblique(point));
  expect(mockSurface.animateCamera).toHaveBeenCalledWith(expect.objectContaining({ pitch: 30 }), { duration: 320 });
  await act(async () => root!.unmount());
});

it('releases the actual map subtree, stops route projection during background updates and restores the settled camera', async () => {
  const route = Array.from({ length: 2000 }, (_, i) => ({ latitude: 25 + i * 0.00001, longitude: 121 + i * 0.00001 }));
  const cameraState: { current: GroupMapCameraState } = { current: {} };
  const draw = (points: typeof route, active = true) => React.createElement(GroupMap, {
    members: [], routePoints: points, selfCoordinates: route[0], cameraState, active,
  });
  let root: any;
  await act(async () => { root = create(draw(route)); });
  expect(root.root.findAllByType('NativeMap')).toHaveLength(1);
  const region = { latitude: 25.02, longitude: 121.02, latitudeDelta: 0.01, longitudeDelta: 0.015 };
  await act(async () => { root.root.findByType('NativeMap').props.onRegionChangeComplete(region); });
  expect(cameraState.current.camera).toEqual(mockCamera);
  const projected = (displayRoutePoints as jest.Mock).mock.calls.length;
  const advanced = (advanceRouteToCoordinate as jest.Mock).mock.calls.length;
  for (let cycle = 0; cycle < 30; cycle++) {
    await act(async () => { transition('inactive'); transition('background'); });
    expect(root.root.findAllByType('NativeMap')).toHaveLength(0);
    expect(energyObservability.workloadSnapshot().mapCount).toBe(0);
    const beforeProjection = (displayRoutePoints as jest.Mock).mock.calls.length;
    const beforeAdvance = (advanceRouteToCoordinate as jest.Mock).mock.calls.length;
    for (let i = 0; i < 10; i++) await act(async () => { root.update(draw([...route])); });
    expect((displayRoutePoints as jest.Mock).mock.calls.length).toBe(beforeProjection);
    expect((advanceRouteToCoordinate as jest.Mock).mock.calls.length).toBe(beforeAdvance);
    await act(async () => { transition('active'); transition('active'); });
    const map = root.root.findByType('NativeMap');
    expect(map.props.initialCamera).toEqual(mockCamera);
    expect(map.props.initialRegion).toEqual(region);
  }
  expect((displayRoutePoints as jest.Mock).mock.calls.length - projected).toBe(30);
  expect((advanceRouteToCoordinate as jest.Mock).mock.calls.length - advanced).toBe(30);
  expect(mockSurface.animateToRegion).not.toHaveBeenCalled();
  await act(async () => { root.update(draw(route, false)); });
  expect(root.root.findAllByType('NativeMap')).toHaveLength(0);
  await act(async () => { root.unmount(); });
  expect(mockListeners.size).toBe(0);
});

it('keeps the same native blue-dot map visible through repeated iOS system covers and accepts camera changes', async () => {
  transition('active');
  const own = { latitude: 25.01, longitude: 121.01 };
  const cameraState: { current: GroupMapCameraState } = { current: {} };
  let root: any;
  await act(async () => { root = create(React.createElement(GroupMap, {
    members: [{ userId: 'self', name: 'Self', role: 'leader', status: 'active', coordinates: own }],
    currentUserId: 'self', selfCoordinates: own, showsUserLocation: true, cameraState,
  })); });
  try {
    const original = root.root.findByType('NativeMap');
    expect(original.props.showsUserLocation).toBe(true);
    expect(root.root.findAllByType('Marker')).toHaveLength(0);
    for (let index = 0; index < 30; index += 1) {
      await act(async () => { transition('inactive'); });
      expect(root.root.findByType('NativeMap')).toBe(original);
      expect(energyObservability.workloadSnapshot().mapCount).toBe(1);
      const region = { latitude: 25 + index / 1000, longitude: 121, latitudeDelta: 0.01, longitudeDelta: 0.01 };
      await act(async () => { original.props.onRegionChangeComplete(region); });
      expect(cameraState.current.region).toEqual(region);
      await act(async () => { transition('active'); });
      expect(root.root.findByType('NativeMap')).toBe(original);
    }
    await act(async () => { transition('background'); });
    expect(root.root.findAllByType('NativeMap')).toHaveLength(0);
  } finally {
    await act(async () => { root.unmount(); });
    transition('active');
  }
  expect(mockListeners.size).toBe(0);
});

it('moves the drawn route head only when the self position leaves the display tolerance or changes segment', async () => {
  transition('active');
  const route = [
    { latitude: 25, longitude: 121 },
    { latitude: 25.01, longitude: 121 },
    { latitude: 25.01, longitude: 121.01 },
  ];
  const northMeters = (meters: number) => ({ latitude: 25 + meters / 110_540, longitude: 121 });
  const draw = (self: { latitude: number; longitude: number }) => React.createElement(GroupMap, {
    members: [], routePoints: route, selfCoordinates: self, cameraState: { current: {} },
  });
  let root: any;
  await act(async () => { root = create(draw(northMeters(100))); });
  await act(async () => { root.root.findByType('NativeMap').props.onRegionChangeComplete(
    { latitude: 25.005, longitude: 121.005, latitudeDelta: 0.01, longitudeDelta: 0.015 }); });
  const polyline = () => root.root.findByType('Polyline').props.coordinates;
  const settled = polyline();
  const projections = (displayRoutePoints as jest.Mock).mock.calls.length;

  await act(async () => { root.update(draw(northMeters(102))); });
  expect(polyline()).toBe(settled);
  expect((displayRoutePoints as jest.Mock).mock.calls.length).toBe(projections);

  await act(async () => { root.update(draw(northMeters(140))); });
  expect(polyline()).not.toBe(settled);
  expect(polyline()[0].latitude).toBeCloseTo(northMeters(140).latitude, 7);

  await act(async () => { root.update(draw({ latitude: 25.01 - 3 / 110_540, longitude: 121 })); });
  const beforeCorner = (displayRoutePoints as jest.Mock).mock.calls.length;
  const pastCorner = { latitude: 25.01, longitude: 121.00003 };
  await act(async () => { root.update(draw(pastCorner)); });
  expect((displayRoutePoints as jest.Mock).mock.calls.length).toBe(beforeCorner + 1);
  expect(polyline()).toEqual([pastCorner, route[2]]);
  await act(async () => { root.unmount(); });
});
