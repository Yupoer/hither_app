import { registerRootComponent } from 'expo';
import React, { useState } from 'react';
import { Appearance, Settings, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import MapView from 'react-native-maps';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import DestinationReorderList from '../../src/components/DestinationReorderList';
import { MotionView } from '../../src/components/MotionView';
import PremiumPresentation from '../../src/components/PremiumPresentation';
import D6RouteMenu from '../../src/screens/MapScreen/components/D6RouteMenu';
import { EMPTY_PREMIUM_PROJECTION } from '../../src/entitlements';
import { useMountEffect } from '../../src/hooks/useMountEffect';
import { PreferencesProvider } from '../../src/state/PreferencesContext';
import { SessionContext, type SessionContextValue } from '../../src/state/SessionContext';
import { themes } from '../../src/theme';
import { useSharedValue } from 'react-native-reanimated';
import { D6HomeChrome, useD6Numbers, type D6Pane } from '../../src/screens/MapScreen/components/D6HomeChrome';
import { D6FootprintReview } from '../../src/screens/MapScreen/components/D6FootprintReview';
import type { Destination } from '../../src/types';

Appearance.setColorScheme('dark');
const SCENE = String(Settings.get('HitherScene') ?? 'color');
const SESSION = { user: null, membership: null, isAnonymous: false, isPro: false, initializing: false,
  premiumProjection: EMPTY_PREMIUM_PROJECTION, refreshEntitlement: async () => undefined, refreshProfile: async () => undefined } as unknown as SessionContextValue;
const ITEMS = [{ title: 'A', testID: 'a', onPress: () => undefined }];

function Menus() {
  const [shown, setShown] = useState(false);
  useMountEffect(() => { setTimeout(() => setShown(true), 2_000); });
  return shown ? <View style={styles.menus}>
    <MotionView enter="fade" exit="fade"><D6RouteMenu label="more" items={ITEMS} onOpenFallback={() => undefined} /></MotionView>
    <MotionView exit="fade"><D6RouteMenu label="more" items={ITEMS} onOpenFallback={() => undefined} /></MotionView>
  </View> : null;
}
const STOP: Destination = { id: 's', title: '台北 101', coordinates: { latitude: 25.03, longitude: 121.56 }, order: 0, day: 1 };
const CYCLES = Number(Settings.get('HitherCycles') ?? 1);
const EXIT = Settings.get('HitherExit') !== 'no';
function Review() {
  const displayFont = useD6Numbers(true);
  const celebration = useSharedValue(0);
  const [pane, setPane] = useState<D6Pane | null>(null);
  const [review, setReview] = useState(false);
  useMountEffect(() => {
    for (let cycle = 0; cycle < CYCLES; cycle += 1) {
      const start = 2_000 + cycle * 6_000;
      setTimeout(() => setPane('itinerary'), start);
      setTimeout(() => { setPane(null); setReview(true); }, start + 2_000);
      if (EXIT) setTimeout(() => setReview(false), start + 4_500);
    }
  });
  return <D6HomeChrome zh pane={pane} onPaneChange={setPane} stop={null} phase="empty" canLead travelMode="drive"
    distance={null} eta={null} arrived={0} total={1} asked={false} busy={false} progress={0}
    reduceMotion={false} lowPowerMode={false} thermalState="nominal" displayFont={displayFont} marqueeEnabled marqueeSpeed={30}
    selfEmoji="🍕" selfColor="#5a8bd8" statusColor="#34C759" commandsPresented={false} celebration={celebration}
    headerOverride={review ? <D6FootprintReview stop={STOP} zh displayFont={displayFont} loading={false} summary={null} onExit={() => setReview(false)} /> : undefined}
    onAction={() => undefined} onStop={async () => true} onProfile={() => undefined} onCommands={() => undefined}
    onFit={() => undefined} onLocate={() => undefined} onTopHeight={() => undefined} itinerary={null} team={null} />;
}
function Root() {
  return <GestureHandlerRootView style={styles.root}><SafeAreaProvider><SessionContext.Provider value={SESSION}><PreferencesProvider>
    <MapView style={StyleSheet.absoluteFill} initialRegion={{ latitude: 25.0614, longitude: 121.5536, latitudeDelta: 0.008, longitudeDelta: 0.008 }} />
    {SCENE === 'review' ? <Review /> : SCENE === 'menu' ? <Menus />
      : SCENE === 'redeem' ? <View style={styles.hidden}><PremiumPresentation showRestore trigger="account" onPurchaseSuccess={() => undefined} onRestoreSuccess={() => undefined} /></View>
        : <View style={styles.hidden}><DestinationReorderList destinations={[]} canReorder tripDays={1} colors={themes.night} emptyLabel="" onReorder={() => undefined} /></View>}
  </PreferencesProvider></SessionContext.Provider></SafeAreaProvider></GestureHandlerRootView>;
}
const styles = StyleSheet.create({
  root: { flex: 1 },
  hidden: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 1, overflow: 'hidden' },
  menus: { position: 'absolute', top: 300, left: 90, flexDirection: 'row', gap: 60 },
});
registerRootComponent(Root);
