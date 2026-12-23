import React from 'react';
const mockListeners = new Set<{ type: string; listener: (state?: string) => void }>();
const mockAppState = { currentState: 'active', addEventListener: (type: string, listener: (state?: string) => void) => {
  const entry = { type, listener };
  mockListeners.add(entry); return { remove: () => mockListeners.delete(entry) };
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
jest.mock('../native/maps', () => ({ platformizedMapLifecycle: () => () => {},
  platformizedMapViewProps: (options: { onMapRendered?: () => void }) => ({ onMapLoaded: options.onMapRendered }) }));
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
  for (const { type, listener } of [...mockListeners]) if (type === 'change') listener(state);
}
function memoryWarning() {
  for (const { type, listener } of [...mockListeners]) if (type === 'memoryWarning') listener();
}
const cover = (root: any) => root.root.findAll((node: any) => node.props.testID === 'group-map-reveal-cover');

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

it('keeps the same native map frozen in background and reprojects the route once only when it changed', async () => {
  transition('active');
  const route = Array.from({ length: 2000 }, (_, i) => ({ latitude: 25 + i * 0.00001, longitude: 121 + i * 0.00001 }));
  const peer = (latitude: number) => ({ userId: 'peer', name: 'Peer', role: 'follower' as const, status: 'active' as const,
    coordinates: { latitude, longitude: 121 } });
  const cameraState: { current: GroupMapCameraState } = { current: {} };
  const draw = (points: typeof route, latitude = 25, active = true) => React.createElement(GroupMap, {
    members: [peer(latitude)], routePoints: points, selfCoordinates: route[0], cameraState, active, showsUserLocation: true,
  });
  let root: any;
  await act(async () => { root = create(draw(route)); });
  const original = root.root.findByType('NativeMap');
  const region = { latitude: 25.02, longitude: 121.02, latitudeDelta: 0.01, longitudeDelta: 0.015 };
  await act(async () => { original.props.onRegionChangeComplete(region); });
  expect(cameraState.current.camera).toEqual(mockCamera);
  mockSurface.animateToRegion.mockClear();
  const projections = () => (displayRoutePoints as jest.Mock).mock.calls.length;
  const advances = () => (advanceRouteToCoordinate as jest.Mock).mock.calls.length;
  const startProjections = projections();
  const startAdvances = advances();
  let routeNow = route;
  for (let cycle = 0; cycle < 30; cycle++) {
    await act(async () => { transition('inactive'); transition('background'); });
    const frozen = root.root.findByType('NativeMap');
    expect(frozen).toBe(original);
    expect(frozen.props.showsUserLocation).toBe(false);
    expect(energyObservability.workloadSnapshot().mapCount).toBe(1);
    const frozenProps = frozen.props;
    const frozenMarkers = root.root.findAllByType('Marker').map((marker: any) => marker.props.coordinate);
    const before = projections();
    for (let i = 0; i < 10; i++) {
      routeNow = [...route];
      await act(async () => { root.update(draw(routeNow, 25 + cycle / 100 + i / 1000)); });
    }
    expect(root.root.findByType('NativeMap').props).toBe(frozenProps);
    expect(root.root.findAllByType('Marker').map((marker: any) => marker.props.coordinate)).toEqual(frozenMarkers);
    expect(projections()).toBe(before);
    await act(async () => { transition('active'); transition('active'); });
    const resumed = root.root.findByType('NativeMap');
    expect(resumed).toBe(original);
    expect(resumed.props.showsUserLocation).toBe(true);
    expect(cover(root)).toHaveLength(0);
  }
  expect(projections() - startProjections).toBe(30);
  expect(advances() - startAdvances).toBe(30);
  await act(async () => { transition('background'); });
  await act(async () => { transition('active'); });
  expect(projections() - startProjections).toBe(30);
  const moved = { ...region, latitude: 25.03 };
  await act(async () => { transition('background'); });
  await act(async () => { original.props.onRegionChangeComplete(moved); });
  await act(async () => { transition('active'); });
  expect(cameraState.current.region).toEqual(moved);
  expect(mockSurface.animateToRegion).not.toHaveBeenCalled();
  await act(async () => { root.update(draw(routeNow, 25, false)); });
  expect(root.root.findAllByType('NativeMap')).toHaveLength(0);
  await act(async () => { root.unmount(); });
  expect(mockListeners.size).toBe(0);
});

it('releases the map on a background memory warning and rebuilds it under a cover until its first full render', async () => {
  transition('active');
  const route = [{ latitude: 25, longitude: 121 }, { latitude: 25.01, longitude: 121.01 }];
  const cameraState: { current: GroupMapCameraState } = { current: {} };
  const draw = (points: typeof route) => React.createElement(GroupMap, { members: [], routePoints: points, cameraState });
  let root: any;
  await act(async () => { root = create(draw(route)); });
  const original = root.root.findByType('NativeMap');
  const region = { latitude: 25.005, longitude: 121.005, latitudeDelta: 0.01, longitudeDelta: 0.015 };
  await act(async () => { original.props.onRegionChangeComplete(region); });
  await act(async () => { memoryWarning(); });
  expect(root.root.findByType('NativeMap')).toBe(original);
  await act(async () => { transition('background'); });
  await act(async () => { memoryWarning(); });
  expect(root.root.findAllByType('NativeMap')).toHaveLength(0);
  expect(energyObservability.workloadSnapshot().mapCount).toBe(0);
  const before = (displayRoutePoints as jest.Mock).mock.calls.length;
  await act(async () => { root.update(draw([...route])); });
  expect((displayRoutePoints as jest.Mock).mock.calls.length).toBe(before);
  await act(async () => { transition('active'); });
  const rebuilt = root.root.findByType('NativeMap');
  expect(rebuilt).not.toBe(original);
  expect(rebuilt.props.initialCamera).toEqual(mockCamera);
  expect(rebuilt.props.initialRegion).toEqual(region);
  expect(cover(root)).toHaveLength(1);
  await act(async () => { rebuilt.props.onMapLoaded(); });
  expect(cover(root)).toHaveLength(0);
  expect(root.root.findByType('NativeMap')).toBe(rebuilt);
  await act(async () => { root.unmount(); });
  expect(mockListeners.size).toBe(0);
});

it('reveals a rebuilt map after the timeout when the first full render never arrives', async () => {
  jest.useFakeTimers();
  try {
    transition('active');
    let root: any;
    await act(async () => { root = create(React.createElement(GroupMap, { members: [] })); });
    await act(async () => { transition('background'); });
    await act(async () => { memoryWarning(); });
    await act(async () => { transition('active'); });
    expect(cover(root)).toHaveLength(1);
    await act(async () => { jest.advanceTimersByTime(1_500); });
    expect(cover(root)).toHaveLength(0);
    await act(async () => { root.unmount(); });
  } finally {
    jest.useRealTimers();
  }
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
    expect(root.root.findByType('NativeMap')).toBe(original);
    expect(original.props.showsUserLocation).toBe(false);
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
