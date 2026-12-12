import { Ionicons } from '@expo/vector-icons';
import { Canvas, Path } from '@shopify/react-native-skia';
import React, { useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  LayoutAnimationConfig,
  ReduceMotion,
  ZoomIn,
  runOnJS,
  type SharedValue,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { HitherText } from '../../../components/HitherText';
import NativeGlassButton from '../../../components/NativeGlassButton';
import SwiftUIGlassSurface from '../../../components/SwiftUIGlassSurface';
import { glass } from '../../../glass';
import { useAdaptiveLayout } from '../../../hooks/useAdaptiveLayout';
import { useMountEffect } from '../../../hooks/useMountEffect';
import type { TranslationKey } from '../../../i18n';
import { HITHER_ACCENT } from '../../../theme/brand';
import { motionLayout } from '../../../theme/motion';
import { MODAL_SUPPORTED_ORIENTATIONS } from '../../../utils/adaptiveLayout';
import { formatDistance } from '../../../utils/geo';
import type { RollCall, RollCallRow } from '../../../utils/rollCall';
import {
  arrivalDelayMs,
  arrivalSegmentIndex,
  flightControlPoint,
  quadraticPoint,
  RING_GAP_DEG,
  ringSegments,
  roundCapDeg,
  segmentArcPath,
  segmentMidpoint,
  type Point,
} from '../../../utils/rollCallRing';

type Translate = (key: TranslationKey, params?: Record<string, string | number>) => string;

export interface RollCallModalProps {
  originTitle: string;
  rollCall: RollCall;
  meetAtMs: number;
  nowMs: number;
  isLeader: boolean;
  /** The viewer is still on the way, so they can tell the leader they will be late. */
  canReportLate: boolean;
  gatheringHeight?: number;
  t: Translate;
  onPostpone: () => void;
  onDepart: () => void;
  onRunningLate: () => void;
  /** Called once the card has left the screen. */
  onClosed: () => void;
}

const CARD_RADIUS = 28;
const CARD_VERTICAL_PADDING = 36;
const DEFAULT_GATHERING_HEIGHT = 108;
const MIN_WIDE_CARD_HEIGHT = 220;
const SUPPORTED_ORIENTATIONS = [...MODAL_SUPPORTED_ORIENTATIONS];
const BUTTON_HEIGHT = 48;
const RING_SIZE = 46;
const RING_STROKE = 5;
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2;
const RING_CENTER = { x: RING_SIZE / 2, y: RING_SIZE / 2 };
const RING_CAP_DEG = roundCapDeg(RING_STROKE, RING_RADIUS);
const CHECK_SIZE = 22;
const POP_MS = 220;
const FLIGHT_MS = 540;
const EXIT_MS = 180;
const ENTER_SPRING = { damping: 18, stiffness: 220, mass: 0.9 };
const CROSSFADE = FadeIn.duration(180).reduceMotion(ReduceMotion.Never);
const ARRIVED = glass.ok;

type Arrival = { userId: string; delayMs: number; flight?: { from: Point; to: Point } };

function measureIn(view: View | null): Promise<{ x: number; y: number; width: number; height: number } | null> {
  return new Promise(resolve => {
    if (!view) {
      resolve(null);
      return;
    }
    view.measureInWindow((x, y, width, height) => resolve(width > 0 || height > 0 ? { x, y, width, height } : null));
  });
}

function detailOf(row: RollCallRow, t: Translate): string {
  switch (row.status.kind) {
    case 'away': return t('rollCall.away', { distance: formatDistance(row.status.distanceM) });
    case 'stale': return t('rollCall.stale', { minutes: row.status.ageMinutes });
    case 'no_fix': return t('rollCall.noFix');
    case 'arrived': return t('rollCall.pillArrived');
  }
}

function pillOf(row: RollCallRow, t: Translate): string {
  switch (row.status.kind) {
    case 'away': return t('rollCall.pillAway');
    case 'stale': return t('rollCall.pillStale');
    case 'no_fix': return t('rollCall.pillNoFix');
    case 'arrived': return t('rollCall.pillArrived');
  }
}

/** Arc fill of one arrived member; sweeps in when it lands. */
function SegmentFill({ path, sweep }: { path: string; sweep: boolean }) {
  const end = useSharedValue(sweep ? 0 : 1);
  useMountEffect(() => {
    if (sweep) end.set(withTiming(1, { duration: 260, easing: Easing.out(Easing.cubic) }));
  });
  return <Path path={path} style="stroke" strokeWidth={RING_STROKE} strokeCap="round" color={ARRIVED} end={end} />;
}

function Ring({ total, filled, sweepFrom, track, pulseKey, label, reducedMotion }: {
  total: number;
  filled: number;
  /** Segments at or above this index sweep in as they appear. */
  sweepFrom: number;
  track: string;
  pulseKey: number;
  label: string;
  reducedMotion: boolean;
}) {
  const segments = ringSegments(total, RING_GAP_DEG, RING_CAP_DEG);
  const scale = useSharedValue(1);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return (
    <Animated.View accessible accessibilityRole="progressbar" accessibilityLabel={label} style={[styles.ring, style]}>
      {pulseKey > 0 && !reducedMotion ? <RingPulse key={pulseKey} scale={scale} /> : null}
      <Canvas style={styles.ring}>
        {segments.map(segment => (
          <Path key={`track-${segment.index}`} path={segmentArcPath(segment, RING_CENTER, RING_RADIUS)} style="stroke"
            strokeWidth={RING_STROKE} strokeCap="round" color={track} />
        ))}
        {segments.slice(0, filled).map(segment => (
          <SegmentFill key={`fill-${segment.index}`} path={segmentArcPath(segment, RING_CENTER, RING_RADIUS)}
            sweep={!reducedMotion && segment.index >= sweepFrom} />
        ))}
      </Canvas>
    </Animated.View>
  );
}

function RingPulse({ scale }: { scale: SharedValue<number> }) {
  useMountEffect(() => {
    scale.set(withSequence(withTiming(1.1, { duration: 110 }), withSpring(1, { damping: 9, stiffness: 260 })));
  });
  return null;
}

function FlyingCheck({ userId, from, to, onLanded }: { userId: string; from: Point; to: Point; onLanded: (userId: string) => void }) {
  const progress = useSharedValue(0);
  const control = flightControlPoint(from, to);
  useMountEffect(() => {
    progress.set(withTiming(1, { duration: FLIGHT_MS, easing: Easing.bezier(0.45, 0, 0.2, 1) }, finished => {
      if (finished) runOnJS(onLanded)(userId);
    }));
  });
  const style = useAnimatedStyle(() => {
    const point = quadraticPoint(from, control, to, progress.value);
    return {
      opacity: 1 - 0.7 * progress.value * progress.value,
      transform: [
        { translateX: point.x - CHECK_SIZE / 2 },
        { translateY: point.y - CHECK_SIZE / 2 },
        { scale: 1 - 0.55 * progress.value },
      ],
    };
  });
  return (
    <Animated.View pointerEvents="none" style={[styles.flyingCheck, style]}>
      <Ionicons name="checkmark-circle" size={CHECK_SIZE} color={ARRIVED} />
    </Animated.View>
  );
}

function ArrivalTimer({ delayMs, onReady }: { delayMs: number; onReady: () => void }) {
  useMountEffect(() => {
    const timer = setTimeout(onReady, delayMs + POP_MS);
    return () => clearTimeout(timer);
  });
  return null;
}

/**
 * Centered roll call for the gathering point: who is already there, who is on
 * the way, and whose position cannot be trusted. Each new arrival's check
 * flies into the segmented ring in the header.
 */
export function RollCallModal(props: RollCallModalProps) {
  const { rollCall, t } = props;
  const adaptive = useAdaptiveLayout();
  const reducedMotion = useReducedMotion();
  const [closing, setClosing] = useState(false);
  const [settled, setSettled] = useState(false);
  const [expanded, setExpanded] = useState(true);
  const [landed, setLanded] = useState(() => rollCall.arrived.map(row => row.userId));
  const [arrivals, setArrivals] = useState<Arrival[]>([]);
  const [pulseKey, setPulseKey] = useState(0);
  const [sweepFrom] = useState(() => rollCall.arrived.length);
  const appear = useSharedValue(0);
  const chevron = useSharedValue(1);
  const cardRef = useRef<View>(null);
  const ringRef = useRef<View>(null);
  const checkRefs = useRef(new Map<string, View>());

  const arrivedIds = rollCall.arrived.map(row => row.userId);
  if (!reducedMotion) {
    const stillLanded = landed.filter(id => arrivedIds.includes(id));
    if (stillLanded.length !== landed.length) setLanded(stillLanded);
    const stillArriving = arrivals.filter(arrival => arrivedIds.includes(arrival.userId));
    const fresh = arrivedIds.filter(id => !landed.includes(id) && !arrivals.some(arrival => arrival.userId === id));
    if (fresh.length > 0 || stillArriving.length !== arrivals.length) {
      setArrivals([...stillArriving, ...fresh.map((userId, k) => ({ userId, delayMs: arrivalDelayMs(k) }))]);
    }
  }
  const landedCount = reducedMotion ? arrivedIds.length : landed.length;
  const popping = new Set(reducedMotion ? [] : arrivals.filter(arrival => !arrival.flight).map(arrival => arrival.userId));
  const popRows = rollCall.arrived.filter(row => popping.has(row.userId));
  const arrivedRows = rollCall.arrived.filter(row => !popping.has(row.userId));
  const minutesLeft = Math.ceil((props.meetAtMs - props.nowMs) / 60_000);

  useMountEffect(() => {
    appear.set(reducedMotion
      ? withTiming(1, { duration: 180, reduceMotion: ReduceMotion.Never })
      : withSpring(1, ENTER_SPRING, finished => {
        if (finished) runOnJS(setSettled)(true);
      }));
  });

  function close() {
    if (closing) return;
    setClosing(true);
    if (reducedMotion) {
      props.onClosed();
      return;
    }
    appear.set(withTiming(0, { duration: EXIT_MS, easing: Easing.in(Easing.quad) }, finished => {
      if (finished) runOnJS(props.onClosed)();
    }));
  }

  function act(action: () => void) {
    action();
    close();
  }

  function land(userId: string) {
    setArrivals(current => current.filter(arrival => arrival.userId !== userId));
    setLanded(current => (current.includes(userId) ? current : [...current, userId]));
    setPulseKey(key => key + 1);
  }

  async function launch(userId: string, segmentIndex: number) {
    const [card, ring, check] = await Promise.all([
      measureIn(cardRef.current), measureIn(ringRef.current), measureIn(checkRefs.current.get(userId) ?? null),
    ]);
    const segment = ringSegments(rollCall.total, RING_GAP_DEG, RING_CAP_DEG)[segmentIndex];
    if (!card || !ring || !check || !segment) {
      land(userId);
      return;
    }
    const mid = segmentMidpoint(segment, RING_CENTER, RING_RADIUS);
    const from = { x: check.x - card.x + check.width / 2, y: check.y - card.y + check.height / 2 };
    const to = { x: ring.x - card.x + mid.x, y: ring.y - card.y + mid.y };
    setArrivals(current => current.map(arrival => (arrival.userId === userId ? { ...arrival, flight: { from, to } } : arrival)));
  }

  function toggleArrived() {
    const next = !expanded;
    setExpanded(next);
    chevron.set(withTiming(next ? 1 : 0, { duration: 200, reduceMotion: ReduceMotion.System }));
  }

  const backdropStyle = useAnimatedStyle(() => ({ opacity: Math.min(1, appear.value) }));
  const cardStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, appear.value),
    transform: [{ scale: reducedMotion ? 1 : 0.96 + 0.04 * appear.value }],
  }));
  const chevronStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${(chevron.value - 1) * 90}deg` }] }));
  const layout = reducedMotion || !settled ? undefined : motionLayout;

  const rawTopAnchor = adaptive.lowHeight
    ? adaptive.topEdge + 8
    : adaptive.topEdge + (props.gatheringHeight ?? DEFAULT_GATHERING_HEIGHT) + 10;
  const maxTopAnchor = Math.max(
    adaptive.topEdge,
    adaptive.windowHeight - adaptive.bottomEdge - MIN_WIDE_CARD_HEIGHT,
  );
  const topAnchor = Math.min(rawTopAnchor, maxTopAnchor);
  const wideMaxHeight = Math.max(
    MIN_WIDE_CARD_HEIGHT,
    adaptive.windowHeight - topAnchor - adaptive.bottomEdge,
  );

  const pendingRow = (row: RollCallRow, index: number, arriving: boolean) => (
    <Animated.View
      key={row.userId}
      layout={layout}
      exiting={reducedMotion ? undefined : FadeOut.duration(200)}
      style={[styles.row, index === 0 && !arriving && { backgroundColor: glass.fill }]}
    >
      <View ref={view => { if (view) checkRefs.current.set(row.userId, view); else checkRefs.current.delete(row.userId); }}
        style={styles.checkSlot}>
        {arriving ? (
          <Animated.View entering={ZoomIn.springify().damping(12).delay(arrivals.find(item => item.userId === row.userId)?.delayMs ?? 0)}>
            <Ionicons name="checkmark-circle" size={CHECK_SIZE} color={ARRIVED} />
          </Animated.View>
        ) : (
          <View style={[styles.outline, { borderColor: glass.hairlineStrong }]} />
        )}
      </View>
      <View style={styles.rowText}>
        <HitherText typeRole="body" numberOfLines={1} style={[styles.name, { color: glass.textPrimary }]}>{row.name}</HitherText>
        <HitherText typeRole="caption" numberOfLines={1} style={[styles.detail, { color: glass.textSecondary }]}>
          {arriving ? t('rollCall.pillArrived') : detailOf(row, t)}
        </HitherText>
      </View>
      <View style={[styles.pill, { backgroundColor: arriving ? `${ARRIVED}26` : glass.fillStrong }]}>
        <HitherText typeRole="caption" style={[styles.pillText, { color: arriving ? ARRIVED : glass.textSecondary }]}>
          {arriving ? t('rollCall.pillArrived') : pillOf(row, t)}
        </HitherText>
      </View>
    </Animated.View>
  );

  const listBody = (
    <>
      <View style={styles.list}>
        {popRows.map((row, index) => pendingRow(row, index, true))}
        {rollCall.pending.map((row, index) => pendingRow(row, index, false))}
      </View>

      {arrivedRows.length > 0 ? (
        <Animated.View layout={layout} style={[styles.arrivedSection, { borderTopColor: glass.hairline }]}>
          <Pressable onPress={toggleArrived} accessibilityRole="button" accessibilityState={{ expanded }} style={styles.arrivedHeader}>
            <HitherText typeRole="callout" style={[styles.arrivedTitle, { color: glass.textSecondary }]}>
              {t('rollCall.arrivedSection', { count: arrivedRows.length })}
            </HitherText>
            <Animated.View style={chevronStyle}>
              <Ionicons name="chevron-down" size={18} color={glass.textSecondary} />
            </Animated.View>
          </Pressable>
          {expanded ? arrivedRows.map(row => (
            <Animated.View key={row.userId} layout={layout} entering={reducedMotion ? CROSSFADE : FadeIn.duration(220)}
              exiting={reducedMotion ? undefined : FadeOut.duration(160)} style={styles.row}>
              <View style={styles.checkSlot}>
                <Ionicons name="checkmark-circle" size={CHECK_SIZE} color={ARRIVED} />
              </View>
              <HitherText typeRole="body" numberOfLines={1} style={[styles.name, styles.rowText, { color: glass.textSecondary }]}>
                {row.name}
              </HitherText>
            </Animated.View>
          )) : null}
        </Animated.View>
      ) : null}
    </>
  );

  return (
    <Modal
      transparent
      visible
      animationType="none"
      statusBarTranslucent
      supportedOrientations={SUPPORTED_ORIENTATIONS}
      onRequestClose={close}
    >
      <Animated.View style={[StyleSheet.absoluteFill, styles.backdrop, backdropStyle]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityRole="button" accessibilityLabel={t('rollCall.close')} />
      </Animated.View>
      <View
        testID="roll-call-container"
        style={adaptive.wide ? [
          styles.wideContainer,
          {
            paddingLeft: adaptive.leftEdge,
            paddingRight: adaptive.rightEdge,
            paddingTop: topAnchor,
            paddingBottom: adaptive.bottomEdge,
          },
        ] : styles.center}
        pointerEvents="box-none"
      >
        <Animated.View
          testID="roll-call-card-frame"
          accessibilityViewIsModal
          style={[
            styles.cardFrame,
            adaptive.wide && { width: adaptive.panelWidth, maxWidth: adaptive.panelWidth },
            cardStyle,
          ]}
        >
          <Animated.View style={[styles.card, adaptive.wide && { maxHeight: wideMaxHeight }]} layout={layout}>
            <SwiftUIGlassSurface shape="roundedRectangle" cornerRadius={CARD_RADIUS} fallbackTintColor={glass.overlay}
              style={StyleSheet.absoluteFill} />
            <View
              ref={cardRef}
              collapsable={false}
              style={adaptive.wide ? [styles.wideCardInner, { maxHeight: Math.max(180, wideMaxHeight - CARD_VERTICAL_PADDING) }] : undefined}
            >
              <LayoutAnimationConfig skipEntering>
                <View style={styles.header}>
                  <View style={styles.headerText}>
                    <HitherText typeRole="title" style={[styles.title, { color: glass.textPrimary }]}>{t('rollCall.title')}</HitherText>
                    <Animated.View key={`summary-${landedCount}`} entering={CROSSFADE}>
                      <HitherText typeRole="caption" style={{ color: glass.textSecondary }}>
                        {`${t('rollCall.summary', { arrived: landedCount, total: rollCall.total })} · ${
                          minutesLeft > 0 ? t('rollCall.minutesLeft', { minutes: minutesLeft }) : t('rollCall.due')}`}
                      </HitherText>
                    </Animated.View>
                    <HitherText typeRole="caption" numberOfLines={1} style={[styles.origin, { color: glass.textSecondary }]}>
                      {t('rollCall.origin', { title: props.originTitle })}
                    </HitherText>
                  </View>
                  <View ref={ringRef} collapsable={false}>
                    <Animated.View key={reducedMotion ? `ring-${landedCount}` : 'ring'} entering={reducedMotion ? CROSSFADE : undefined}>
                      <Ring total={rollCall.total} filled={landedCount} sweepFrom={sweepFrom} track={glass.hairline}
                        pulseKey={pulseKey} reducedMotion={reducedMotion}
                        label={t('rollCall.ringLabel', { arrived: landedCount, total: rollCall.total })} />
                    </Animated.View>
                  </View>
                </View>

                {adaptive.wide ? (
                  <ScrollView style={styles.wideBody} showsVerticalScrollIndicator={false} bounces={false}>
                    {listBody}
                  </ScrollView>
                ) : listBody}

                <View style={styles.footer}>
                  {props.isLeader ? (
                    <>
                      <FooterButton title={t('rollCall.postpone')} onPress={() => act(props.onPostpone)} testID="roll-call-postpone" />
                      <FooterButton title={t('rollCall.depart')} primary onPress={() => act(props.onDepart)} testID="roll-call-depart" />
                    </>
                  ) : (
                    <>
                      {props.canReportLate ? (
                        <FooterButton title={t('rollCall.runningLate')} onPress={() => act(props.onRunningLate)} testID="roll-call-late" />
                      ) : null}
                      <FooterButton title={t('rollCall.close')} primary onPress={close} testID="roll-call-close" />
                    </>
                  )}
                </View>

                {arrivals.map((arrival, ahead) => arrival.flight ? null : (
                  <ArrivalTimer key={`timer-${arrival.userId}`} delayMs={arrival.delayMs}
                    onReady={() => void launch(arrival.userId, arrivalSegmentIndex(landed.length, ahead, rollCall.total))} />
                ))}
                {arrivals.map(arrival => arrival.flight ? (
                  <FlyingCheck key={`flight-${arrival.userId}`} userId={arrival.userId} from={arrival.flight.from} to={arrival.flight.to} onLanded={land} />
                ) : null)}
              </LayoutAnimationConfig>
            </View>
          </Animated.View>
        </Animated.View>
      </View>
    </Modal>
  );
}

/** Secondary actions use clear glass; the one primary action is brand-blue prominent glass. */
function FooterButton({ title, primary, onPress, testID }: {
  title: string;
  primary?: boolean;
  onPress: () => void;
  testID: string;
}) {
  return (
    <View style={styles.button}>
      <NativeGlassButton label={title} accessibilityLabel={title} onPress={onPress} testID={testID}
        layout="fill" height={BUTTON_HEIGHT} shape="capsule" fontWeight="semibold" centerText
        variant={primary ? 'glassProminent' : 'glass'} tintColor={primary ? HITHER_ACCENT : undefined} foregroundColor={glass.textPrimary} />
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: { backgroundColor: glass.scrim },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 },
  wideContainer: { flex: 1, alignItems: 'flex-start', justifyContent: 'flex-start' },
  cardFrame: { width: '100%', maxWidth: 420 },
  wideCardInner: { flexShrink: 1 },
  wideBody: { flexShrink: 1 },
  card: {
    borderRadius: CARD_RADIUS, paddingTop: 20, paddingBottom: 16, paddingHorizontal: 16,
  },
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingHorizontal: 4, marginBottom: 12 },
  headerText: { flex: 1, gap: 2 },
  title: { fontWeight: '700' },
  origin: { marginTop: 2 },
  ring: { width: RING_SIZE, height: RING_SIZE },
  list: { gap: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, paddingHorizontal: 10, borderRadius: 16 },
  checkSlot: { width: CHECK_SIZE, height: CHECK_SIZE, alignItems: 'center', justifyContent: 'center' },
  outline: { width: CHECK_SIZE - 2, height: CHECK_SIZE - 2, borderRadius: CHECK_SIZE, borderWidth: 2 },
  rowText: { flex: 1, minWidth: 0 },
  name: { fontWeight: '600' },
  detail: { marginTop: 1 },
  pill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  pillText: { fontWeight: '600' },
  arrivedSection: { marginTop: 10, paddingTop: 6, borderTopWidth: StyleSheet.hairlineWidth },
  arrivedHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8, paddingHorizontal: 10 },
  arrivedTitle: { fontWeight: '600' },
  footer: { flexDirection: 'row', gap: 10, marginTop: 14 },
  button: { flex: 1 },
  flyingCheck: { position: 'absolute', left: 0, top: 0, width: CHECK_SIZE, height: CHECK_SIZE },
});
