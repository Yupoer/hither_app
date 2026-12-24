import { registerRootComponent } from 'expo';
import React, { useState } from 'react';
import { Settings, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import * as Updates from 'expo-updates';
import { MotionView } from '../../src/components/MotionView';
import { D6Surface } from '../../src/screens/MapScreen/components/D6HomeChrome';
import { useMountEffect } from '../../src/hooks/useMountEffect';

const RELOAD = Settings.get('HitherStep') === 'reload';
const LAUNCH = String(Settings.get('HitherLaunch') ?? '');

function useAfter(ms: number) {
  const [on, setOn] = useState(false);
  useMountEffect(() => { const timer = setTimeout(() => setOn(true), ms); return () => clearTimeout(timer); });
  return on;
}
const Glass = () => <D6Surface radius={20} />;
function Late({ ms, children }: { ms: number; children: React.ReactNode }) { return useAfter(ms) ? <>{children}</> : null; }
function Resize() { const on = useAfter(100); return <View style={{ position: 'absolute', top: 0, left: 0, right: 0, height: on ? 96 : 60 }}><Glass /></View>; }
function Timed() {
  const value = useSharedValue(0);
  const style = useAnimatedStyle(() => ({ opacity: value.get() }));
  useMountEffect(() => { value.set(withTiming(1, { duration: 260 })); });
  return <Animated.View style={[styles.fill, style]}><Glass /></Animated.View>;
}
function Held() { const on = useAfter(500); return <View style={[styles.fill, { opacity: on ? 1 : 0 }]}><Glass /></View>; }
function Rerender() { const on = useAfter(100); return <MotionView enter="fade" style={[styles.fill, { paddingTop: on ? 1 : 0 }]}><Glass /></MotionView>; }
function Conflict() {
  const value = useSharedValue(1);
  const style = useAnimatedStyle(() => ({ opacity: value.get() }));
  const [, setHeight] = useState(0);
  return <Animated.View entering={FadeIn.duration(160)} onLayout={event => { setHeight(event.nativeEvent.layout.height); value.set(0.999); value.set(1); }}
    style={[styles.fill, style]}><Glass /></Animated.View>;
}

const CASES: [string, React.ReactElement][] = [
  ['1 none', <Glass />],
  ['2 fade', <MotionView enter="fade" style={styles0()}><Glass /></MotionView>],
  ['3 fade+late80', <MotionView enter="fade" style={styles0()}><Late ms={80}><Glass /></Late></MotionView>],
  ['4 late fade', <Late ms={600}><MotionView enter="fade" style={styles0()}><Glass /></MotionView></Late>],
  ['5 fade delay600', <Animated.View entering={FadeIn.delay(600).duration(260)} style={styles0()}><Glass /></Animated.View>],
  ['6 fade+resize', <MotionView enter="fade" style={styles0()}><Resize /></MotionView>],
  ['7 timing', <Timed />],
  ['8 nested fade', <MotionView enter="fade" style={styles0()}><MotionView enter="fade" style={styles0()}><Glass /></MotionView></MotionView>],
  ['9 held 0', <Held />],
  ['10 fade+rerender', <Rerender />],
  ['11 fade+opacity', <Conflict />],
  ['12 slow fade', <Animated.View entering={FadeIn.duration(1500)} style={styles0()}><Glass /></Animated.View>],
];
function styles0() { return StyleSheet.absoluteFill; }

function Root() {
  useMountEffect(() => {
    if (!RELOAD || Settings.get('HitherReloaded') === LAUNCH) return;
    setTimeout(() => { Settings.set({ HitherReloaded: LAUNCH }); void Updates.reloadAsync(); }, 2_000);
  });
  return <View style={styles.root}>
    {Array.from({ length: 60 }, (_, row) => <Text key={row} numberOfLines={1} style={styles.noise}>台北松山機場 民權東路 ABCDEFG 0123456789 台北松山機場</Text>)}
    <View style={styles.grid}>{CASES.map(([name, node]) => <View key={name}><View style={styles.cell}>{node}</View><Text style={styles.label}>{name}</Text></View>)}</View>
  </View>;
}

const styles = StyleSheet.create({
  fill: { ...StyleSheet.absoluteFill },
  root: { flex: 1, backgroundColor: '#1d3f8f', overflow: 'hidden' },
  noise: { color: '#ffd84d', fontSize: 13, lineHeight: 15 },
  grid: { ...StyleSheet.absoluteFill, top: 90, flexDirection: 'row', flexWrap: 'wrap', gap: 14, paddingHorizontal: 16 },
  cell: { width: 112, height: 96 },
  label: { color: '#fff', backgroundColor: '#000', fontSize: 12, width: 112 },
});
registerRootComponent(Root);
