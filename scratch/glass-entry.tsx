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
import { D6AddPlace } from '../../src/screens/MapScreen/components/D6StopCards';
import HomeSettings from '../../src/screens/MapScreen/components/HomeSettings';
import { AddPlaceConfirmCard } from '../../src/screens/MapScreen/components/AddPlaceConfirmCard';
import { makeStyles } from '../../src/screens/MapScreen/styles';
import TourCard from '../../src/featureTour/TourCard';
import type { Destination, Group } from '../../src/types';

Appearance.setColorScheme('dark');
const SCENE = String(Settings.get('HitherScene') ?? 'color');
const BRIGHT = Settings.get('HitherMap') === 'light';
const USER = { id: 'demo-me', name: '小狐狸', email: 'demo@hither.app', avatar: '🦊', avatarColor: '#F3C443', provider: 'apple', createdAt: '2026-12-01T00:00:00Z' };
const GROUP = { id: '00000000-0000-4000-8000-000000000001', name: '台北散步團', avatar: '🦊', avatarColor: '#F3C443', inviteCode: 'DEMO42',
  createdBy: 'demo-me', createdAt: '2026-12-13T00:00:00Z', journeyStatus: 'paused', departureDate: '2026-12-13', tripDays: 2, stragglerAlerts: false, stragglerThresholdM: 300 } as Group;
const SESSION = { user: USER, membership: { group: GROUP, role: 'leader' }, customQuickCommands: [null, null, null], customQuickCommand: null, isAnonymous: false, isPro: false, initializing: false,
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
const noop = () => undefined;
const PLACE = { id: 'p', name: '台北國賓大飯店', address: '台北市中山區中山北路二段 63 號', coordinates: { latitude: 25.0614, longitude: 121.5536 } };
function Home({ opened }: { opened?: D6Pane }) {
  const displayFont = useD6Numbers(true);
  const celebration = useSharedValue(0);
  const [pane, setPane] = useState<D6Pane | null>(null);
  useMountEffect(() => { if (opened) setTimeout(() => setPane(opened), 2_000); });
  return <D6HomeChrome zh pane={pane} onPaneChange={setPane} stop={{ ...STOP, title: 'Kitchen 自助餐廳', meetAt: '2026-12-24T23:30:00Z' }} phase="ready" canLead travelMode="walk"
    distance={850} eta={720} arrived={0} total={3} asked={false} busy={false} progress={0}
    reduceMotion={false} lowPowerMode={false} thermalState="nominal" displayFont={displayFont} marqueeEnabled marqueeSpeed={30}
    selfEmoji="🍕" selfColor="#5a8bd8" statusColor="#34C759" commandsPresented={false} celebration={celebration}
    onAction={noop} onStop={async () => true} onProfile={noop} onCommands={noop} onFit={noop} onLocate={noop} onTopHeight={noop} itinerary={null} team={null} />;
}
function SettingsScene() {
  const [open, setOpen] = useState(false);
  useMountEffect(() => { setTimeout(() => setOpen(true), 1_500); });
  return <HomeSettings visible={open} group={GROUP} memberCount={3} profileStatusColor="#34C759" isLeader renderStore={() => <View style={{ height: 220 }} />}
    onClose={noop} onGoHome={noop} onShareGroup={noop} onOpenCoordination={noop} onConfirmEnd={noop} onConfirmLeave={noop} onConfirmSignOut={noop}
    onOpenFeedback={noop} onAccountDeleted={noop} onConfirmResetPrefs={noop} onArchiveAllForTest={noop} onOpenPaywall={noop} styles={{}} />;
}
function AddScene() {
  const [place, setPlace] = useState<typeof PLACE | null>(null);
  useMountEffect(() => { setTimeout(() => setPlace(PLACE), 1_500); });
  return <D6AddPlace zh session={{ day: 1, stay: false, placement: { kind: 'last' } }} place={place} title={place?.name ?? ''} favoritePlaces={[]}
    tripDays={2} stops={[STOP]} color="#4C6FFF" canEdit canSetStay quota={false} favorite={false} favoriteBusy={false} busy={false} sheetVisible onSheetDismiss={noop}
    onClose={noop} onCenter={noop} onPick={noop} onClearPlace={noop} onVisibleBand={noop} onTitle={noop} onDay={noop} onPlacement={noop} onStay={noop} onEmoji={noop}
    onFavorite={noop} onImport={noop} onCommit={noop} />;
}
const CARD = { accent: '#4C6FFF', addPlaceTourStep: null, confirmCardReady: true, confirmCardStyle: {}, confirmKeyboardHeight: 0, confirmPlaceBusy: false,
  confirmPlaceBusyRef: { current: false }, dismissConfirmCard: () => console.error('[glass] confirm cancel'), favoriteBusy: false, fromCoords: undefined, handlePickDestination: async () => true,
  insets: { top: 60, bottom: 34, left: 0, right: 0 }, mapRef: { current: null }, obliqueLocate: false, pendingIsFavorite: false, pendingPlace: PLACE, pendingPlaceTitle: PLACE.name,
  setConfirmPlaceBusy: noop, setPendingPlaceTitle: noop, setTourTargetRef: noop, styles: makeStyles('#4C6FFF', 1), t: (key: string) => key, togglePendingFavorite: async () => undefined, user: USER,
} as unknown as React.ComponentProps<typeof AddPlaceConfirmCard>;
function Cards() {
  return <><View style={styles.tour}><TourCard title="設定集合點" body="點一下地圖上的地點，再按設為集合點，隊友就會收到通知。" ctaLabel="下一步" prevLabel="上一步" canGoPrev ctaDisabled={false}
    onPrev={noop} onNext={noop} accessibilityLabel="tour" /></View><AddPlaceConfirmCard {...CARD} /></>;
}
const HOME: Record<string, () => React.ReactElement> = { home: () => <Home />, itinerary: () => <Home opened="itinerary" />, settings: () => <SettingsScene />, add: () => <AddScene />, cards: () => <Cards /> };
function Root() {
  return <GestureHandlerRootView style={styles.root}><SafeAreaProvider><SessionContext.Provider value={SESSION}><PreferencesProvider>
    <MapView style={StyleSheet.absoluteFill} userInterfaceStyle={BRIGHT ? 'light' : 'dark'} initialRegion={{ latitude: 25.0614, longitude: 121.5536, latitudeDelta: 0.008, longitudeDelta: 0.008 }} />
    {HOME[SCENE] ? HOME[SCENE]() : SCENE === 'review' ? <Review /> : SCENE === 'menu' ? <Menus />
      : SCENE === 'redeem' ? <View style={styles.hidden}><PremiumPresentation showRestore trigger="account" onPurchaseSuccess={() => undefined} onRestoreSuccess={() => undefined} /></View>
        : <View style={styles.hidden}><DestinationReorderList destinations={[]} canReorder tripDays={1} colors={themes.night} emptyLabel="" onReorder={() => undefined} /></View>}
  </PreferencesProvider></SessionContext.Provider></SafeAreaProvider></GestureHandlerRootView>;
}
const styles = StyleSheet.create({
  tour: { position: 'absolute', top: 120, left: 30, right: 30 },
  root: { flex: 1 },
  hidden: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 1, overflow: 'hidden' },
  menus: { position: 'absolute', top: 300, left: 90, flexDirection: 'row', gap: 60 },
});
registerRootComponent(Root);
