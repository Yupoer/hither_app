import { registerRootComponent } from 'expo';
import { NavigationContainer, useNavigation } from '@react-navigation/native';
import { createNativeStackNavigator, type NativeStackNavigationProp, type NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { useMemo, useRef, useState } from 'react';
import { Appearance, AppState, Settings, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import Animated, { FadeIn, useSharedValue } from 'react-native-reanimated';
import GroupMap, { type GroupMapHandle } from '../../src/components/GroupMap';
import SheetPresentation from '../../src/components/SheetPresentation';
import { MotionView } from '../../src/components/MotionView';
import { D6HomeChrome, useD6Numbers, type D6Pane } from '../../src/screens/MapScreen/components/D6HomeChrome';
import { nativeD6PaneAvailable } from '../../src/native/d6Pane';
import { PreferencesProvider } from '../../src/state/PreferencesContext';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import * as Updates from 'expo-updates';
import { useMountEffect } from '../../src/hooks/useMountEffect';
import type { MemberLocation } from '../../src/types';

Appearance.setColorScheme('dark');
const WAKE_TASK = 'mount-entry-wake';
TaskManager.defineTask(WAKE_TASK, async () => { console.error(`[mount] wake task state=${AppState.currentState}`); });

type Scene = 'plain' | 'hold' | 'launch' | 'fade0' | 'fade600' | 'nofade' | 'team' | 'modal' | 'remap';
type Routes = { Entry: undefined; Auth: undefined; Map: { created: boolean } | undefined };
type Step = 'none' | 'open' | 'pane' | 'reload' | 'sheet' | 'bgmount' | 'bgreload' | 'suspend' | 'commands' | 'bglaunch';
const SCENE = (Settings.get('HitherScene') ?? 'team') as Scene;
const STEP = (Settings.get('HitherStep') ?? 'none') as Step;
const RELOADED = 'HitherReloaded';
const LAUNCH = String(Settings.get('HitherLaunch') ?? '');
const ORIGIN = { latitude: 25.0614, longitude: 121.5536 };
const ME: MemberLocation = {
  userId: 'demo-me', name: '小狐狸', role: 'leader', status: 'active', avatar: '🦊', avatarColor: '#F3C443',
  coordinates: ORIGIN, sharingEnabled: true, lastUpdated: new Date().toISOString(),
};
const Stack = createNativeStackNavigator<Routes>();

function Home() {
  const mapRef = useRef<GroupMapHandle>(null);
  const displayFont = useD6Numbers(true);
  const celebration = useSharedValue(0);
  const [pane, setPane] = useState<D6Pane | null>(STEP === 'pane' || STEP === 'open' ? 'team' : null);
  const [covered, setCovered] = useState(false);
  const [settings, setSettings] = useState(false);
  useMountEffect(() => {
    if (STEP !== 'sheet' || Settings.get(RELOADED) === LAUNCH) return;
    const timer = setTimeout(() => setSettings(true), 1_000);
    return () => clearTimeout(timer);
  });
  const members = useMemo(() => [ME], []);
  useMountEffect(() => {
    if (STEP === 'none' || STEP === 'bglaunch' || STEP === 'bgmount' || STEP === 'bgreload' || STEP === 'open' || STEP === 'reload' || STEP === 'sheet') return;
    const timers = [
      setTimeout(() => setCovered(true), 2_000),
      setTimeout(() => { setCovered(false); setPane(null); }, 4_000),
    ];
    return () => timers.forEach(clearTimeout);
  });
  return (
    <View style={styles.root}>
      <GroupMap ref={mapRef} members={members} destinations={[]} currentUserId="demo-me"
        initialCenter={ORIGIN} selfCoordinates={ORIGIN} topOverlap={150} bottomOverlap={130}
        homePresentation={{ currentStopId: undefined, dayColor: () => '#4C6FFF', subgroupColors: new Map(),
          onStopPress: () => undefined, onBlankPress: () => setPane(null) }} />
      <D6HomeChrome zh pane={pane} onPaneChange={setPane} stop={null} phase="empty" canLead travelMode="drive"
        distance={null} eta={null} arrived={0} total={1} asked={false} busy={false} progress={0}
        reduceMotion={false} lowPowerMode={false} thermalState="nominal" displayFont={displayFont} marqueeEnabled marqueeSpeed={30}
        selfEmoji="🌙" selfColor="#8E6CFF" statusColor="#34C759" commandsPresented={covered && STEP === 'commands'} suspended={covered && STEP === 'suspend'} celebration={celebration}
        onAction={() => undefined} onStop={async () => true} onProfile={() => undefined} onCommands={() => undefined}
        onFit={() => mapRef.current?.fitToMembers()} onLocate={() => mapRef.current?.centerOn(ORIGIN)}
        onTopHeight={() => undefined} itinerary={null} team={null} />
      <SheetPresentation visible={settings} onClose={() => setSettings(false)}><View style={styles.fill} /></SheetPresentation>
    </View>
  );
}

function useLater(run: (navigation: NativeStackNavigationProp<Routes>) => void, enabled = true) {
  const navigation = useNavigation<NativeStackNavigationProp<Routes>>();
  useMountEffect(() => {
    if (!enabled) return;
    const timer = setTimeout(() => run(navigation), 1_200);
    return () => clearTimeout(timer);
  });
}

function openCreated(navigation: NativeStackNavigationProp<Routes>) {
  navigation.reset({ index: 0, routes: [{ name: 'Map', params: { created: true } }] });
}

function Entry() {
  useLater(navigation => { if (SCENE === 'modal') navigation.navigate('Auth'); else openCreated(navigation); });
  return <View style={styles.root} />;
}

function Auth() {
  useLater(openCreated);
  return <View style={styles.sheet} />;
}

function MapRoute({ route }: NativeStackScreenProps<Routes, 'Map'>) {
  useLater(navigation => navigation.push('Auth'), SCENE === 'remap' && !route.params?.created);
  return <Home />;
}

function Navigator({ initial }: { initial: keyof Routes }) {
  return (
    <NavigationContainer>
      <Stack.Navigator initialRouteName={initial} screenOptions={{ headerShown: false }}>
        <Stack.Screen name="Entry" component={Entry} />
        <Stack.Screen name="Auth" component={Auth} options={{ presentation: 'transparentModal', animation: 'fade',
          contentStyle: { backgroundColor: 'transparent' }, gestureEnabled: false }} />
        <Stack.Screen name="Map" component={MapRoute} options={{ animation: 'fade', animationTypeForReplace: 'push' }} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}

function Hold() {
  const [shown, setShown] = useState(false);
  useMountEffect(() => { const timer = setTimeout(() => setShown(true), 800); return () => clearTimeout(timer); });
  return <View style={[styles.fill, { opacity: shown ? 1 : 0 }]}><Home /></View>;
}

const SCENES: Record<Scene, () => React.ReactElement> = {
  plain: () => <Home />,
  hold: () => <Hold />,
  launch: () => <MotionView enter="fade" style={styles.fill}><Navigator initial="Map" /></MotionView>,
  fade0: () => <Animated.View entering={FadeIn.duration(4000)} style={styles.fill}><Navigator initial="Map" /></Animated.View>,
  fade600: () => <Animated.View entering={FadeIn.delay(2500).duration(260)} style={styles.fill}><Navigator initial="Map" /></Animated.View>,
  nofade: () => <View style={styles.fill}><Navigator initial="Map" /></View>,
  team: () => <MotionView enter="fade" style={styles.fill}><Navigator initial="Entry" /></MotionView>,
  modal: () => <MotionView enter="fade" style={styles.fill}><Navigator initial="Entry" /></MotionView>,
  remap: () => <MotionView enter="fade" style={styles.fill}><Navigator initial="Map" /></MotionView>,
};


function reloadOnce() {
  if (Settings.get(RELOADED) === LAUNCH) { console.error('[mount] after reload'); return; }
  setTimeout(() => {
    Settings.set({ [RELOADED]: LAUNCH });
    Updates.reloadAsync().catch((error: unknown) => console.error(`[mount] reload failed ${String(error)}`));
  }, 3_000);
}

function Root() {
  const waits = STEP === 'bgmount' || (STEP === 'bgreload' && Settings.get(RELOADED) !== LAUNCH);
  const [ready, setReady] = useState(!waits || STEP === 'bgreload');
  useMountEffect(() => {
    if (!waits) return;
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'background') return;
      console.error(`[mount] ${STEP} in background`);
      if (STEP === 'bgmount') setReady(true);
      else { Settings.set({ [RELOADED]: LAUNCH }); void Updates.reloadAsync(); }
    });
    return () => subscription.remove();
  });
  useMountEffect(() => {
    console.error(`[mount] ${SCENE} nativePane=${nativeD6PaneAvailable} state=${AppState.currentState}`);
    if (STEP === 'bglaunch') void Location.startLocationUpdatesAsync(WAKE_TASK, { accuracy: Location.Accuracy.High, distanceInterval: 10 })
      .then(() => console.error('[mount] wake registered'), (error: unknown) => console.error(`[mount] wake failed ${String(error)}`));
    if (STEP === 'reload' || STEP === 'sheet') reloadOnce();
  });
  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <PreferencesProvider>{ready ? SCENES[SCENE]() : null}</PreferencesProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  root: { flex: 1, backgroundColor: '#0c0e12' },
  sheet: { flex: 1, marginTop: 300, backgroundColor: '#223' },
});

registerRootComponent(Root);
