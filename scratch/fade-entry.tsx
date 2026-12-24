import { registerRootComponent } from 'expo';
import React, { useState } from 'react';
import { Settings, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import MapView from 'react-native-maps';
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

const Slow = ({ children, ms = 1500 }: { children: React.ReactNode; ms?: number }) => <Animated.View entering={FadeIn.duration(ms)} style={styles0()}>{children}</Animated.View>;
const Back = () => <View style={[styles0(), { overflow: 'hidden', backgroundColor: '#7a1d1d' }]}>{Array.from({ length: 7 }, (_, row) => <Text key={row} numberOfLines={1} style={{ color: '#fff', fontSize: 13, lineHeight: 15 }}>內層背景 ABCDEFG 0123456789</Text>)}</View>;
const Chart = () => <MapView style={styles0()} initialRegion={{ latitude: 25.0614, longitude: 121.5536, latitudeDelta: 0.004, longitudeDelta: 0.004 }} />;
const CASES: [string, React.ReactElement][] = [
  ['1 slow bare', <Slow><Glass /></Slow>],
  ['2 slow+back', <Slow><Back /><Glass /></Slow>],
  ['3 back late800', <Slow><Late ms={800}><Back /></Late><Glass /></Slow>],
  ['4 back late2500', <Slow><Late ms={2500}><Back /></Late><Glass /></Slow>],
  ['5 color,late2500', <Slow><View style={[styles0(), { backgroundColor: '#0c0e12' }]} /><Late ms={2500}><Back /></Late><Glass /></Slow>],
  ['6 slow+map', <Slow><Chart /><Glass /></Slow>],
  ['7 map late800', <Slow><Late ms={800}><Chart /></Late><Glass /></Slow>],
  ['8 map late2500', <Slow><Late ms={2500}><Chart /></Late><Glass /></Slow>],
  ['9 fade220+map', <MotionView enter="fade" style={styles0()}><Chart /><Glass /></MotionView>],
  ['10 bare 220', <Slow ms={220}><Glass /></Slow>],
  ['11 bare 400', <Slow ms={400}><Glass /></Slow>],
  ['12 bare 800', <Slow ms={800}><Glass /></Slow>],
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
