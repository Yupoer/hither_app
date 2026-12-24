import { registerRootComponent } from 'expo';
import { NavigationContainer, useNavigation } from '@react-navigation/native';
import { createNativeStackNavigator, type NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useState } from 'react';
import { Settings, StyleSheet, Text, View } from 'react-native';
import MapView from 'react-native-maps';
import Animated, { FadeIn } from 'react-native-reanimated';
import * as Updates from 'expo-updates';
import { MotionView } from '../../src/components/MotionView';
import { D6Surface } from '../../src/screens/MapScreen/components/D6HomeChrome';
import { useMountEffect } from '../../src/hooks/useMountEffect';

const MODE = String(Settings.get('HitherScene') ?? 'app');
const RELOAD = Settings.get('HitherStep') === 'reload';
const LAUNCH = String(Settings.get('HitherLaunch') ?? '');
type Routes = { Start: undefined; Page: undefined };
const Stack = createNativeStackNavigator<Routes>();

function Page() {
  return <View style={styles.root}>
    <MapView style={StyleSheet.absoluteFill} initialRegion={{ latitude: 25.0614, longitude: 121.5536, latitudeDelta: 0.008, longitudeDelta: 0.008 }} />
    {[90, 330, 570].map(top => <View key={top} style={[styles.tile, { top }]}><D6Surface radius={30} /></View>)}
    <Text style={styles.label}>{MODE}</Text>
  </View>;
}
function Start() {
  const navigation = useNavigation<NativeStackNavigationProp<Routes>>();
  useMountEffect(() => { setTimeout(() => navigation.reset({ index: 0, routes: [{ name: 'Page' }] }), 1_000); });
  return <View style={styles.root} />;
}
function Pages({ initial, options }: { initial: keyof Routes; options?: object }) {
  return <NavigationContainer><Stack.Navigator initialRouteName={initial} screenOptions={{ headerShown: false }}>
    <Stack.Screen name="Start" component={Start} />
    <Stack.Screen name="Page" component={Page} options={{ animation: 'fade', animationTypeForReplace: 'push', ...options }} />
  </Stack.Navigator></NavigationContainer>;
}
function Splash({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  useMountEffect(() => { setTimeout(() => setReady(true), 500); });
  return ready ? <>{children}</> : <MotionView key="splash" exit="fade" style={[styles.root, { backgroundColor: '#13211d' }]} />;
}
function Restore({ ms }: { ms: number }) {
  const [ready, setReady] = useState(false);
  useMountEffect(() => { setTimeout(() => setReady(true), ms); });
  return ready ? <Pages initial="Page" /> : <MotionView exit="fade" style={[styles.root, { backgroundColor: '#13211d' }]} />;
}
const MODES: Record<string, () => React.ReactElement> = {
  app: () => <Splash><MotionView key="navigation" enter="fade" style={{ flex: 1 }}><Pages initial="Page" /></MotionView></Splash>,
  fixed: () => <Splash><View key="navigation" style={{ flex: 1 }}><Pages initial="Page" /></View></Splash>,
  r80: () => <Splash><MotionView key="navigation" enter="fade" style={{ flex: 1 }}><Restore ms={80} /></MotionView></Splash>,
  r150: () => <Splash><MotionView key="navigation" enter="fade" style={{ flex: 1 }}><Restore ms={150} /></MotionView></Splash>,
  r500slow: () => <Splash><Animated.View key="navigation" entering={FadeIn.duration(1500)} style={{ flex: 1 }}><Restore ms={500} /></Animated.View></Splash>,
  rfixed: () => <Splash><View key="navigation" style={{ flex: 1 }}><Restore ms={80} /></View></Splash>,
  slownav: () => <Animated.View entering={FadeIn.duration(1500)} style={{ flex: 1 }}><Pages initial="Page" /></Animated.View>,
  slowbare: () => <Animated.View entering={FadeIn.duration(1500)} style={{ flex: 1 }}><Page /></Animated.View>,
  appbare: () => <MotionView enter="fade" style={{ flex: 1 }}><Page /></MotionView>,
  stack: () => <Pages initial="Start" />,
  stackslow: () => <Pages initial="Start" options={{ animationDuration: 1500 }} />,
  stacknone: () => <Pages initial="Start" options={{ animation: 'none' }} />,
};
function Root() {
  useMountEffect(() => {
    if (!RELOAD || Settings.get('HitherReloaded') === LAUNCH) return;
    setTimeout(() => { Settings.set({ HitherReloaded: LAUNCH }); void Updates.reloadAsync(); }, 2_000);
  });
  return (MODES[MODE] ?? MODES.app)();
}
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0c0e12' },
  tile: { position: 'absolute', left: 40, right: 40, height: 180 },
  label: { position: 'absolute', bottom: 40, left: 40, color: '#fff', backgroundColor: '#000', fontSize: 34 },
});
registerRootComponent(Root);
