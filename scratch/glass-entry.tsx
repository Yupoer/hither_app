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
function Root() {
  return <GestureHandlerRootView style={styles.root}><SafeAreaProvider><SessionContext.Provider value={SESSION}><PreferencesProvider>
    <MapView style={StyleSheet.absoluteFill} initialRegion={{ latitude: 25.0614, longitude: 121.5536, latitudeDelta: 0.008, longitudeDelta: 0.008 }} />
    {SCENE === 'menu' ? <Menus />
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
