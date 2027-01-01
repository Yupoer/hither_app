import { HITHER_ACCENT } from '../../../theme/brand';
import { APP_TEXT_SIZE, APP_TEXT_LINE_HEIGHT } from '../../../theme/typeScale';
import React, { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Alert,
  Animated,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { AppText as Text } from '../../../components/AppText';
import MotionPressable from '../../../components/MotionPressable';
import { MotionView } from '../../../components/MotionView';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { useFonts } from 'expo-font';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Reanimated, { cancelAnimation, Easing, FadeIn, FadeOut, LayoutAnimationConfig, LinearTransition, ReduceMotion, runOnJS, useAnimatedReaction, useAnimatedStyle, useDerivedValue, useSharedValue, withDelay, withSequence, withSpring, withTiming, type SharedValue } from 'react-native-reanimated';
import { useD6PaneDrag, type D6PaneContentPart } from './useD6PaneDrag';
import { cardMorphFrame, cardMorphProgress, nextCardMorph, type CardMorph } from './d6CardMorph';
import { D6PaneFrame } from './D6PaneFrame';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import SwiftUIGlassSurface from '../../../components/SwiftUIGlassSurface';
import JourneyProgressFill from '../../../components/JourneyProgressFill';
import { OdometerText } from '../../../components/OdometerText';
import OverflowMarquee from '../../../components/OverflowMarquee';
import { HitherText } from '../../../components/HitherText';
import { usePreferences, useTheme } from '../../../state/PreferencesContext';
import { MAP_FLOATING_EDGE_INSET, MAP_FLOATING_GRABBER_HEIGHT, MAP_RECENTER_CAPSULE_WIDTH, MAP_GATHERING_CORNER_RADIUS, MAP_ISLAND_ACTION_HEIGHT,
  MAP_ISLAND_BOTTOM_INSET, MAP_ISLAND_CORNER_RADIUS, MAP_ISLAND_GRABBER_HEIGHT, MAP_ISLAND_HEIGHT,
  MAP_ISLAND_SIDE_INSET, SHEET_CORNER_ACTION_INSET, D6_SURFACE_COLORS, D6_SURFACE_BORDER_COLOR, D6_SURFACE_SOLID_COLOR, D6_SURFACE_SOLID_COLOR_LIGHT, accentShadowColor } from '../../../components/mapSheetChrome';
import MapRecenterControl from '../../../components/MapRecenterControl';
import { useMountEffect } from '../../../hooks/useMountEffect';
import { useForegroundUi, useVisibleUi } from '../../../state/foregroundUi';
import { liquidGlass } from '../../../native';
import { NativeD6SurfaceView } from '../../../native/d6Pane';
import { useReduceTransparency } from '../../../hooks/useReduceTransparency';
import { D6NativeSurface } from './D6NativeSurface';
import { startJourneyHoldHaptics } from '../../../native/journeyHoldHaptics';
import { formatDistance, type TravelMode } from '../../../utils/geo';
import { D6_DAY_PALETTE, D6_DAY_STRIP_HEIGHT } from '../d6Itinerary';
import type { Destination } from '../../../types';
import { d6MeetingDisplay, d6TravelTime } from '../d6GatheringHeader';
import { glass } from '../../../glass';
import { lightTap } from '../../../utils/haptics';
import { cancelledD6Touch, d6ActivationKind, type D6DragOwner } from './d6DragOwnership';
import SectionErrorBoundary from '../../../components/SectionErrorBoundary';
import {
  ADAPTIVE_CONTROLS_WIDTH,
  ADAPTIVE_LOW_DOCK_HEIGHT,
  ADAPTIVE_WIDE_DOCK_HEIGHT,
  computeAdaptiveLayout,
  type AdaptiveLayout,
} from '../../../utils/adaptiveLayout';
export { d6MeetingDisplay } from '../d6GatheringHeader';

export { HITHER_ACCENT as D6_ACCENT } from '../../../theme/brand';
export type D6Pane = 'itinerary' | 'team';
export type D6Journey = 'empty' | 'ready' | 'going' | 'arrived';
const FONT = 'BarlowCondensed-ExtraBoldItalic';
/** Stage one shows all stops or members; content taller than this share of the screen opens fully. */
const STAGE_ONE_LIMIT = 0.6;
const ITINERARY_BUTTON_SIZE = 52;
const TOP_BODY_INSET = 6;
const COMPACT_BODY_INSET = 14;
const TEAM_BODY_INSET = 6;
const PANE_FIT_SLACK = 8;
/** A day whose list barely outgrows the card scrolls instead of resizing it. */
const FIT_GROWTH_TOLERANCE = 12;
const MIN_PANE_BODY = 120;
const MIN_ITINERARY_BODY = D6_DAY_STRIP_HEIGHT;
const ISLAND_HIDE_OVERSHOOT = 24;
const TOP_HIDE_OVERSHOOT = 32;
const COMPACT_ISLAND_HIDE_SPAN = 180;
const COMPACT_TOP_HIDE_THRESHOLD = 0.5;
const COMPACT_TOP_HIDE_SPAN = 160;
const TOP_GRABBER_HEIGHT = 14;
const WIDE_DEFAULT_HEADER_HEIGHT = 116;
const WIDE_PANEL_SPRING = { damping: 28, stiffness: 280, mass: 0.8, overshootClamping: true } as const;
const WIDE_SWAP_PHASE1_MS = 150;
const WIDE_SWAP_PHASE2_MS = 260;
// Outgoing pane keeps sliding under the incoming one, then fades late so the hand-off reads as a tuck, not a vanish.
const WIDE_SWAP_EXIT_TUCK_MS = 300;
const WIDE_GLIDE_IN_MS = 420;
const WIDE_GLIDE_CONTENT_FADE_MS = 300;
// First open: the pane starts left of and slightly above its slot, then glides in once it has laid out.
const WIDE_GLIDE_FROM = { tx: -64, ty: -14, scale: 0.9 } as const;
const WIDE_GLIDE_OUT_MS = 180;
const WIDE_MORPH_DURATION_MS = 320;
const WIDE_MORPH_CONTENT_START = 0.12;
const WIDE_MORPH_CONTENT_SPAN = 0.25;
const WIDE_MORPH_ICON_SPAN = 0.35;
const WIDE_MORPH_FADE_END = 0.28;
/** Share of the compact card's open progress over which it fades in from the calendar button. */
const COMPACT_FADE_START = 0.03;
const COMPACT_FADE_SPAN = 0.2;
/** The completed last stop holds long enough for its check to read, then folds before the check's own fade-out. */
const CARD_FOLD_HOLD_MS = 900;
const CARD_FOLD_MS = 480;
const CONTROLS_ISLAND_GAP = 16;
/** Matching the island gap keeps the controls in place at rest and slides them off as soon as the island rises. */
const CONTROLS_SLIDE_BAND = CONTROLS_ISLAND_GAP;
const SIDE_HIDE_OVERSHOOT = 24;
const D6_COUNTDOWN_COLOR = '#7993FF';
/** Lightens saturated accents on dark glass so countdown metrics stay crisp across themes. */
function accentCountdownColor(accent: string): string {
  const clean = accent.trim();
  if (clean.toUpperCase() === HITHER_ACCENT) return D6_COUNTDOWN_COLOR;
  const match = /^#([0-9a-f]{6})$/i.exec(clean);
  if (!match) return clean || D6_COUNTDOWN_COLOR;
  const n = Number.parseInt(match[1], 16);
  const mix = (channel: number) => Math.round(channel + (255 - channel) * 0.22).toString(16).padStart(2, '0');
  return `#${mix((n >> 16) & 255)}${mix((n >> 8) & 255)}${mix(n & 255)}`;
}
/**
 * Scales the right-side going ETA proportionally with `textScale` (without inflating into the title
 * when facts wrap to two lines), while trimming Barlow Condensed's asymmetric top and bottom bearings
 * so the figure centers optically inside its stretched block.
 */
function goingMetricMetrics(textScale: number, value: string | undefined, hasReminder: boolean) {
  const scale = Math.max(1, Math.min(1.25, textScale || 1));
  const digits = (value ?? '').replace(/\D/g, '').length;
  const baseFont = digits >= 3 ? 64 : 74;
  const fontSize = Math.round(baseFont * scale);
  const lineHeight = Math.ceil(fontSize * 1.28);
  const marginTop = -Math.round(fontSize * (hasReminder ? 0.1 : 0.29));
  const marginBottom = -Math.round(fontSize * 0.24);
  const unitSize = Math.round(Math.min(25, Math.max(20, fontSize * 0.26)));
  return {
    number: { fontSize, lineHeight, marginTop, marginBottom },
    unit: { fontSize: unitSize, lineHeight: Math.ceil(unitSize * 1.25) },
  };
}
const REMAINING_TIME_SCALE = 1.25;
const END_HOLD_MS = 1500;
const FACT_TINT = { travel: '#AAC0FF', location: '#F9D48F', people: '#9CE6C7' };
const JOURNEY_BUTTON_DEPTH = 4;
const FONTS = { [FONT]: require('../../../../targets/live-activity/BarlowCondensed-ExtraBoldItalic.ttf') };
const MODE_ICON: Record<TravelMode, React.ComponentProps<typeof Ionicons>['name']> = {
  walk: 'walk-outline',
  transit: 'train-outline',
  drive: 'car-outline',
  bicycle: 'bicycle-outline',
};

export function useD6Numbers(enabled: boolean) {
  const [loaded] = useFonts(FONTS);
  return enabled && loaded ? FONT : undefined;
}

export function d6DayColor(day: number | null, colors: Readonly<Record<number, string>>) {
  return day == null || day < 1 ? '#64716E' : colors[day] ?? D6_DAY_PALETTE[(day - 1) % D6_DAY_PALETTE.length];
}

/** `resizes` keeps the glass in UIKit where its size follows a pane or it is handed over from one. */
export const D6Surface = React.memo(function D6Surface({ radius, thick = false, outlined = true, resizes = false, colorScheme = 'dark' }: {
  radius: number;
  thick?: boolean;
  outlined?: boolean;
  resizes?: boolean;
  colorScheme?: 'light' | 'dark';
}) {
  const reduced = useReduceTransparency();
  if (reduced) return <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius, backgroundColor: colorScheme === 'light' && liquidGlass.isLiquidGlassAvailable() ? D6_SURFACE_SOLID_COLOR_LIGHT : D6_SURFACE_SOLID_COLOR }]} />;
  const glassAvailable = liquidGlass.isLiquidGlassAvailable();
  if (glassAvailable && !(resizes && NativeD6SurfaceView)) return <SwiftUIGlassSurface style={StyleSheet.absoluteFill} cornerRadius={radius} colorScheme={colorScheme} />;
  const borderWidth = outlined ? StyleSheet.hairlineWidth : 0;
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: 'hidden' }]}>
      {NativeD6SurfaceView ? <D6NativeSurface radius={radius} thick={thick} outlined={outlined} /> : <>
        <BlurView style={StyleSheet.absoluteFill} intensity={thick ? 72 : 48} tint="dark" />
        <LinearGradient colors={D6_SURFACE_COLORS[thick ? 'thick' : 'thin']}
          style={[StyleSheet.absoluteFill, { borderRadius: radius, borderWidth, borderColor: D6_SURFACE_BORDER_COLOR }]} />
      </>}
    </View>
  );
});

export function D6IconButton({ name, label, onPress, style, testID }: {
  name: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  return (
    <MotionPressable testID={testID} accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={[styles.iconButton, style]}>
      <Ionicons name={name} size={23} color="#fff" />
    </MotionPressable>
  );
}

const Grabber = React.memo(function Grabber({ gesture, detent, snapTo, pressCancelled, label, testID, height = MAP_FLOATING_GRABBER_HEIGHT }: Pick<ReturnType<typeof useD6PaneDrag>, 'gesture' | 'detent' | 'snapTo' | 'pressCancelled'> & {
  label: string;
  testID: string;
  height?: number;
}) {
  return (
    <GestureDetector gesture={gesture}>
      <View collapsable={false} style={[styles.grabArea, { height }]}>
        <MotionPressable testID={testID} accessibilityRole="adjustable" accessibilityLabel={label}
          accessibilityValue={{ min: 0, max: 2, now: detent === 'closed' ? 0 : detent === 'half' ? 1 : 2 }}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={({ nativeEvent: { actionName } }) => {
            if (actionName === 'increment') snapTo(detent === 'closed' ? 'half' : 'full');
            if (actionName === 'decrement') snapTo(detent === 'full' ? 'half' : 'closed');
          }}
          onPress={event => { if (!cancelledD6Touch(pressCancelled.get(), event)) snapTo(detent === 'closed' || detent === 'full' ? 'half' : 'closed'); }}
          style={[styles.grabTarget, { height }]} hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}>
          <View style={styles.grab} />
        </MotionPressable>
      </View>
    </GestureDetector>
  );
});

export type D6MemberFace = { id: string; emoji: string; color: string; arrived: boolean };

type HeaderProps = {
  phase: D6Journey;
  travelMode: TravelMode;
  distance: number | null;
  eta: number | null;
  arrived: number;
  total: number;
  memberFaces?: readonly D6MemberFace[];
  displayFont?: string;
  marqueeEnabled: boolean;
  marqueeSpeed: number;
  reduceMotion?: boolean;
  zh: boolean;
};

const HEADER_LAYOUT = LinearTransition.duration(420).easing(Easing.inOut(Easing.cubic));
const HEADER_ENTER = FadeIn.duration(320);
const HEADER_EXIT = FadeOut.duration(180);

const HeaderFacts = React.memo(function HeaderFacts({ phase, travelMode, travelText, distanceText, arrived, total, memberFaces, largeText, zh }: Pick<HeaderProps, 'phase' | 'travelMode' | 'arrived' | 'total' | 'memberFaces' | 'zh'> & {
  travelText: string;
  distanceText: string;
  largeText: boolean;
}) {
  const { colors: themeColors } = useTheme();
  const visibleFaces = memberFaces && memberFaces.length > 0 ? memberFaces.slice(0, 6) : null;
  const overflowCount = total > 6 ? total - 6 : 0;
  return (
    <Reanimated.View key={phase} entering={HEADER_ENTER} exiting={HEADER_EXIT}
      style={styles.facts}>
      {phase === 'arrived' ? <View style={styles.fact}>
        <FactIcon name="people-outline" color={FACT_TINT.people} />
        <GatheringFact largeText={largeText}>{zh ? '全員到齊' : 'Everyone arrived'}</GatheringFact>
      </View> : (
        <>
          {phase === 'ready' ? <View style={styles.fact}>
            <FactIcon name={MODE_ICON[travelMode]} color={FACT_TINT.travel} />
            <GatheringFact largeText={largeText}>{travelText}</GatheringFact>
          </View> : null}
          <View style={styles.fact}>
            <FactIcon name="location-outline" color={FACT_TINT.location} />
            <GatheringFact largeText={largeText}>{distanceText}</GatheringFact>
          </View>
          {phase === 'going' && total > 0 ? (
            visibleFaces ? (
              <View
                accessible
                testID="d6-home-arrived-avatars"
                accessibilityLabel={`${arrived}/${total} ${zh ? '已到' : 'arrived'}`}
                style={styles.memberAvatars}
              >
                {visibleFaces.map((face, index) => (
                  <View
                    key={face.id}
                    style={[
                      styles.memberAvatar,
                      index > 0 && styles.memberAvatarOverlap,
                      { backgroundColor: face.color, zIndex: visibleFaces.length - index },
                      face.arrived
                        ? { opacity: 1, borderWidth: 1.5, borderColor: themeColors.accent }
                        : styles.memberAvatarUnarrived,
                    ]}
                  >
                    <HitherText typeRole="emoji" style={styles.memberAvatarEmoji}>{face.emoji}</HitherText>
                  </View>
                ))}
                {overflowCount > 0 ? (
                  <View style={[styles.memberOverflowPill, styles.memberAvatarOverlap]}>
                    <HitherText maxFontSizeMultiplier={1} scaleWithAppText={false} style={styles.memberOverflowText}>{`+${overflowCount}`}</HitherText>
                  </View>
                ) : null}
              </View>
            ) : (
              <View style={styles.fact}>
                <FactIcon name="people-outline" color={FACT_TINT.people} />
                <GatheringFact largeText={largeText}>{`${arrived}/${total} ${zh ? '已到' : 'arrived'}`}</GatheringFact>
              </View>
            )
          ) : null}
        </>
      )}
    </Reanimated.View>
  );
});

const HeaderMetric = React.memo(function HeaderMetric({
  phase,
  timeKind,
  timeValue,
  timeUnit,
  timeHot,
  timeDays,
  timeHours,
  timeMinutes,
  reminder,
  displayFont,
  largeText,
  compactGoing,
  textScale = 1,
  reduceMotion,
  zh,
}: {
  phase: D6Journey;
  timeKind: 'status' | 'countdown' | 'duration' | 'daysDuration' | 'time';
  timeValue?: string;
  timeUnit?: boolean;
  timeHot?: boolean;
  timeDays?: number;
  timeHours?: number;
  timeMinutes?: number;
  reminder?: string;
  displayFont?: string;
  largeText: boolean;
  compactGoing: boolean;
  textScale?: number;
  reduceMotion?: boolean;
  zh: boolean;
}) {
  const { colors: themeColors } = useTheme();
  const hotStyle = useMemo(() => ({ color: accentCountdownColor(themeColors.accent) }), [themeColors.accent]);
  const unit = 'm';
  const metricFont = useMemo(
    () => (displayFont ? { fontFamily: displayFont, fontStyle: 'normal' as const, fontWeight: '400' as const } : undefined),
    [displayFont],
  );
  const fittedGoing = useMemo(
    () => (compactGoing && (timeKind === 'countdown' || (timeKind === 'time' && timeUnit))
      ? goingMetricMetrics(textScale, timeValue, Boolean(reminder))
      : null),
    [compactGoing, reminder, textScale, timeKind, timeUnit, timeValue],
  );
  const isCountdown = timeKind === 'countdown';
  return (
    <View style={styles.metricColumn}>
      {reminder ? (
        <HitherText
          typeRole="caption"
          allowFontScaling={!largeText}
          numberOfLines={1}
          testID="d6-home-meeting-reminder"
          style={styles.reminder}
        >
          {reminder}
        </HitherText>
      ) : null}
      <Reanimated.View key={`${phase}:${timeKind}`} entering={HEADER_ENTER} exiting={HEADER_EXIT}
        style={timeKind === 'status' ? styles.timeStatus : styles.timeRow}>
        {timeKind === 'status' ? <>
          <Ionicons name="navigate-outline" size={17} color={FACT_TINT.travel} />
          <HitherText testID="d6-home-meeting-time" style={styles.timeStatusText}>{zh ? '估算中' : 'Calculating'}</HitherText>
        </> : timeKind === 'duration' ? (
          <View accessible accessibilityLabel={zh ? `${timeHours} 小時 ${timeMinutes} 分鐘` : `${timeHours} hours ${timeMinutes} minutes`}
            testID="d6-home-meeting-time" style={styles.durationRow}>
            <OdometerText typeRole="metric" allowFontScaling={!largeText} reduceMotion={reduceMotion} style={[styles.time, styles.durationTime, metricFont, hotStyle]} value={timeHours ?? 0} />
            <HitherText allowFontScaling={!largeText} style={[styles.timeUnit, styles.durationUnit, hotStyle]}>h</HitherText>
            <OdometerText typeRole="metric" allowFontScaling={!largeText} reduceMotion={reduceMotion} style={[styles.time, styles.durationTime, metricFont, hotStyle]} value={timeMinutes ?? 0} />
            <HitherText allowFontScaling={!largeText} style={[styles.timeUnit, styles.durationUnit, hotStyle]}>m</HitherText>
          </View>
        ) : timeKind === 'daysDuration' ? (
          <View
            accessible
            accessibilityLabel={
              (timeHours ?? 0) > 0
                ? (zh ? `${timeDays} 天 ${timeHours} 小時` : `${timeDays} days ${timeHours} hours`)
                : (zh ? `${timeDays} 天` : `${timeDays} days`)
            }
            testID="d6-home-meeting-time"
            style={styles.durationRow}
          >
            <OdometerText typeRole="metric" allowFontScaling={!largeText} reduceMotion={reduceMotion} style={[styles.time, styles.durationTime, metricFont, hotStyle]} value={timeDays ?? 0} />
            <HitherText allowFontScaling={!largeText} style={[styles.timeUnit, styles.durationUnit, hotStyle]}>d</HitherText>
            {(timeHours ?? 0) > 0 ? <>
              <OdometerText typeRole="metric" allowFontScaling={!largeText} reduceMotion={reduceMotion} style={[styles.time, styles.durationTime, metricFont, hotStyle]} value={timeHours ?? 0} />
              <HitherText allowFontScaling={!largeText} style={[styles.timeUnit, styles.durationUnit, hotStyle]}>h</HitherText>
            </> : null}
          </View>
        ) : <>
          <OdometerText typeRole="metric" scaleWithAppText={!fittedGoing} allowFontScaling={!largeText && !fittedGoing} reduceMotion={reduceMotion} testID="d6-home-meeting-time" style={[
            styles.time, largeText && styles.timeLarge, (isCountdown || timeUnit) && styles.remainingTime,
            largeText && (isCountdown || timeUnit) && styles.remainingTimeLarge, fittedGoing?.number, metricFont, timeHot && hotStyle,
          ]} value={timeValue ?? ''} />
          {timeUnit ? <HitherText scaleWithAppText={!fittedGoing} allowFontScaling={!largeText && !fittedGoing} style={[
            styles.timeUnit, styles.remainingUnit, largeText && styles.remainingUnitLarge, fittedGoing?.unit, timeHot && hotStyle,
          ]}>{unit}</HitherText> : null}
        </>}
      </Reanimated.View>
    </View>
  );
});

const Header = React.memo(function Header({ stop, phase, cardWidth,
  travelMode, distance, eta, arrived, total, memberFaces, displayFont, marqueeEnabled, marqueeSpeed, reduceMotion, zh }: HeaderProps & { stop: Destination; cardWidth: number }) {
  const { fontScale } = useWindowDimensions();
  const visible = useVisibleUi();
  const [now, setNow] = useState(Date.now);
  const [etaAnchor, setEtaAnchor] = useState<{ eta: number | null; at: number | null }>(() => ({ eta, at: null }));
  if (etaAnchor.eta !== eta) {
    setEtaAnchor({ eta, at: null });
  }
  const handleClockTick = useCallback((tickNow: number) => {
    setNow(tickNow);
    setEtaAnchor(current => (current.at == null ? { ...current, at: tickNow } : current));
  }, []);
  const { textScale = 1 } = usePreferences();
  const largeText = fontScale > 1.45;
  const going = phase === 'going';
  const effectiveEta = going && eta != null && Number.isFinite(eta) && eta >= 0 && eta < 3600
    ? Math.max(0, eta - (etaAnchor.at == null ? 0 : Math.max(0, (now - etaAnchor.at) / 1000)))
    : eta;
  const countdownActive = visible && (
    (phase === 'ready' && Boolean(stop.meetAt)) ||
    (going && eta != null && Number.isFinite(eta) && eta >= 0 && eta < 3600)
  );
  const time = d6MeetingDisplay(stop, phase, effectiveEta, now, zh ? 'zh-TW' : 'en-GB');
  const stacked = largeText || (going && cardWidth < 350 - MAP_FLOATING_EDGE_INSET * 2 && (time.kind === 'duration' || time.kind === 'daysDuration'));
  const compactGoing = going && !stacked;
  const hasTime = time.kind !== 'none';
  const itineraryDay = phase === 'ready' && stop.day != null && stop.day > 0 ? stop.day : null;
  const titleMaxWidth = cardWidth / 2 + 64 - SHEET_CORNER_ACTION_INSET - 1;
  const label = stop.title;
  const distanceText = distance == null ? '—' : formatDistance(distance);
  const travelText = phase === 'ready' ? d6TravelTime(eta, zh) : '';
  const titleStyle = useMemo(
    () => textScale === 1
      ? styles.title
      : [styles.title, {
          fontSize: Math.round((APP_TEXT_SIZE.title + 1) * textScale),
          lineHeight: Math.ceil((APP_TEXT_LINE_HEIGHT.title + 1) * textScale),
        }],
    [textScale],
  );
  return (
    <LayoutAnimationConfig skipEntering>
    <View style={[styles.headerRow, stacked && styles.headerRowStacked]}>
      {countdownActive ? <MeetingClock key={`${phase}:${stop.meetAt ?? ''}`} onTick={handleClockTick} intervalMs={1000} /> : null}
      <View style={[styles.headerMain,
        !stacked && !going && hasTime && { maxWidth: titleMaxWidth }, stacked && styles.headerMainStacked]}>
        {itineraryDay != null ? <Reanimated.View layout={HEADER_LAYOUT} entering={HEADER_ENTER} exiting={HEADER_EXIT}>
          <HitherText typeRole="caption" numberOfLines={1} style={styles.dayKicker}>
            {zh ? `第 ${itineraryDay} 天` : `Day ${itineraryDay}`}
          </HitherText>
        </Reanimated.View> : null}
        {!largeText && marqueeEnabled ? (
          <OverflowMarquee text={label} style={titleStyle} containerStyle={styles.titleMarquee} active={visible} pixelsPerSecond={marqueeSpeed} />
        ) : <HitherText typeRole="title" allowFontScaling={!largeText} style={[styles.title, largeText && styles.titleLarge]}
          numberOfLines={largeText ? 2 : 1}>{label}</HitherText>}
        <HeaderFacts phase={phase} travelMode={travelMode} travelText={travelText} distanceText={distanceText} arrived={arrived} total={total}
          memberFaces={memberFaces} largeText={largeText} zh={zh} />
      </View>
      {time.kind !== 'none' ? <View style={[styles.headerTrailing, stacked && styles.headerTrailingStacked]}>
        <HeaderMetric
          phase={phase}
          timeKind={time.kind}
          timeValue={time.kind === 'countdown' ? time.label : time.kind === 'time' ? time.value : undefined}
          timeUnit={time.kind === 'time' ? time.unit : undefined}
          timeHot={time.kind === 'countdown' ? time.hot : time.kind === 'time' ? time.hot : undefined}
          timeDays={time.kind === 'daysDuration' ? time.days : undefined}
          timeHours={time.kind === 'duration' || time.kind === 'daysDuration' ? time.hours : undefined}
          timeMinutes={time.kind === 'duration' ? time.minutes : undefined}
          reminder={time.reminder}
          displayFont={displayFont}
          largeText={largeText}
          compactGoing={compactGoing}
          textScale={textScale}
          reduceMotion={reduceMotion}
          zh={zh}
        />
      </View> : null}
    </View>
    </LayoutAnimationConfig>
  );
});

const WideGatheringHeader = React.memo(function WideGatheringHeader({ stop, phase, cardWidth,
  travelMode, distanceText, etaSeconds, arrived, total, memberFaces, displayFont, marqueeEnabled, marqueeSpeed, reduceMotion, zh }: Omit<HeaderProps, 'distance' | 'eta'> & {
  stop: Destination;
  cardWidth: number;
  distanceText: string;
  etaSeconds: number | null;
}) {
  const { fontScale } = useWindowDimensions();
  const visible = useVisibleUi();
  const [now, setNow] = useState(Date.now);
  const [etaAnchor, setEtaAnchor] = useState<{ eta: number | null; at: number | null }>(() => ({ eta: etaSeconds, at: null }));
  if (etaAnchor.eta !== etaSeconds) {
    setEtaAnchor({ eta: etaSeconds, at: null });
  }
  const handleClockTick = useCallback((tickNow: number) => {
    setNow(tickNow);
    setEtaAnchor(current => (current.at == null ? { ...current, at: tickNow } : current));
  }, []);
  const { textScale = 1 } = usePreferences();
  const largeText = fontScale > 1.45;
  const going = phase === 'going';
  const effectiveEta = going && etaSeconds != null && Number.isFinite(etaSeconds) && etaSeconds >= 0 && etaSeconds < 3600
    ? Math.max(0, etaSeconds - (etaAnchor.at == null ? 0 : Math.max(0, (now - etaAnchor.at) / 1000)))
    : etaSeconds;
  const countdownActive = visible && (
    (phase === 'ready' && Boolean(stop.meetAt)) ||
    (going && etaSeconds != null && Number.isFinite(etaSeconds) && etaSeconds >= 0 && etaSeconds < 3600)
  );
  const time = d6MeetingDisplay(stop, phase, effectiveEta, now, zh ? 'zh-TW' : 'en-GB');
  const stacked = largeText || (going && cardWidth < 350 - MAP_FLOATING_EDGE_INSET * 2 && (time.kind === 'duration' || time.kind === 'daysDuration'));
  const compactGoing = going && !stacked;
  const hasTime = time.kind !== 'none';
  const itineraryDay = phase === 'ready' && stop.day != null && stop.day > 0 ? stop.day : null;
  const titleMaxWidth = cardWidth / 2 + 64 - SHEET_CORNER_ACTION_INSET - 1;
  const label = stop.title;
  const travelText = phase === 'ready' ? d6TravelTime(etaSeconds, zh) : '';
  const titleStyle = useMemo(
    () => textScale === 1
      ? styles.title
      : [styles.title, {
          fontSize: Math.round((APP_TEXT_SIZE.title + 1) * textScale),
          lineHeight: Math.ceil((APP_TEXT_LINE_HEIGHT.title + 1) * textScale),
        }],
    [textScale],
  );
  return (
    <LayoutAnimationConfig skipEntering>
    <View style={styles.wideHeader}>
      {countdownActive ? <MeetingClock key={`${phase}:${stop.meetAt ?? ''}`} onTick={handleClockTick} intervalMs={1000} /> : null}
      {itineraryDay != null ? (
        <View style={styles.wideHeaderTopRow}>
          <View testID="home-wide-day-pill" style={styles.wideDayPill}>
            <HitherText typeRole="caption" numberOfLines={1} style={styles.wideDayPillText}>
              {zh ? `第 ${itineraryDay} 天` : `Day ${itineraryDay}`}
            </HitherText>
          </View>
        </View>
      ) : null}
      <View style={[styles.headerRow, stacked && styles.headerRowStacked]}>
        <View style={[styles.headerMain,
          !stacked && !going && hasTime && { maxWidth: titleMaxWidth }, stacked && styles.headerMainStacked]}>
          {!largeText && marqueeEnabled ? (
            <OverflowMarquee text={label} style={titleStyle} containerStyle={styles.titleMarquee} active={visible} pixelsPerSecond={marqueeSpeed} />
          ) : <HitherText typeRole="title" allowFontScaling={!largeText} style={[styles.title, largeText && styles.titleLarge]}
            numberOfLines={largeText ? 2 : 1}>{label}</HitherText>}
          <HeaderFacts phase={phase} travelMode={travelMode} travelText={travelText} distanceText={distanceText} arrived={arrived} total={total}
            memberFaces={memberFaces} largeText={largeText} zh={zh} />
        </View>
        {time.kind !== 'none' ? <View style={[styles.headerTrailing, stacked && styles.headerTrailingStacked]}>
          <HeaderMetric
            phase={phase}
            timeKind={time.kind}
            timeValue={time.kind === 'countdown' ? time.label : time.kind === 'time' ? time.value : undefined}
            timeUnit={time.kind === 'time' ? time.unit : undefined}
            timeHot={time.kind === 'countdown' ? time.hot : time.kind === 'time' ? time.hot : undefined}
            timeDays={time.kind === 'daysDuration' ? time.days : undefined}
            timeHours={time.kind === 'duration' || time.kind === 'daysDuration' ? time.hours : undefined}
            timeMinutes={time.kind === 'duration' ? time.minutes : undefined}
            reminder={time.reminder}
            displayFont={displayFont}
            largeText={largeText}
            compactGoing={compactGoing}
            textScale={textScale}
            reduceMotion={reduceMotion}
            zh={zh}
          />
        </View> : null}
      </View>
    </View>
    </LayoutAnimationConfig>
  );
});

function GatheringFact({ largeText, children }: { largeText: boolean; children: string }) {
  return <HitherText allowFontScaling={!largeText} style={[styles.factText, largeText && styles.factTextLarge]}>{children}</HitherText>;
}

function FactIcon({ name, color }: { name: React.ComponentProps<typeof Ionicons>['name']; color: string }) {
  return <View style={styles.factIcon} accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    <Ionicons name={name} size={18} color={color} />
  </View>;
}

function MeetingClock({ onTick, intervalMs = 1000 }: { onTick: (time: number) => void; intervalMs?: number }) {
  useMountEffect(() => {
    const tick = () => onTick(Date.now());
    const initial = setTimeout(tick, 0);
    const timer = setInterval(tick, intervalMs);
    return () => { clearTimeout(initial); clearInterval(timer); };
  });
  return null;
}

type CtaProps = {
  phase: D6Journey;
  canLead: boolean;
  asked: boolean;
  busy: boolean;
  progress: number | null;
  anyArrived?: boolean;
  reduceMotion: boolean;
  zh: boolean;
  onAction: () => void;
  onStop: () => Promise<boolean>;
};

const JourneyButton = React.memo(function JourneyButton({ phase, pressCancelled, canLead, asked, busy, progress, anyArrived = false, reduceMotion, zh, onAction, onStop, interactive,
  suspended, lowPowerMode, thermalState }: CtaProps & {
  interactive: boolean;
  pressCancelled: SharedValue<boolean>;
  suspended?: boolean;
  lowPowerMode?: boolean | null;
  thermalState?: string | null;
}) {
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.45;
  const base = Math.max(0, Math.min(1, progress ?? 0));
  const fill = useSharedValue(base);
  const [buttonDepth] = useState(() => new Animated.Value(0));
  const stopHoldFeedback = useRef<(() => void) | null>(null);
  const visible = useForegroundUi();
  const clearHoldFeedback = useCallback(() => {
    stopHoldFeedback.current?.();
    stopHoldFeedback.current = null;
  }, []);
  const [pressed, setPressed] = useState(false);
  const holding = useRef(false);
  const stoppedTouch = useRef(false);
  const [screenReader, setScreenReader] = useState(false);
  useMountEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isScreenReaderEnabled?.().then(value => { if (mounted) setScreenReader(value); });
    const subscription = AccessibilityInfo.addEventListener?.('screenReaderChanged', setScreenReader);
    return () => {
      mounted = false;
      subscription?.remove();
      clearHoldFeedback();
      cancelAnimation(fill);
      buttonDepth.stopAnimation();
    };
  });
  const animate = (target: number, duration: number) => fill.set(withTiming(target, { duration }));
  const cancelHold = useCallback(() => {
    clearHoldFeedback();
    holding.current = false;
    stoppedTouch.current = true;
    cancelAnimation(fill);
    fill.set(base);
    buttonDepth.stopAnimation();
    buttonDepth.setValue(0);
    setPressed(false);
  }, [base, buttonDepth, clearHoldFeedback, fill]);
  useAnimatedReaction(() => pressCancelled.get(), cancelled => {
    if (cancelled) runOnJS(cancelHold)();
  });
  const endWithConfirmation = () => Alert.alert(zh ? '結束導航？' : 'End navigation?', undefined, [
    { text: zh ? '取消' : 'Cancel', style: 'cancel' },
    { text: zh ? '結束導航' : 'End navigation', onPress: () => void onStop() },
  ]);
  const { colors: themeColors } = useTheme();
  const raisedShadow = useMemo(
    () => ({ boxShadow: [{ offsetX: 0, offsetY: JOURNEY_BUTTON_DEPTH, blurRadius: 0, color: accentShadowColor(themeColors.accent) }] }),
    [themeColors.accent],
  );
  const going = phase === 'going';
  const canHold = going && canLead && !screenReader && !busy && visible && interactive;
  const unavailable = !interactive || busy || (canLead ? false : going || phase === 'arrived' || phase === 'empty' || asked);
  const quiet = !canLead && (phase === 'empty' || phase === 'arrived' || asked);
  const elevated = !quiet;
  const depressed = pressed && !unavailable;
  const shadowVisible = elevated && !unavailable && !depressed;
  function moveFace(toValue: number) {
    if (reduceMotion) buttonDepth.setValue(0);
    else if (toValue === 0) Animated.spring(buttonDepth, { toValue: 0, stiffness: 340, damping: 18, mass: 0.8, useNativeDriver: true }).start();
    else Animated.timing(buttonDepth, { toValue, duration: 90, useNativeDriver: true }).start();
  }
  function runAction() {
    onAction();
  }
  const goingLabel = anyArrived ? (zh ? '已抵達' : 'Arrived') : (zh ? '前往中' : 'On the way');
  const label = phase === 'empty'
    ? canLead ? (zh ? '新增集合點' : 'Add a stop') : (zh ? '等待隊長' : 'Waiting for leader')
    : going ? goingLabel
      : phase === 'arrived' ? canLead ? (zh ? '完成' : 'Finish') : (zh ? '已抵達' : 'Arrived')
        : canLead ? (zh ? '出發' : 'Start')
          : asked ? (zh ? '已通知隊長' : 'Leader notified') : (zh ? '請隊長出發' : 'Ask leader to start');
  const goingAccessibilityLabel = anyArrived
    ? (zh ? '已抵達，按住結束導航' : 'Arrived, hold to end navigation')
    : (zh ? '前往中，按住結束導航' : 'On the way, hold to end navigation');
  return (
    <Pressable
      testID="home-journey-action"
      accessibilityRole="button"
      accessibilityLabel={going && canLead ? goingAccessibilityLabel : label}
      accessibilityHint={canHold ? (zh ? '按住 1.5 秒' : 'Hold for 1.5 seconds') : undefined}
      accessibilityState={{ disabled: unavailable, busy }}
      disabled={unavailable}
      delayLongPress={END_HOLD_MS}
      onLongPress={canHold ? () => {
        if (!holding.current || stoppedTouch.current || pressCancelled.get()) return;
        stoppedTouch.current = true;
        clearHoldFeedback();
        cancelAnimation(fill);
        fill.set(1);
        void onStop();
      } : undefined}
      style={[styles.cta, shadowVisible && (going ? styles.ctaGoingShadow : raisedShadow), busy && styles.busy]}
      onPressIn={() => {
        if (unavailable || pressCancelled.get()) return;
        stoppedTouch.current = false;
        setPressed(true);
        moveFace(JOURNEY_BUTTON_DEPTH);
        if (!canHold) {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
          return;
        }
        holding.current = true;
        clearHoldFeedback();
        stopHoldFeedback.current = startJourneyHoldHaptics(END_HOLD_MS);
        if (!reduceMotion) animate(1, END_HOLD_MS);
      }}
      onPressOut={() => {
        setPressed(false);
        moveFace(0);
        clearHoldFeedback();
        if (!holding.current) return;
        holding.current = false;
        cancelAnimation(fill);
        if (stoppedTouch.current || reduceMotion) fill.set(base);
        else animate(base, 160);
      }}
      onPress={event => {
        if (cancelledD6Touch(pressCancelled.get(), event)) return;
        if (stoppedTouch.current) {
          stoppedTouch.current = false;
          if (d6ActivationKind(event) === 'touch') return;
        }
        if (!going) return runAction();
        if (screenReader) return endWithConfirmation();
        if (!reduceMotion) fill.set(withSequence(withTiming(Math.max(base, .62), { duration: 240 }), withTiming(base, { duration: 430 })));
      }}
      onAccessibilityTap={() => {
        if (unavailable) return;
        if (going) endWithConfirmation();
        else runAction();
      }}
    >
      {!canHold ? <StopHoldCancellation cancel={() => {
        clearHoldFeedback();
        if (!holding.current) return;
        holding.current = false;
        cancelAnimation(fill);
        if (!stoppedTouch.current) fill.set(base);
        setPressed(false);
      }} /> : null}
      <Animated.View pointerEvents="none" style={[
        styles.ctaFace,
        elevated && !going && [styles.ctaRaisedFace, { backgroundColor: themeColors.accent }],
        depressed && (!elevated || reduceMotion) && styles.ctaSoftPressed,
        elevated && { transform: [{ translateY: buttonDepth }] },
        largeText && styles.ctaFaceLarge,
      ]}>
        {going ? <ProgressFill key={base} base={base} fill={fill} holding={holding} reduceMotion={reduceMotion} /> : null}
        {going ? <JourneyProgressFill fill={fill} color={themeColors.accent} running={!suspended}
          lowPowerMode={lowPowerMode} thermalState={thermalState} /> : null}
        {asked && !canLead ? <MotionView enter="fade"><Ionicons name="checkmark" size={18} color="#fff" /></MotionView> : null}
        <HitherText allowFontScaling={!largeText} numberOfLines={2} style={[styles.ctaText, elevated && !going && { color: themeColors.accentText }, largeText && styles.ctaTextLarge]}>{label}</HitherText>
      </Animated.View>
    </Pressable>
  );
});

function StopHoldCancellation({ cancel }: { cancel: () => void }) {
  useMountEffect(cancel);
  return null;
}

const PROGRESS_GLIDE_MS = 1050;

function ProgressFill({ base, fill, holding, reduceMotion }: {
  base: number; fill: SharedValue<number>; holding: React.RefObject<boolean>; reduceMotion: boolean;
}) {
  useMountEffect(() => {
    if (!holding.current) {
      fill.set(reduceMotion ? base : withTiming(base, { duration: PROGRESS_GLIDE_MS, easing: Easing.out(Easing.cubic) }));
    }
  });
  return null;
}

type HomeChromeProps = HeaderProps & CtaProps & {
  stop: Destination | null;
  pane: D6Pane | null;
  onPaneChange: (pane: D6Pane | null) => void;
  itinerary: ReactNode;
  team: ReactNode;
  footer?: ReactNode;
  /** Actions that replace the island while the itinerary is in selection mode. */
  floatingActions?: ReactNode;
  /** Content that replaces the top gathering card header (e.g., completed-stop footprint review). */
  headerOverride?: ReactNode;
  selfEmoji: string;
  selfColor: string;
  statusColor: string;
  teamEmoji?: string;
  teamColor?: string;
  onProfile: () => void;
  onCommands: () => void;
  onFit: () => void;
  onLocate: () => void;
  suspended?: boolean;
  commandsPresented: boolean;
  celebration: SharedValue<number>;
  onTopHeight: (height: number) => void;
  lowPowerMode?: boolean | null;
  thermalState?: string | null;
  error?: string | null;
};

type PaneContent = { leading: number; content: number | null };
type ItineraryFit = { open: boolean; height: number };
/** The card's last stop, kept on screen while a completed last stop folds into the calendar button. */
type RetainedStop = { stop: Destination | null; phase: D6Journey; leaving: boolean };

/** Layout passes report the same heights again; keeping the current state skips a whole-chrome render for each. */
function mergeContent(current: PaneContent, part: D6PaneContentPart): PaneContent {
  const next = { ...current, ...part };
  return next.leading === current.leading && next.content === current.content ? current : next;
}

export function D6HomeChrome(props: HomeChromeProps) {
  const insets = useSafeAreaInsets();
  const { height: screenHeight, width: screenWidth } = useWindowDimensions();
  const { top: insetTop, right: insetRight, bottom: insetBottom, left: insetLeft } = insets;
  const layout = useMemo(
    () => computeAdaptiveLayout({
      width: screenWidth,
      height: screenHeight,
      insets: { top: insetTop, right: insetRight, bottom: insetBottom, left: insetLeft },
    }),
    [screenWidth, screenHeight, insetTop, insetRight, insetBottom, insetLeft],
  );
  return layout.wide
    ? <D6WideChrome key={layout.tier} {...props} layout={layout} />
    : <D6CompactChrome {...props} layout={layout} />;
}

function D6CompactChrome(props: HomeChromeProps & { layout: AdaptiveLayout }) {
  const { pane, onPaneChange, itinerary, team, footer, floatingActions, selfEmoji, selfColor, statusColor,
    onProfile, onCommands, onFit, onLocate, suspended = false, commandsPresented, celebration, onTopHeight,
    stop, canLead, zh, error, phase, layout } = props;
  const { themeName } = useTheme();
  const [headerHeight, setHeaderHeight] = useState(82);
  const owner = useSharedValue<D6DragOwner>('idle');
  const openPane = useSharedValue<D6Pane | null>(pane);
  const [islandControlsHeight, setIslandControlsHeight] = useState(MAP_ISLAND_HEIGHT - MAP_ISLAND_GRABBER_HEIGHT);
  const [itineraryContent, setItineraryContent] = useState<PaneContent>({ leading: 0, content: null });
  const [teamContent, setTeamContent] = useState<PaneContent>({ leading: 0, content: null });
  const [controlsHeight, setControlsHeight] = useState(0);
  const [controlsCovered, setControlsCovered] = useState(false);
  const [itinerarySurfaceShown, setItinerarySurfaceShown] = useState(Boolean(stop));
  const [retained, setRetained] = useState<RetainedStop>({ stop, phase, leaving: false });
  if (stop) {
    if (retained.stop !== stop || retained.phase !== phase || retained.leaving) setRetained({ stop, phase, leaving: false });
  } else if (retained.stop && !retained.leaving) {
    setRetained(pane === 'itinerary' || props.headerOverride ? { stop: null, phase, leaving: false } : { ...retained, leaving: true });
  }
  const leaving = retained.leaving ? retained.stop : null;
  const folding = leaving != null;
  const shownStop = stop ?? leaving;
  const shownPhase = stop ? phase : retained.phase;
  const finishFold = useCallback(() => setRetained(current => current.leaving ? { ...current, stop: null, leaving: false } : current), []);
  const compact = !shownStop && !props.headerOverride;
  const morphing = compact || folding;
  const topOpen = pane === 'itinerary';
  const teamOpen = pane === 'team';
  const islandHidden = commandsPresented || floatingActions != null;
  const interactive = !suspended && !commandsPresented;
  const islandClosed = islandControlsHeight + MAP_ISLAND_GRABBER_HEIGHT;
  const screenHeight = layout.windowHeight;
  const topEdge = layout.topEdge;
  const bottom = layout.bottomEdge;
  const topClosed = compact ? TOP_GRABBER_HEIGHT : headerHeight + TOP_GRABBER_HEIGHT;
  const topVisibleHeight = compact ? ITINERARY_BUTTON_SIZE : topClosed;
  const topMaxFull = Math.max(
    topClosed,
    Math.max(120, screenHeight - topEdge - bottom),
  );
  const islandMaxFull = Math.max(islandClosed, screenHeight - bottom - topEdge);

  const [itineraryFit, setItineraryFit] = useState<ItineraryFit>({ open: topOpen, height: 0 });
  const measuredItinerary = itineraryContent.content == null ? null
    : topClosed + (compact ? COMPACT_BODY_INSET : TOP_BODY_INSET) + itineraryContent.leading + itineraryContent.content + PANE_FIT_SLACK;
  if (itineraryFit.open !== topOpen) {
    setItineraryFit({ open: topOpen, height: measuredItinerary ?? itineraryFit.height });
  } else if (
    measuredItinerary != null
    && (measuredItinerary > itineraryFit.height + FIT_GROWTH_TOLERANCE || measuredItinerary < itineraryFit.height - 1)
  ) {
    setItineraryFit({ ...itineraryFit, height: measuredItinerary });
  }
  const contentFull = (fit: number, closed: number, maxFull: number, minBody: number) =>
    Math.min(maxFull, Math.max(closed + minBody, fit));
  const stageOneHeight = (fit: number, closed: number, full: number, minBody: number) =>
    fit > screenHeight * STAGE_ONE_LIMIT ? full : Math.min(full, Math.max(closed + minBody, fit));
  const teamFit = islandClosed + (teamContent.content ?? 0) + TEAM_BODY_INSET;
  const topFull = contentFull(itineraryFit.height, topClosed, topMaxFull, MIN_ITINERARY_BODY);
  const islandFull = contentFull(teamFit, islandClosed, islandMaxFull, MIN_PANE_BODY);
  const itineraryOpenHeight = stageOneHeight(itineraryFit.height, topClosed, topFull, MIN_ITINERARY_BODY);
  const teamOpenHeight = stageOneHeight(teamFit, islandClosed, islandFull, MIN_PANE_BODY);

  const changeItinerary = useCallback((open: boolean) => onPaneChange(open ? 'itinerary' : null), [onPaneChange]);
  const changeTeam = useCallback((open: boolean) => onPaneChange(open ? 'team' : null), [onPaneChange]);
  const beginItineraryDrag = useCallback(() => {
    if (openPane.get() === 'team') onPaneChange(null);
  }, [onPaneChange, openPane]);
  const beginTeamDrag = useCallback(() => {
    if (openPane.get() === 'itinerary') onPaneChange(null);
  }, [onPaneChange, openPane]);
  const reportItinerary = useCallback((part: D6PaneContentPart) => setItineraryContent(current => mergeContent(current, part)), []);
  const reportTeam = useCallback((part: D6PaneContentPart) => setTeamContent(current => mergeContent(current, part)), []);
  const topPaneHeight = useSharedValue(topOpen ? itineraryOpenHeight : topClosed);
  const islandPaneHeight = useSharedValue(teamOpen ? teamOpenHeight : islandClosed);
  const cardMorph = useSharedValue<CardMorph>({ span: itineraryOpenHeight, open: topOpen });
  const cardExit = useSharedValue(1);
  useAnimatedReaction(() => topPaneHeight.get(), height => {
    const current = cardMorph.get();
    const next = nextCardMorph(current, { height, closed: topClosed, open: topOpen, target: itineraryOpenHeight });
    if (next !== current) cardMorph.set(next);
  }, [topOpen, topClosed, itineraryOpenHeight]);
  const cardFrameFloor = useDerivedValue(() => compact ? cardMorph.get().span : 0);
  const top = useD6PaneDrag({
    height: topPaneHeight, peer: { height: islandPaneHeight, closed: islandClosed },
    closed: topClosed,
    openHeight: itineraryOpenHeight,
    frameFloor: cardFrameFloor,
    enabled: interactive,
    full: topFull,
    direction: 1, open: topOpen, reduceMotion: props.reduceMotion, owner,
    onOpenChange: changeItinerary, onDragBegin: beginItineraryDrag, onContentHeight: reportItinerary,
  });
  const island = useD6PaneDrag({
    height: islandPaneHeight, peer: { height: topPaneHeight, closed: topClosed },
    closed: islandClosed, openHeight: teamOpenHeight, enabled: interactive && !islandHidden,
    full: islandFull,
    direction: -1, open: teamOpen, reduceMotion: props.reduceMotion, owner,
    onOpenChange: changeTeam, onDragBegin: beginTeamDrag, onContentHeight: reportTeam,
  });
  const topLabel = topOpen ? (zh ? '收合行程' : 'Close itinerary') : (zh ? '展開行程' : 'Open itinerary');
  const goRoute = () => {
    top.snapTo(top.detent === 'closed' || top.detent === 'full' ? 'half' : 'closed');
  };
  const openItineraryButton = () => top.snapTo('half');
  const showItinerary = topOpen || top.preview;
  const itineraryCollapsed = compact && !showItinerary;
  const topHeight = top.height;
  const islandHeight = island.height;
  const dockHidden = islandHidden || suspended;
  const islandOffset = useSharedValue(dockHidden ? 1 : 0);
  const topOffset = useSharedValue(suspended ? 1 : 0);
  const cueScale = useAnimatedStyle(() => ({ transform: [{ scale: 0.76 + celebration.get() * 0.24 }] }));
  const islandHideSpan = Math.max(1, Math.min(teamOpenHeight - islandClosed, COMPACT_ISLAND_HIDE_SPAN));
  const islandExpandProgress = useDerivedValue(() => {
    const raw = (islandHeight.get() - islandClosed) / islandHideSpan;
    return Math.min(1, Math.max(0, raw));
  });
  const [topHiddenByTeam, setTopHiddenByTeam] = useState(teamOpen);
  useAnimatedReaction(
    () => islandExpandProgress.get() > 0.5,
    (hidden, previous) => {
      if (hidden !== previous) runOnJS(setTopHiddenByTeam)(hidden);
    },
  );
  const topReciprocallyHidden = teamOpen || topHiddenByTeam;
  // iOS 26 glass mounted under an ancestor whose opacity animates up from 0 stays see-through after the fade ends,
  // so everything that carries glass here leaves and returns by sliding; only content above the glass ever fades.
  const topLift = useAnimatedStyle(() => {
    const lift = Math.max(
      islandExpandProgress.get() * (topEdge + topVisibleHeight + TOP_HIDE_OVERSHOOT),
      topOffset.get() * (topEdge + Math.max(topVisibleHeight, topHeight.get()) + TOP_HIDE_OVERSHOOT),
    );
    return { transform: [{ translateY: lift <= 0 ? 0 : -lift }] };
  });
  const topHideThreshold = screenHeight * COMPACT_TOP_HIDE_THRESHOLD;
  const islandTopEdge = screenHeight - bottom - islandClosed;
  const topHideSpan = Math.max(1, Math.min(COMPACT_TOP_HIDE_SPAN, Math.max(1, islandTopEdge - topHideThreshold)));
  const topExpandProgress = useDerivedValue(() => {
    const raw = (topEdge + topHeight.get() - topHideThreshold) / topHideSpan;
    return Math.min(1, Math.max(0, raw));
  });
  const [islandHiddenByTop, setIslandHiddenByTop] = useState(
    () => topOpen && (topEdge + itineraryOpenHeight - topHideThreshold) / topHideSpan > 0.5,
  );
  useAnimatedReaction(
    () => topExpandProgress.get() > 0.5,
    (hidden, previous) => {
      if (hidden !== previous) runOnJS(setIslandHiddenByTop)(hidden);
    },
  );
  const islandReciprocallyHidden = islandHidden || islandHiddenByTop;
  const cardWidth = layout.panelWidth;
  // With no stop the whole card scales into the calendar button at its anchored corner instead of being cropped.
  // A completed last stop folds its own card, at its current height, into the button through the same morph.
  const cardShape = useDerivedValue(() => compact ? cardMorphProgress(topHeight.get(), topClosed, cardMorph.get().span)
    : folding ? cardExit.get() : 1);
  const compactFrame = useDerivedValue(() => cardMorphFrame({ progress: cardShape.get(), height: topHeight.get(),
    span: folding ? topHeight.get() : cardMorph.get().span, width: cardWidth, button: ITINERARY_BUTTON_SIZE,
    radius: MAP_GATHERING_CORNER_RADIUS }));
  const [cardFolding, setCardFolding] = useState(false);
  useAnimatedReaction(() => morphing && cardShape.get() < 1, (shrinking, previous) => {
    if (shrinking !== previous) runOnJS(setCardFolding)(shrinking);
  });
  const itineraryMorph = useAnimatedStyle(() => {
    if (!morphing) return { width: cardWidth, height: topHeight.get(), transform: [{ scale: 1 }] };
    const frame = compactFrame.get();
    return { width: cardWidth, height: frame.height, borderRadius: frame.radius, transform: [{ scale: frame.scale }] };
  });
  // The card and the calendar button hand one glass surface over: the card holds it until it is fully folded,
  // then the button mounts its own at the same place and size.
  const contentOpacity = useDerivedValue(() => Math.min(1, Math.max(0, (cardShape.get() - COMPACT_FADE_START) / COMPACT_FADE_SPAN)));
  const itineraryContentFade = useAnimatedStyle(() => ({ opacity: contentOpacity.get() }));
  // The completion check is card content: it scales, clips and fades with the card, so it never outlives it.
  // The morph frame squares up toward the button, so the cover follows the card's own height rather than the frame.
  const cueFade = useAnimatedStyle(() => ({ height: topHeight.get(), opacity: celebration.get() * contentOpacity.get() }));
  useAnimatedReaction(() => cardShape.get() > 0, (shown, previous) => {
    if (shown !== previous) runOnJS(setItinerarySurfaceShown)(shown);
  });
  const itineraryButtonMorph = useAnimatedStyle(() => ({
    opacity: 1 - Math.min(1, Math.max(0, cardShape.get() / (COMPACT_FADE_START + COMPACT_FADE_SPAN))),
  }));
  const controlsBottom = bottom + islandClosed + CONTROLS_ISLAND_GAP;
  // Screen-space gap between the map controls and the nearer pane edge, negative while a pane overlaps them.
  // It runs on the UI thread so the controls slide off with a drag and return as soon as the pane clears them.
  const controlsClearance = useDerivedValue(() => {
    const controlsFloor = screenHeight - controlsBottom;
    const frame = compactFrame.get();
    const cardHeight = morphing ? frame.height * frame.scale : topHeight.get();
    const islandCeiling = screenHeight - bottom - islandHeight.get();
    return Math.min(controlsFloor - controlsHeight - (topEdge + cardHeight), islandCeiling - controlsFloor);
  });
  useAnimatedReaction(() => controlsClearance.get() <= 0, (covered, previous) => {
    if (covered !== previous) runOnJS(setControlsCovered)(covered);
  });
  const controlsSpan = MAP_RECENTER_CAPSULE_WIDTH + layout.compactSideInset + SIDE_HIDE_OVERSHOOT;
  const controlsShift = useAnimatedStyle(() => {
    const covered = 1 - Math.min(1, Math.max(0, controlsClearance.get() / CONTROLS_SLIDE_BAND));
    return { transform: [{ translateX: Math.max(covered, islandOffset.get()) * controlsSpan }] };
  });
  const controlsHidden = controlsCovered || dockHidden;
  const islandShift = useAnimatedStyle(() => {
    const hideProgress = Math.max(islandOffset.get(), topExpandProgress.get());
    return {
      transform: [{ translateY: hideProgress * (Math.max(islandClosed, islandHeight.get()) + bottom + ISLAND_HIDE_OVERSHOOT) }],
    };
  });
  const topStyle = useMemo(() => [styles.top, { width: cardWidth }], [cardWidth]);
  const topSurface = useMemo(
    () => itinerarySurfaceShown ? <D6Surface radius={MAP_GATHERING_CORNER_RADIUS} resizes /> : null,
    [itinerarySurfaceShown],
  );
  const { gesture: topGesture, detent: topDetent, snapTo: topSnapTo, pressCancelled: topPressCancelled } = top;
  const topGrabber = useMemo(() => <Reanimated.View style={itineraryContentFade}>
    <Grabber gesture={topGesture} detent={topDetent} snapTo={topSnapTo} pressCancelled={topPressCancelled} label={topLabel} testID="home-itinerary-grabber" height={TOP_GRABBER_HEIGHT} />
  </Reanimated.View>, [itineraryContentFade, topGesture, topDetent, topSnapTo, topPressCancelled, topLabel]);
  const islandStyle = useMemo(
    () => [styles.island, { bottom, left: layout.compactSideInset, right: layout.compactSideInset }],
    [bottom, layout.compactSideInset],
  );
  const islandLabel = teamOpen ? (zh ? '收合隊伍' : 'Close team') : (zh ? '展開隊伍' : 'Open team');
  const { gesture: islandGesture, detent: islandDetent, snapTo: islandSnapTo, pressCancelled: islandPressCancelled } = island;
  const islandGrabber = useMemo(() => <Grabber gesture={islandGesture} detent={islandDetent} snapTo={islandSnapTo}
    pressCancelled={islandPressCancelled} label={islandLabel} testID="home-team-toggle" height={MAP_ISLAND_GRABBER_HEIGHT} />,
  [islandGesture, islandDetent, islandSnapTo, islandPressCancelled, islandLabel]);
  return (
    <Reanimated.View pointerEvents={interactive ? 'box-none' : 'none'}
      accessibilityElementsHidden={!interactive} importantForAccessibility={interactive ? 'auto' : 'no-hide-descendants'}
      style={styles.layer}>
      {top.lifecycle}
      {island.lifecycle}
      <SyncPane key={pane ?? 'none'} pane={openPane} value={pane} />
      <SlideOffset key={`island:${dockHidden}`} offset={islandOffset} hidden={dockHidden} reduceMotion={props.reduceMotion} />
      <SlideOffset key={`top:${suspended}`} offset={topOffset} hidden={suspended} reduceMotion={props.reduceMotion} />
      {compact ? <CompactTopHeight report={onTopHeight} /> : null}
      {leaving ? <FoldLeavingCard key={leaving.id} progress={cardExit} paneHeight={topPaneHeight}
        reduceMotion={props.reduceMotion} onFolded={finishFold} /> : null}
      <Reanimated.View
        testID="home-compact-top-container"
        style={[StyleSheet.absoluteFill, topLift]}
        pointerEvents={topReciprocallyHidden ? 'none' : 'box-none'}
        accessibilityElementsHidden={topReciprocallyHidden}
        importantForAccessibility={topReciprocallyHidden ? 'no-hide-descendants' : 'auto'}
      >
        <Reanimated.View
          style={[styles.topMorph, { top: topEdge, right: layout.compactSideInset }, cardFolding && styles.topFolding, itineraryMorph]}
          pointerEvents={itineraryCollapsed || folding ? 'none' : 'box-none'}
          accessibilityElementsHidden={itineraryCollapsed || folding}
          importantForAccessibility={itineraryCollapsed || folding ? 'no-hide-descendants' : 'auto'}>
          <D6PaneFrame panel={top} direction={1} cornerRadius={MAP_GATHERING_CORNER_RADIUS} grabberHeight={TOP_GRABBER_HEIGHT}
            style={topStyle} open={topOpen} surface={topSurface}
            header={props.headerOverride ? (
              <View style={styles.headingButton} onLayout={({ nativeEvent: { layout: { height } } }) => {
                setHeaderHeight(height);
                onTopHeight(height + TOP_GRABBER_HEIGHT);
              }}>
                {props.headerOverride}
              </View>
            ) : shownStop ? <Reanimated.View style={itineraryContentFade}>
              <MotionPressable testID="home-itinerary-toggle" accessibilityRole="button" accessibilityHint={topLabel}
                onPress={event => {
                  if (cancelledD6Touch(top.pressCancelled.get(), event)) return;
                  goRoute();
                }} style={styles.headingButton}
                onLayout={({ nativeEvent: { layout: { height } } }) => {
                  setHeaderHeight(height);
                  onTopHeight(height + TOP_GRABBER_HEIGHT);
                }}>
                <Header stop={shownStop} phase={shownPhase} cardWidth={cardWidth} travelMode={props.travelMode}
                  distance={props.distance} eta={props.eta} arrived={props.arrived} total={props.total} memberFaces={props.memberFaces}
                  displayFont={props.displayFont} marqueeEnabled={props.marqueeEnabled} marqueeSpeed={props.marqueeSpeed} reduceMotion={props.reduceMotion} zh={zh} />
              </MotionPressable>
            </Reanimated.View> : undefined}
            body={<Reanimated.View collapsable={false} testID="d6-route-viewport" onLayout={top.contentDidLayout}
              style={[styles.topBody, compact && styles.topBodyCompact, itineraryContentFade]}>
              <SectionErrorBoundary source="d6_itinerary_pane">{itinerary}</SectionErrorBoundary>
            </Reanimated.View>}
            grabber={topGrabber}
          />
          <Reanimated.View testID="home-gathering-celebration" pointerEvents="none" accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants" style={[styles.celebrationCover, cueFade]}>
            <Reanimated.View style={[styles.celebrationBadge, cueScale]}>
              <Ionicons name="checkmark" size={24} color="#fff" />
            </Reanimated.View>
          </Reanimated.View>
        </Reanimated.View>
        {morphing ? <Reanimated.View pointerEvents={itineraryCollapsed ? 'auto' : 'none'}
          style={[styles.itineraryButton, { top: topEdge, right: layout.compactSideInset }]}>
          <MotionPressable testID="home-itinerary-button" accessibilityRole="button" onPress={openItineraryButton}
            accessibilityLabel={zh ? '查看行程' : 'View itinerary'} style={styles.itineraryButtonHit}>
            {itinerarySurfaceShown ? null : <D6Surface radius={ITINERARY_BUTTON_SIZE / 2} resizes />}
            <Reanimated.View testID="home-itinerary-button-icon" style={itineraryButtonMorph}>
              <Ionicons name="calendar-outline" size={23} color="#fff" />
            </Reanimated.View>
          </MotionPressable>
        </Reanimated.View> : null}
      </Reanimated.View>
      <Reanimated.View pointerEvents={controlsHidden ? 'none' : 'box-none'} testID="home-map-controls"
        accessibilityElementsHidden={controlsHidden} importantForAccessibility={controlsHidden ? 'no-hide-descendants' : 'auto'}
        onLayout={({ nativeEvent: { layout: { height } } }) => setControlsHeight(height)}
        style={[styles.controls, { right: layout.compactSideInset, bottom: controlsBottom }, controlsShift]}>
        <MapRecenterControl onFitAll={onFit} onLocate={onLocate} fitAllLabel={zh ? '縮放到全隊' : 'Fit team on map'}
          locateLabel={zh ? '回到我的位置' : 'Show my location'} surface={themeName === 'day' ? CAPSULE_DAY_SURFACE : CAPSULE_SURFACE} />
      </Reanimated.View>
      <Reanimated.View
        testID="home-compact-island-container"
        pointerEvents={islandReciprocallyHidden ? 'none' : 'box-none'}
        accessibilityElementsHidden={islandReciprocallyHidden}
        importantForAccessibility={islandReciprocallyHidden ? 'no-hide-descendants' : 'auto'}
        style={[StyleSheet.absoluteFill, islandShift]}
      >
        <D6PaneFrame panel={island} direction={-1} cornerRadius={MAP_ISLAND_CORNER_RADIUS} grabberHeight={MAP_ISLAND_GRABBER_HEIGHT}
          style={islandStyle} open={teamOpen} surface={ISLAND_SURFACE}
          body={<View collapsable={false} testID="d6-team-viewport" onLayout={island.contentDidLayout} style={styles.teamBody}>
            <SectionErrorBoundary source="d6_team_pane">{team}</SectionErrorBoundary>
          </View>}
          grabber={islandGrabber}
          footer={<View style={styles.islandControls} onLayout={({ nativeEvent: { layout: { height } } }) => {
            if (!footer) setIslandControlsHeight(height);
          }}>
            {error && !topOpen ? <MotionView enter="rise"><Text accessibilityRole="alert" style={styles.error}>{error}</Text></MotionView> : null}
            {footer ?? <View style={styles.islandRow}>
              <MotionPressable motion="depth" testID="home-profile" accessibilityRole="button" accessibilityLabel={zh ? '你' : 'You'} onPressIn={lightTap} onPress={event => { if (!cancelledD6Touch(island.pressCancelled.get(), event)) onProfile(); }} style={[styles.avatar, { borderColor: statusColor }]}>
                <View testID="home-profile-disc" style={[styles.avatarDisc, { backgroundColor: selfColor }]}>
                  <Text allowFontScaling={false} style={styles.avatarEmoji}>{selfEmoji}</Text>
                </View>
              </MotionPressable>
              <JourneyButton interactive={interactive} phase={phase} pressCancelled={island.pressCancelled} canLead={canLead} asked={props.asked} busy={props.busy}
                progress={props.progress} anyArrived={props.anyArrived} reduceMotion={props.reduceMotion} zh={zh} onAction={props.onAction} onStop={props.onStop}
                suspended={props.suspended} lowPowerMode={props.lowPowerMode} thermalState={props.thermalState} />
              <MotionPressable motion="depth" testID="home-commands" accessibilityRole="button" accessibilityLabel={zh ? '快捷指令' : 'Quick commands'} onPressIn={lightTap} onPress={event => { if (!cancelledD6Touch(island.pressCancelled.get(), event)) onCommands(); }} style={styles.commands}>
                <View>
                  <Ionicons name="chatbubble-outline" size={27} color="#fff" />
                  <Ionicons name="flash" size={13} color="#fff" style={styles.commandBolt} />
                </View>
              </MotionPressable>
            </View>}
          </View>}
        />
      </Reanimated.View>
      {floatingActions ? <Reanimated.View entering={FadeIn.duration(220)} exiting={FadeOut.duration(160)}
        pointerEvents="box-none" style={[styles.floatingActions, { bottom, left: layout.compactSideInset, right: layout.compactSideInset }]}>
        {floatingActions}
      </Reanimated.View> : null}
    </Reanimated.View>
  );
}

type WideLeftKind = 'none' | 'itinerary' | 'team';
type WideTransitionKind =
  | 'idle'
  | 'swap-to-team'
  | 'swap-to-itinerary'
  | 'itinerary-glide-in'
  | 'morph-collapse'
  | 'team-glide-in'
  | 'team-glide-out';
type WideIncomingMode = 'none' | 'swap' | 'glide';

function scheduleAfterPaint(callback: () => void): () => void {
  if (typeof requestAnimationFrame === 'function') {
    let secondFrame: number | null = null;
    const firstFrame = requestAnimationFrame(() => {
      secondFrame = requestAnimationFrame(() => callback());
    });
    return () => {
      cancelAnimationFrame(firstFrame);
      if (secondFrame != null) cancelAnimationFrame(secondFrame);
    };
  }
  const timer = setTimeout(callback, 0);
  return () => clearTimeout(timer);
}

type WideTransitionState = {
  id: number;
  current: WideLeftKind;
  kind: WideTransitionKind;
  exitingHeight: number;
  exitingCompact: boolean;
  exitingOpen: boolean;
  lastCompact: boolean;
  lastTopOpen: boolean;
};

type WideSlotContent = { itinerary: ReactNode; team: ReactNode; footer?: ReactNode };
const WideSlotContext = createContext<WideSlotContent>({ itinerary: null, team: null });

function WideItinerarySlot() {
  return useContext(WideSlotContext).itinerary;
}

function WideTeamSlot() {
  return useContext(WideSlotContext).team;
}

function WideFooterSlot() {
  const footer = useContext(WideSlotContext).footer;
  return footer ? <View style={styles.wideTeamFooter}>{footer}</View> : null;
}

const WIDE_ITINERARY_BODY = <SectionErrorBoundary source="d6_itinerary_pane"><WideItinerarySlot /></SectionErrorBoundary>;
const WIDE_TEAM_BODY = <SectionErrorBoundary source="d6_team_pane"><WideTeamSlot /></SectionErrorBoundary>;
const WIDE_TEAM_FOOTER = <WideFooterSlot />;

type WideChromeActions = {
  onPaneChange: (pane: D6Pane | null) => void;
  onAction: () => void;
  onStop: () => Promise<boolean>;
  onProfile: () => void;
  onCommands: () => void;
  onFit: () => void;
  onLocate: () => void;
  onTopHeight: (height: number) => void;
};

function createWideChromeActions() {
  let committed: WideChromeActions | undefined;
  return {
    commit: (next: WideChromeActions | undefined) => { committed = next; },
    onPaneChange: (pane: D6Pane | null) => committed?.onPaneChange(pane),
    onAction: () => committed?.onAction(),
    onStop: () => committed?.onStop() ?? Promise.resolve(false),
    onProfile: () => committed?.onProfile(),
    onCommands: () => committed?.onCommands(),
    onFit: () => committed?.onFit(),
    onLocate: () => committed?.onLocate(),
    onTopHeight: (height: number) => committed?.onTopHeight(height),
  };
}

function D6WideChrome(props: HomeChromeProps & { layout: AdaptiveLayout }) {
  const { pane, onPaneChange, itinerary, team, footer, floatingActions, selfEmoji, selfColor, statusColor,
    onProfile, onCommands, onFit, onLocate, suspended = false, commandsPresented, celebration, onTopHeight,
    stop, canLead, zh, error, phase, layout } = props;
  const [wideActions] = useState(createWideChromeActions);
  wideActions.commit({ onPaneChange, onAction: props.onAction, onStop: props.onStop, onProfile, onCommands, onFit, onLocate, onTopHeight });
  useMountEffect(() => () => wideActions.commit(undefined));
  const [wideHeaderHeight, setWideHeaderHeight] = useState(WIDE_DEFAULT_HEADER_HEIGHT);
  const pressCancelled = useSharedValue(false);
  const compact = !stop && !props.headerOverride;
  const topOpen = pane === 'itinerary';
  const teamOpen = pane === 'team';
  const alwaysExpanded = layout.alwaysExpandedItinerary;
  const draggableItinerary = layout.draggableWideItinerary;
  const islandHidden = commandsPresented || floatingActions != null;
  const interactive = !suspended && !commandsPresented;
  const topEdge = layout.topEdge;
  const bottom = layout.bottomEdge;

  const changeItinerary = useCallback((open: boolean) => wideActions.onPaneChange(open ? 'itinerary' : null), [wideActions]);
  const handleWideHeaderHeight = useCallback((height: number) => {
    setWideHeaderHeight(height);
    wideActions.onTopHeight(height);
  }, [wideActions]);

  const dockHidden = islandHidden || suspended;
  const islandOffset = useSharedValue(dockHidden ? 1 : 0);
  const leftOffset = useSharedValue(suspended ? 1 : 0);
  const leftSpan = layout.leftEdge + layout.panelWidth + SIDE_HIDE_OVERSHOOT;
  const leftShift = useAnimatedStyle(() => ({ transform: [{ translateX: -leftOffset.get() * leftSpan }] }));
  const rightSpan = layout.rightEdge + ADAPTIVE_CONTROLS_WIDTH + SIDE_HIDE_OVERSHOOT;
  const rightShift = useAnimatedStyle(() => ({ transform: [{ translateX: islandOffset.get() * rightSpan }] }));
  const currentLeftKind: WideLeftKind = teamOpen
    ? 'team'
    : (compact && !topOpen)
      ? 'none'
      : 'itinerary';
  const wideCelebrationHeight = teamOpen
    ? 0
    : (alwaysExpanded && !compact) || topOpen
      ? layout.leftPanelMaxHeight
      : (compact ? 0 : wideHeaderHeight);
  const cueFrame = useAnimatedStyle(() => {
    const opacity = celebration.get();
    return { opacity, height: opacity > 0 ? wideCelebrationHeight : 0 };
  });
  const cueScale = useAnimatedStyle(() => ({ transform: [{ scale: 0.76 + celebration.get() * 0.24 }] }));
  const dockHeight = layout.lowHeight ? ADAPTIVE_LOW_DOCK_HEIGHT : ADAPTIVE_WIDE_DOCK_HEIGHT;
  const islandShift = useAnimatedStyle(() => ({
    transform: [{ translateY: islandOffset.get() * (dockHeight + bottom + ISLAND_HIDE_OVERSHOOT) }],
  }));

  const [transition, setTransition] = useState<WideTransitionState>({
    id: 0,
    current: currentLeftKind,
    kind: 'idle',
    exitingHeight: layout.leftPanelMaxHeight,
    exitingCompact: compact,
    exitingOpen: topOpen,
    lastCompact: compact,
    lastTopOpen: topOpen,
  });

  if (transition.current !== currentLeftKind) {
    const prev = transition.current;
    let nextKind: WideTransitionKind = 'idle';
    let exitingHeight = layout.leftPanelMaxHeight;
    if (!props.reduceMotion) {
      if (prev === 'itinerary' && currentLeftKind === 'team') {
        nextKind = 'swap-to-team';
        exitingHeight = transition.lastCompact || alwaysExpanded || transition.lastTopOpen
          ? layout.leftPanelMaxHeight
          : Math.min(layout.leftPanelMaxHeight, wideHeaderHeight);
      } else if (prev === 'team' && currentLeftKind === 'itinerary') {
        nextKind = 'swap-to-itinerary';
        exitingHeight = layout.leftPanelMaxHeight;
      } else if (prev === 'none' && currentLeftKind === 'itinerary') {
        nextKind = 'itinerary-glide-in';
      } else if (prev === 'itinerary' && currentLeftKind === 'none' && compact) {
        nextKind = 'morph-collapse';
      } else if (prev === 'none' && currentLeftKind === 'team') {
        nextKind = 'team-glide-in';
      } else if (prev === 'team' && currentLeftKind === 'none') {
        nextKind = 'team-glide-out';
        exitingHeight = layout.leftPanelMaxHeight;
      }
    }
    setTransition({
      id: transition.id + 1,
      current: currentLeftKind,
      kind: nextKind,
      exitingHeight,
      exitingCompact: transition.lastCompact,
      exitingOpen: transition.lastTopOpen,
      lastCompact: compact,
      lastTopOpen: topOpen,
    });
  } else if (props.reduceMotion && transition.kind !== 'idle') {
    setTransition({ ...transition, kind: 'idle', lastCompact: compact, lastTopOpen: topOpen });
  } else if (transition.lastCompact !== compact || transition.lastTopOpen !== topOpen) {
    setTransition({ ...transition, lastCompact: compact, lastTopOpen: topOpen });
  }

  const completeTransition = useCallback((id: number) => {
    setTransition(current => (current.id === id && current.kind !== 'idle' ? { ...current, kind: 'idle' } : current));
  }, []);

  const [swapArmedId, setSwapArmedId] = useState(-1);
  const [swapPhase2Id, setSwapPhase2Id] = useState(-1);
  const swapActive = transition.kind === 'swap-to-team' || transition.kind === 'swap-to-itinerary';
  const glideActive = transition.kind === 'itinerary-glide-in' || transition.kind === 'team-glide-in';
  const swapArmed = !(swapActive || glideActive)
    || typeof requestAnimationFrame !== 'function'
    || swapArmedId === transition.id;
  const swapPhase: 1 | 2 = swapActive && swapPhase2Id === transition.id ? 2 : 1;
  const armCurrentSwap = useCallback(() => {
    setSwapArmedId(transition.id);
  }, [transition.id]);
  const advanceCurrentSwapPhase2 = useCallback(() => {
    setSwapPhase2Id(transition.id);
  }, [transition.id]);

  const morphCollapsing = transition.kind === 'morph-collapse';
  const itinerarySwapExiting = transition.kind === 'swap-to-team';
  const showItineraryPane = currentLeftKind === 'itinerary' || morphCollapsing || itinerarySwapExiting;
  const teamExitMode: 'none' | 'swap' | 'glide' = transition.kind === 'swap-to-itinerary'
    ? 'swap'
    : transition.kind === 'team-glide-out'
      ? 'glide'
      : 'none';
  const showTeamPane = teamOpen || teamExitMode !== 'none';
  const itineraryActive = !teamOpen && (topOpen || (alwaysExpanded && !compact));
  const itineraryEnterMode: WideIncomingMode = transition.kind === 'swap-to-itinerary'
    ? 'swap'
    : transition.kind === 'itinerary-glide-in'
      ? 'glide'
      : 'none';
  const paneButtonSize = layout.widePaneButtonSize;

  const handleItineraryButtonPress = useCallback(() => {
    if (teamOpen) wideActions.onPaneChange('itinerary');
    else if (compact || draggableItinerary) wideActions.onPaneChange(topOpen ? null : 'itinerary');
    else wideActions.onPaneChange('itinerary');
  }, [compact, draggableItinerary, teamOpen, topOpen, wideActions]);
  const handleTeamButtonPress = useCallback(() => {
    wideActions.onPaneChange(teamOpen ? null : 'team');
  }, [teamOpen, wideActions]);
  const handleCurrentTransitionComplete = useCallback(
    () => completeTransition(transition.id),
    [completeTransition, transition.id],
  );

  const slots = useMemo<WideSlotContent>(() => ({ itinerary, team, footer }), [itinerary, team, footer]);
  const distanceText = props.distance == null ? '—' : formatDistance(props.distance);
  const etaSeconds = props.eta == null || !Number.isFinite(props.eta)
    ? null
    : props.eta < 3600
      ? Math.max(0, Math.floor(props.eta))
      : Math.max(0, Math.floor(props.eta / 60)) * 60;
  const quantizedProgress = props.progress == null
    ? null
    : Math.round(Math.max(0, Math.min(1, props.progress)) * 200) / 200;

  return (
    <WideSlotContext.Provider value={slots}>
    <Reanimated.View pointerEvents={interactive ? 'box-none' : 'none'}
      accessibilityElementsHidden={!interactive} importantForAccessibility={interactive ? 'auto' : 'no-hide-descendants'}
      style={styles.layer}>
      <SlideOffset key={`island:${dockHidden}`} offset={islandOffset} hidden={dockHidden} reduceMotion={props.reduceMotion} />
      <SlideOffset key={`left:${suspended}`} offset={leftOffset} hidden={suspended} reduceMotion={props.reduceMotion} />
      {(swapActive || glideActive) && !swapArmed ? <SwapArmFallback key={`swap-arm:${transition.id}`} onArm={armCurrentSwap} /> : null}
      {compact ? <CompactTopHeight report={wideActions.onTopHeight} /> : null}
      <Reanimated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, leftShift]}>
      {showItineraryPane ? (
        draggableItinerary && stop ? (
          <D6WideDraggableItineraryPane
            open={itinerarySwapExiting ? transition.exitingOpen : topOpen}
            stop={stop}
            phase={phase}
            left={layout.leftEdge}
            top={topEdge}
            width={layout.panelWidth}
            maxHeight={layout.leftPanelMaxHeight}
            enterMode={itinerarySwapExiting ? 'none' : itineraryEnterMode}
            enterTransitionId={transition.id}
            swapExiting={itinerarySwapExiting}
            swapArmed={swapArmed}
            swapPhase={swapPhase}
            onSwapReady={!itinerarySwapExiting && (transition.kind === 'swap-to-itinerary' || transition.kind === 'itinerary-glide-in') ? armCurrentSwap : undefined}
            onGlideComplete={itineraryEnterMode === 'glide' ? handleCurrentTransitionComplete : undefined}
            onSwapPhase2={itinerarySwapExiting ? advanceCurrentSwapPhase2 : undefined}
            onSwapExitComplete={itinerarySwapExiting ? handleCurrentTransitionComplete : undefined}
            reduceMotion={props.reduceMotion}
            travelMode={props.travelMode}
            distanceText={distanceText}
            etaSeconds={etaSeconds}
            arrived={props.arrived}
            total={props.total}
            memberFaces={props.memberFaces}
            displayFont={props.displayFont}
            marqueeEnabled={props.marqueeEnabled}
            marqueeSpeed={props.marqueeSpeed}
            zh={zh}
            onOpenChange={changeItinerary}
            onHeaderHeight={handleWideHeaderHeight}
            headerOverride={props.headerOverride}
          />
        ) : (
          <D6WideItineraryPane
            stop={stop}
            phase={phase}
            left={layout.leftEdge}
            top={topEdge}
            width={layout.panelWidth}
            maxHeight={layout.leftPanelMaxHeight}
            enterMode={itinerarySwapExiting ? 'none' : itineraryEnterMode}
            enterTransitionId={transition.id}
            swapExiting={itinerarySwapExiting}
            swapArmed={swapArmed}
            swapPhase={swapPhase}
            onSwapReady={!itinerarySwapExiting && (transition.kind === 'swap-to-itinerary' || transition.kind === 'itinerary-glide-in') ? armCurrentSwap : undefined}
            onGlideComplete={itineraryEnterMode === 'glide' ? handleCurrentTransitionComplete : undefined}
            onSwapPhase2={itinerarySwapExiting ? advanceCurrentSwapPhase2 : undefined}
            onSwapExitComplete={itinerarySwapExiting ? handleCurrentTransitionComplete : undefined}
            collapsing={morphCollapsing}
            collapseTransitionId={transition.id}
            collapseButtonSize={paneButtonSize}
            onCollapseComplete={morphCollapsing ? handleCurrentTransitionComplete : undefined}
            travelMode={props.travelMode}
            distanceText={distanceText}
            etaSeconds={etaSeconds}
            arrived={props.arrived}
            total={props.total}
            memberFaces={props.memberFaces}
            displayFont={props.displayFont}
            marqueeEnabled={props.marqueeEnabled}
            marqueeSpeed={props.marqueeSpeed}
            reduceMotion={props.reduceMotion}
            zh={zh}
            onOpenChange={changeItinerary}
            onHeaderHeight={handleWideHeaderHeight}
            headerOverride={props.headerOverride}
          />
        )
      ) : null}
      <Reanimated.View testID="home-gathering-celebration" pointerEvents="none" accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[
          styles.celebrationLayer,
          { top: topEdge, left: layout.leftEdge, right: undefined, width: layout.panelWidth, zIndex: 5 },
          cueFrame,
        ]}>
        <Reanimated.View style={[styles.celebrationBadge, cueScale]}>
          <Ionicons name="checkmark" size={24} color="#fff" />
        </Reanimated.View>
      </Reanimated.View>
      {showTeamPane ? (
        <D6WideTeamPane
          left={layout.leftEdge}
          top={topEdge}
          width={layout.panelWidth}
          height={teamExitMode !== 'none' ? transition.exitingHeight : layout.leftPanelMaxHeight}
          enterMode={teamExitMode !== 'none' ? 'none' : transition.kind === 'swap-to-team' ? 'swap' : transition.kind === 'team-glide-in' ? 'glide' : 'none'}
          exitMode={teamExitMode}
          transitionId={transition.id}
          swapArmed={swapArmed}
          swapPhase={swapPhase}
          onSwapReady={teamExitMode === 'none' && (transition.kind === 'swap-to-team' || transition.kind === 'team-glide-in') ? armCurrentSwap : undefined}
          onGlideComplete={transition.kind === 'team-glide-in' ? handleCurrentTransitionComplete : undefined}
          onSwapPhase2={teamExitMode === 'swap' ? advanceCurrentSwapPhase2 : undefined}
          onExitComplete={teamExitMode !== 'none' ? handleCurrentTransitionComplete : undefined}
        />
      ) : null}
      </Reanimated.View>
      <Reanimated.View testID="home-wide-right-controls" pointerEvents={dockHidden ? 'none' : 'box-none'}
        accessibilityElementsHidden={dockHidden} importantForAccessibility={dockHidden ? 'no-hide-descendants' : 'auto'}
        style={[StyleSheet.absoluteFill, styles.wideDockLayer, rightShift]}>
        <WidePaneButtons
          rightEdge={layout.rightEdge}
          bottom={layout.widePaneButtonsBottom}
          gap={layout.widePaneButtonGap}
          buttonSize={paneButtonSize}
          itineraryActive={itineraryActive}
          teamOpen={teamOpen}
          zh={zh}
          onItineraryPress={handleItineraryButtonPress}
          onTeamPress={handleTeamButtonPress}
        />
        <WideMapControls
          rightEdge={layout.rightEdge}
          bottom={layout.controlsBottom}
          zh={zh}
          onFit={wideActions.onFit}
          onLocate={wideActions.onLocate}
        />
      </Reanimated.View>
      <Reanimated.View pointerEvents={islandHidden ? 'none' : 'box-none'}
        accessibilityElementsHidden={islandHidden} importantForAccessibility={islandHidden ? 'no-hide-descendants' : 'auto'}
        style={[StyleSheet.absoluteFill, styles.wideDockLayer, islandShift]}>
        <WideDock
          lowHeight={layout.lowHeight}
          dockRight={layout.dockRight}
          bottom={bottom}
          dockWidth={layout.dockWidth}
          error={error && !topOpen ? error : null}
          selfEmoji={selfEmoji}
          selfColor={selfColor}
          statusColor={statusColor}
          interactive={interactive}
          phase={phase}
          pressCancelled={pressCancelled}
          canLead={canLead}
          asked={props.asked}
          busy={props.busy}
          progress={quantizedProgress}
          anyArrived={props.anyArrived}
          reduceMotion={props.reduceMotion}
          zh={zh}
          suspended={props.suspended}
          lowPowerMode={props.lowPowerMode}
          thermalState={props.thermalState}
          onProfile={wideActions.onProfile}
          onCommands={wideActions.onCommands}
          onAction={wideActions.onAction}
          onStop={wideActions.onStop}
        />
      </Reanimated.View>
      {floatingActions ? <Reanimated.View entering={FadeIn.duration(220)} exiting={FadeOut.duration(160)}
        pointerEvents="box-none" style={[
          styles.floatingActions,
          { left: undefined, right: layout.dockRight, width: layout.dockWidth, bottom, zIndex: 5 },
        ]}>
        {floatingActions}
      </Reanimated.View> : null}
    </Reanimated.View>
    </WideSlotContext.Provider>
  );
}

const WidePaneButtons = React.memo(function WidePaneButtons({
  rightEdge,
  bottom,
  gap,
  buttonSize,
  itineraryActive,
  teamOpen,
  zh,
  onItineraryPress,
  onTeamPress,
}: {
  rightEdge: number;
  bottom: number;
  gap: number;
  buttonSize: number;
  itineraryActive: boolean;
  teamOpen: boolean;
  zh: boolean;
  onItineraryPress: () => void;
  onTeamPress: () => void;
}) {
  const radius = buttonSize / 2;
  return (
    <View
      testID="home-wide-pane-buttons"
      pointerEvents="box-none"
      style={[styles.widePaneButtons, { right: rightEdge, bottom, gap }]}
    >
      <MotionPressable
        testID="home-itinerary-button"
        accessibilityRole="button"
        accessibilityLabel={itineraryActive ? (zh ? '收合行程' : 'Close itinerary') : (zh ? '查看行程' : 'View itinerary')}
        accessibilityState={{ selected: itineraryActive }}
        onPressIn={lightTap}
        onPress={onItineraryPress}
        style={[styles.widePaneButton, { width: buttonSize, height: buttonSize, borderRadius: radius }]}
      >
        <D6Surface radius={radius} />
        {itineraryActive ? (
          <View
            pointerEvents="none"
            testID="home-itinerary-button-active"
            style={[styles.widePaneButtonActiveRing, { borderRadius: radius }]}
          />
        ) : null}
        <Ionicons name={itineraryActive ? 'calendar' : 'calendar-outline'} size={21} color="#fff" />
      </MotionPressable>
      <MotionPressable
        testID="home-team-toggle"
        accessibilityRole="button"
        accessibilityLabel={teamOpen ? (zh ? '收合隊伍' : 'Close team') : (zh ? '展開隊伍' : 'Open team')}
        accessibilityState={{ selected: teamOpen }}
        onPressIn={lightTap}
        onPress={onTeamPress}
        style={[styles.widePaneButton, { width: buttonSize, height: buttonSize, borderRadius: radius }]}
      >
        <D6Surface radius={radius} />
        {teamOpen ? (
          <View
            pointerEvents="none"
            testID="home-team-toggle-active"
            style={[styles.widePaneButtonActiveRing, { borderRadius: radius }]}
          />
        ) : null}
        <Ionicons name={teamOpen ? 'people' : 'people-outline'} size={21} color="#fff" />
      </MotionPressable>
    </View>
  );
});

const WideMapControls = React.memo(function WideMapControls({
  rightEdge,
  bottom,
  zh,
  onFit,
  onLocate,
}: {
  rightEdge: number;
  bottom: number;
  zh: boolean;
  onFit: () => void;
  onLocate: () => void;
}) {
  const { themeName } = useTheme();
  return (
    <View pointerEvents="box-none" testID="home-map-controls" style={[styles.controls, { right: rightEdge, bottom, zIndex: 3 }]}>
      <MapRecenterControl onFitAll={onFit} onLocate={onLocate} fitAllLabel={zh ? '縮放到全隊' : 'Fit team on map'}
        locateLabel={zh ? '回到我的位置' : 'Show my location'} surface={themeName === 'day' ? CAPSULE_DAY_SURFACE : CAPSULE_SURFACE} />
    </View>
  );
});

const WideDock = React.memo(function WideDock({
  lowHeight,
  dockRight,
  bottom,
  dockWidth,
  error,
  selfEmoji,
  selfColor,
  statusColor,
  interactive,
  phase,
  pressCancelled,
  canLead,
  asked,
  busy,
  progress,
  anyArrived,
  reduceMotion,
  zh,
  suspended,
  lowPowerMode,
  thermalState,
  onProfile,
  onCommands,
  onAction,
  onStop,
}: {
  lowHeight: boolean;
  dockRight: number;
  bottom: number;
  dockWidth: number;
  error: string | null;
  selfEmoji: string;
  selfColor: string;
  statusColor: string;
  interactive: boolean;
  phase: D6Journey;
  pressCancelled: SharedValue<boolean>;
  canLead: boolean;
  asked: boolean;
  busy: boolean;
  progress: number | null;
  anyArrived?: boolean;
  reduceMotion: boolean;
  zh: boolean;
  suspended?: boolean;
  lowPowerMode?: boolean | null;
  thermalState?: string | null;
  onProfile: () => void;
  onCommands: () => void;
  onAction: () => void;
  onStop: () => Promise<boolean>;
}) {
  return (
    <View
      testID="home-wide-dock"
      style={[
        styles.wideDock,
        lowHeight && styles.wideDockLowHeight,
        { right: dockRight, bottom, width: dockWidth },
      ]}
    >
      {ISLAND_SURFACE}
      {error ? <MotionView enter="rise"><Text accessibilityRole="alert" style={styles.error}>{error}</Text></MotionView> : null}
      <View style={styles.wideDockRow}>
        <WideDockProfileButton zh={zh} selfEmoji={selfEmoji} selfColor={selfColor} statusColor={statusColor} onProfile={onProfile} />
        <JourneyButton interactive={interactive} phase={phase} pressCancelled={pressCancelled} canLead={canLead} asked={asked} busy={busy}
          progress={progress} anyArrived={anyArrived} reduceMotion={reduceMotion} zh={zh} onAction={onAction} onStop={onStop}
          suspended={suspended} lowPowerMode={lowPowerMode} thermalState={thermalState} />
        <WideDockCommandsButton zh={zh} onCommands={onCommands} />
      </View>
    </View>
  );
});

const WideDockProfileButton = React.memo(function WideDockProfileButton({
  zh,
  selfEmoji,
  selfColor,
  statusColor,
  onProfile,
}: {
  zh: boolean;
  selfEmoji: string;
  selfColor: string;
  statusColor: string;
  onProfile: () => void;
}) {
  return (
    <MotionPressable motion="depth" testID="home-profile" accessibilityRole="button" accessibilityLabel={zh ? '你' : 'You'}
      onPressIn={lightTap} onPress={onProfile} style={[styles.avatar, { borderColor: statusColor }]}>
      <View testID="home-profile-disc" style={[styles.avatarDisc, { backgroundColor: selfColor }]}>
        <Text allowFontScaling={false} style={styles.avatarEmoji}>{selfEmoji}</Text>
      </View>
    </MotionPressable>
  );
});

const WideDockCommandsButton = React.memo(function WideDockCommandsButton({
  zh,
  onCommands,
}: {
  zh: boolean;
  onCommands: () => void;
}) {
  return (
    <MotionPressable motion="depth" testID="home-commands" accessibilityRole="button" accessibilityLabel={zh ? '快捷指令' : 'Quick commands'}
      onPressIn={lightTap} onPress={onCommands} style={styles.commands}>
      <View>
        <Ionicons name="chatbubble-outline" size={27} color="#fff" />
        <Ionicons name="flash" size={13} color="#fff" style={styles.commandBolt} />
      </View>
    </MotionPressable>
  );
});

function useWideIncomingMotion(
  mode: WideIncomingMode,
  transitionId: number,
  armed: boolean,
  swapPhase: 1 | 2,
  onGlideComplete?: () => void,
) {
  const tx = useSharedValue(mode === 'swap' ? -16 : mode === 'glide' ? WIDE_GLIDE_FROM.tx : 0);
  const ty = useSharedValue(mode === 'swap' ? 18 : mode === 'glide' ? WIDE_GLIDE_FROM.ty : 0);
  const scale = useSharedValue(mode === 'swap' ? 0.92 : mode === 'glide' ? WIDE_GLIDE_FROM.scale : 1);
  const contentOpacity = useSharedValue(mode === 'glide' ? 0 : 1);
  const zIndex = mode === 'swap' && swapPhase === 1 ? 2 : 4;
  const driver = (
    <SyncWideIncoming
      key={`${mode}:${transitionId}:${mode === 'swap' ? `${armed}:${swapPhase}` : mode === 'glide' ? `${armed}` : 'ready'}`}
      mode={mode}
      armed={mode === 'none' ? true : armed}
      swapPhase={swapPhase}
      tx={tx}
      ty={ty}
      scale={scale}
      contentOpacity={contentOpacity}
      onGlideComplete={onGlideComplete}
    />
  );
  return { tx, ty, scale, contentOpacity, zIndex, driver };
}

function SyncWideIncoming({ mode, armed, swapPhase, tx, ty, scale, contentOpacity, onGlideComplete }: {
  mode: WideIncomingMode;
  armed: boolean;
  swapPhase: 1 | 2;
  tx: SharedValue<number>;
  ty: SharedValue<number>;
  scale: SharedValue<number>;
  contentOpacity: SharedValue<number>;
  onGlideComplete?: () => void;
}) {
  useMountEffect(() => {
    if (mode === 'none') {
      tx.set(0);
      ty.set(0);
      scale.set(1);
      contentOpacity.set(1);
      return;
    }
    if (mode === 'glide') {
      tx.set(WIDE_GLIDE_FROM.tx);
      ty.set(WIDE_GLIDE_FROM.ty);
      scale.set(WIDE_GLIDE_FROM.scale);
      contentOpacity.set(0);
      if (!armed) return;
      const cancelPaint = scheduleAfterPaint(() => {
        tx.set(withTiming(0, { duration: WIDE_GLIDE_IN_MS, easing: Easing.out(Easing.quad) }, finished => {
          'worklet';
          if (finished && onGlideComplete) runOnJS(onGlideComplete)();
        }));
        ty.set(withTiming(0, { duration: WIDE_GLIDE_IN_MS, easing: Easing.out(Easing.quad) }));
        scale.set(withTiming(1, { duration: WIDE_GLIDE_IN_MS, easing: Easing.out(Easing.quad) }));
        contentOpacity.set(withTiming(1, { duration: WIDE_GLIDE_CONTENT_FADE_MS, easing: Easing.out(Easing.cubic) }));
      });
      return () => {
        cancelPaint();
        cancelAnimation(tx);
        cancelAnimation(ty);
        cancelAnimation(scale);
        cancelAnimation(contentOpacity);
      };
    }
    contentOpacity.set(1);
    if (swapPhase === 2) {
      tx.set(withTiming(0, { duration: WIDE_SWAP_PHASE2_MS, easing: Easing.out(Easing.cubic) }));
      ty.set(withTiming(0, { duration: WIDE_SWAP_PHASE2_MS, easing: Easing.out(Easing.cubic) }));
      scale.set(withTiming(1, { duration: WIDE_SWAP_PHASE2_MS, easing: Easing.out(Easing.cubic) }));
      return () => {
        cancelAnimation(tx);
        cancelAnimation(ty);
        cancelAnimation(scale);
      };
    }
    tx.set(-16);
    ty.set(18);
    scale.set(0.92);
    if (!armed) return;
    const cancelPaint = scheduleAfterPaint(() => {
      tx.set(withTiming(-5, { duration: WIDE_SWAP_PHASE1_MS, easing: Easing.out(Easing.cubic) }));
      ty.set(withTiming(8, { duration: WIDE_SWAP_PHASE1_MS, easing: Easing.out(Easing.cubic) }));
      scale.set(withTiming(0.96, { duration: WIDE_SWAP_PHASE1_MS, easing: Easing.out(Easing.cubic) }));
    });
    return () => {
      cancelPaint();
      cancelAnimation(tx);
      cancelAnimation(ty);
      cancelAnimation(scale);
    };
  });
  return null;
}

// Arms a swap whose incoming pane never reported onLayout, so the outgoing pane cannot stay stuck on top.
const WIDE_SWAP_ARM_FALLBACK_MS = 250;
function SwapArmFallback({ onArm }: { onArm: () => void }) {
  useMountEffect(() => {
    const timer = setTimeout(onArm, WIDE_SWAP_ARM_FALLBACK_MS);
    return () => clearTimeout(timer);
  });
  return null;
}

function SyncWideCollapse({ collapsing, morphProgress, onComplete }: {
  collapsing: boolean;
  morphProgress: SharedValue<number>;
  onComplete?: () => void;
}) {
  useMountEffect(() => {
    if (!collapsing) {
      morphProgress.set(1);
      return;
    }
    morphProgress.set(1);
    let doneTimer: ReturnType<typeof setTimeout> | null = null;
    const cancelPaint = scheduleAfterPaint(() => {
      morphProgress.set(withTiming(0, { duration: WIDE_MORPH_DURATION_MS, easing: Easing.inOut(Easing.cubic) }));
      if (onComplete) {
        doneTimer = setTimeout(onComplete, WIDE_MORPH_DURATION_MS + 10);
      }
    });
    return () => {
      cancelPaint();
      if (doneTimer) clearTimeout(doneTimer);
      cancelAnimation(morphProgress);
    };
  });
  return null;
}

function SyncWideExitReset({ active, tx, ty, scale, opacity }: {
  active: boolean;
  tx: SharedValue<number>;
  ty: SharedValue<number>;
  scale: SharedValue<number>;
  opacity: SharedValue<number>;
}) {
  useMountEffect(() => {
    if (active) return;
    cancelAnimation(tx);
    cancelAnimation(ty);
    cancelAnimation(scale);
    cancelAnimation(opacity);
    tx.set(0);
    ty.set(0);
    scale.set(1);
    opacity.set(1);
  });
  return null;
}

function SyncWideTeamGlideOut({ tx, scale, opacity, onComplete }: {
  tx: SharedValue<number>;
  scale: SharedValue<number>;
  opacity: SharedValue<number>;
  onComplete: () => void;
}) {
  useMountEffect(() => {
    tx.set(withTiming(-28, { duration: WIDE_GLIDE_OUT_MS, easing: Easing.out(Easing.cubic) }));
    scale.set(withTiming(0.95, { duration: WIDE_GLIDE_OUT_MS, easing: Easing.out(Easing.cubic) }));
    opacity.set(withTiming(0, { duration: WIDE_GLIDE_OUT_MS, easing: Easing.out(Easing.cubic) }));
    const doneTimer = setTimeout(onComplete, WIDE_GLIDE_OUT_MS + 10);
    return () => {
      clearTimeout(doneTimer);
      cancelAnimation(tx);
      cancelAnimation(scale);
      cancelAnimation(opacity);
    };
  });
  return null;
}

function SyncWideSwapExit({ phase, width, tx, ty, scale, opacity, onPhase2, onComplete }: {
  phase: 1 | 2;
  width: number;
  tx: SharedValue<number>;
  ty: SharedValue<number>;
  scale: SharedValue<number>;
  opacity: SharedValue<number>;
  onPhase2: () => void;
  onComplete: () => void;
}) {
  useMountEffect(() => {
    if (phase === 1) {
      const cancelPaint = scheduleAfterPaint(() => {
        tx.set(withTiming(Math.round(width * 0.48), { duration: WIDE_SWAP_PHASE1_MS, easing: Easing.out(Easing.cubic) }, finished => {
          'worklet';
          if (finished) runOnJS(onPhase2)();
        }));
        ty.set(withTiming(4, { duration: WIDE_SWAP_PHASE1_MS, easing: Easing.out(Easing.cubic) }));
        scale.set(withTiming(0.95, { duration: WIDE_SWAP_PHASE1_MS, easing: Easing.out(Easing.cubic) }));
      });
      return () => {
        cancelPaint();
        cancelAnimation(tx);
        cancelAnimation(ty);
        cancelAnimation(scale);
      };
    }
    tx.set(withTiming(14, { duration: WIDE_SWAP_EXIT_TUCK_MS, easing: Easing.inOut(Easing.cubic) }));
    ty.set(withTiming(18, { duration: WIDE_SWAP_EXIT_TUCK_MS, easing: Easing.inOut(Easing.cubic) }));
    scale.set(withTiming(0.93, { duration: WIDE_SWAP_EXIT_TUCK_MS, easing: Easing.inOut(Easing.cubic) }));
    // Ease-in curve: opacity stays ~90% through the first half of the tuck and fades in the second half.
    opacity.set(withTiming(0, { duration: WIDE_SWAP_EXIT_TUCK_MS, easing: Easing.bezier(0.55, 0, 0.85, 0.2) }, finished => {
      'worklet';
      if (finished) runOnJS(onComplete)();
    }));
    return () => {
      cancelAnimation(tx);
      cancelAnimation(ty);
      cancelAnimation(scale);
      cancelAnimation(opacity);
    };
  });
  return null;
}

const D6WideItineraryPane = React.memo(function D6WideItineraryPane({
  stop,
  phase,
  left,
  top,
  width,
  maxHeight,
  enterMode,
  enterTransitionId,
  swapExiting,
  swapArmed,
  swapPhase,
  onSwapReady,
  onGlideComplete,
  onSwapPhase2,
  onSwapExitComplete,
  collapsing,
  collapseTransitionId,
  collapseButtonSize,
  onCollapseComplete,
  travelMode,
  distanceText,
  etaSeconds,
  arrived,
  total,
  memberFaces,
  displayFont,
  marqueeEnabled,
  marqueeSpeed,
  zh,
  onOpenChange,
  onHeaderHeight,
  headerOverride,
  reduceMotion,
}: Omit<HeaderProps, 'distance' | 'eta'> & {
  stop: Destination | null;
  distanceText: string;
  etaSeconds: number | null;
  headerOverride?: ReactNode;
  left: number;
  top: number;
  width: number;
  maxHeight: number;
  enterMode: WideIncomingMode;
  enterTransitionId: number;
  swapExiting: boolean;
  swapArmed: boolean;
  swapPhase: 1 | 2;
  onSwapReady?: () => void;
  onGlideComplete?: () => void;
  onSwapPhase2?: () => void;
  onSwapExitComplete?: () => void;
  collapsing: boolean;
  collapseTransitionId: number;
  collapseButtonSize: number;
  onCollapseComplete?: () => void;
  onOpenChange: (open: boolean) => void;
  onHeaderHeight: (height: number) => void;
}) {
  const morphProgress = useSharedValue(1);
  const exitTx = useSharedValue(0);
  const exitTy = useSharedValue(0);
  const exitScale = useSharedValue(1);
  const exitOpacity = useSharedValue(1);
  const {
    tx: incomingTx,
    ty: incomingTy,
    scale: incomingScale,
    contentOpacity: incomingOpacity,
    zIndex: incomingZIndex,
    driver: incomingDriver,
  } = useWideIncomingMotion(collapsing || swapExiting ? 'none' : enterMode, enterTransitionId, swapArmed, swapPhase, onGlideComplete);

  // Keep D6Surface inside an opaque container on mount (iOS 26 glass stays transparent if mounted under opacity 0).
  const panelAnimatedStyle = useAnimatedStyle(() => {
    if (swapExiting) {
      return {
        height: maxHeight,
        borderRadius: MAP_GATHERING_CORNER_RADIUS,
        opacity: exitOpacity.get(),
        transform: [
          { translateX: exitTx.get() },
          { translateY: exitTy.get() },
          { scale: exitScale.get() },
        ],
      };
    }
    if (collapsing) {
      const p = morphProgress.get();
      const frame = cardMorphFrame({
        progress: p,
        height: maxHeight,
        span: maxHeight,
        width,
        button: collapseButtonSize,
        radius: MAP_GATHERING_CORNER_RADIUS,
      });
      const anchorX = left + collapseButtonSize / 2;
      const anchorY = top + collapseButtonSize / 2;
      const panelCenterX = left + width / 2;
      const panelCenterY = top + maxHeight / 2;
      const targetCenterX = anchorX + (panelCenterX - anchorX) * p;
      const targetCenterY = anchorY + (panelCenterY - anchorY) * p;
      const dx = targetCenterX - panelCenterX;
      const dy = targetCenterY - (top + frame.height / 2);
      return {
        height: frame.height,
        borderRadius: frame.radius,
        opacity: Math.min(1, Math.max(0, p / WIDE_MORPH_FADE_END)),
        transform: [{ translateX: dx }, { translateY: dy }, { scale: frame.scale }],
      };
    }
    return {
      height: maxHeight,
      borderRadius: MAP_GATHERING_CORNER_RADIUS,
      opacity: 1,
      transform: [
        { translateX: incomingTx.get() },
        { translateY: incomingTy.get() },
        { scale: incomingScale.get() },
      ],
    };
  });
  const contentFadeStyle = useAnimatedStyle(() => ({
    opacity: swapExiting
      ? 1
      : collapsing
        ? Math.min(1, Math.max(0, (morphProgress.get() - WIDE_MORPH_CONTENT_START) / WIDE_MORPH_CONTENT_SPAN))
        : incomingOpacity.get(),
  }));
  const morphIconStyle = useAnimatedStyle(() => {
    const p = morphProgress.get();
    const frame = cardMorphFrame({
      progress: p,
      height: maxHeight,
      span: maxHeight,
      width,
      button: collapseButtonSize,
      radius: MAP_GATHERING_CORNER_RADIUS,
    });
    const invScale = frame.scale > 0.001 ? 1 / frame.scale : 1;
    return {
      opacity: 1 - Math.min(1, Math.max(0, p / WIDE_MORPH_ICON_SPAN)),
      transform: [{ scale: invScale }],
    };
  });

  const zIndex = swapExiting ? (swapPhase === 1 ? 4 : 1) : collapsing ? 5 : incomingZIndex;

  return (
    // eslint-disable-next-line hither/no-fading-glass -- the pane mounts opaque; opacity only drops on exit or collapse
    <Reanimated.View
      testID={swapExiting ? 'home-wide-swap-exiting' : 'home-wide-itinerary-pane'}
      onLayout={onSwapReady}
      pointerEvents={collapsing || swapExiting ? 'none' : 'auto'}
      accessibilityElementsHidden={swapExiting}
      importantForAccessibility={swapExiting ? 'no-hide-descendants' : 'auto'}
      style={[
        styles.widePane,
        { left, top, width, zIndex },
        panelAnimatedStyle,
      ]}
    >
      {incomingDriver}
      <SyncWideExitReset key={`itinerary-exit-reset:${swapExiting}`} active={swapExiting} tx={exitTx} ty={exitTy} scale={exitScale} opacity={exitOpacity} />
      {swapExiting && swapArmed && onSwapPhase2 && onSwapExitComplete ? (
        <SyncWideSwapExit
          key={`itinerary-exit:${enterTransitionId}:${swapPhase}`}
          phase={swapPhase}
          width={width}
          tx={exitTx}
          ty={exitTy}
          scale={exitScale}
          opacity={exitOpacity}
          onPhase2={onSwapPhase2}
          onComplete={onSwapExitComplete}
        />
      ) : null}
      <SyncWideCollapse
        key={`${collapsing ? 'collapse' : 'idle'}:${collapseTransitionId}`}
        collapsing={collapsing}
        morphProgress={morphProgress}
        onComplete={onCollapseComplete}
      />
      <D6Surface radius={MAP_GATHERING_CORNER_RADIUS} resizes />
      <Reanimated.View style={[styles.widePaneInner, contentFadeStyle]}>
        {headerOverride ? (
          <View
            style={styles.wideHeading}
            onLayout={({ nativeEvent: { layout: { height } } }) => onHeaderHeight(height)}
          >
            {headerOverride}
          </View>
        ) : stop ? (
          <View>
            <View
              style={styles.wideHeading}
              onLayout={({ nativeEvent: { layout: { height } } }) => onHeaderHeight(height)}
            >
              <WideGatheringHeader
                stop={stop}
                phase={phase}
                cardWidth={width}
                travelMode={travelMode}
                distanceText={distanceText}
                etaSeconds={etaSeconds}
                arrived={arrived}
                total={total}
                memberFaces={memberFaces}
                displayFont={displayFont}
                marqueeEnabled={marqueeEnabled}
                marqueeSpeed={marqueeSpeed}
                reduceMotion={reduceMotion}
                zh={zh}
              />
            </View>
          </View>
        ) : (
          <View testID="home-wide-empty-header" style={styles.wideEmptyHeader}>
            <HitherText accessibilityRole="header" typeRole="title" style={styles.wideEmptyTitle}>
              {zh ? '行程' : 'Itinerary'}
            </HitherText>
            <MotionPressable
              testID="home-itinerary-close"
              accessibilityRole="button"
              accessibilityLabel={zh ? '收合行程' : 'Close itinerary'}
              onPressIn={lightTap}
              onPress={() => onOpenChange(false)}
              style={styles.wideCloseButton}
              hitSlop={8}
            >
              <Ionicons name="close" size={18} color="#fff" />
            </MotionPressable>
          </View>
        )}
        <View testID="home-wide-itinerary-divider" style={styles.wideDivider} />
        <View collapsable={false} testID="d6-route-viewport" style={styles.wideItineraryBody}>
          {WIDE_ITINERARY_BODY}
        </View>
      </Reanimated.View>
      {collapsing ? (
        <Reanimated.View
          testID="home-wide-morph-icon"
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[StyleSheet.absoluteFill, styles.wideMorphIconOverlay, morphIconStyle]}
        >
          <Ionicons name="calendar-outline" size={21} color="#fff" />
        </Reanimated.View>
      ) : null}
    </Reanimated.View>
  );
});

const D6WideDraggableItineraryPane = React.memo(function D6WideDraggableItineraryPane({
  open,
  stop,
  phase,
  left,
  top,
  width,
  maxHeight,
  enterMode,
  enterTransitionId,
  swapExiting,
  swapArmed,
  swapPhase,
  onSwapReady,
  onGlideComplete,
  onSwapPhase2,
  onSwapExitComplete,
  reduceMotion,
  travelMode,
  distanceText,
  etaSeconds,
  arrived,
  total,
  memberFaces,
  displayFont,
  marqueeEnabled,
  marqueeSpeed,
  zh,
  onOpenChange,
  onHeaderHeight,
  headerOverride,
}: Omit<HeaderProps, 'distance' | 'eta'> & {
  open: boolean;
  stop: Destination;
  distanceText: string;
  etaSeconds: number | null;
  headerOverride?: ReactNode;
  left: number;
  top: number;
  width: number;
  maxHeight: number;
  enterMode: WideIncomingMode;
  enterTransitionId: number;
  swapExiting: boolean;
  swapArmed: boolean;
  swapPhase: 1 | 2;
  onSwapReady?: () => void;
  onGlideComplete?: () => void;
  onSwapPhase2?: () => void;
  onSwapExitComplete?: () => void;
  reduceMotion: boolean;
  onOpenChange: (open: boolean) => void;
  onHeaderHeight: (height: number) => void;
}) {
  const [headerHeight, setHeaderHeight] = useState(WIDE_DEFAULT_HEADER_HEIGHT);
  const collapsedHeight = Math.min(maxHeight, headerHeight + TOP_GRABBER_HEIGHT);
  const expandedHeight = Math.max(collapsedHeight, maxHeight);
  const desiredHeight = open ? expandedHeight : collapsedHeight;
  const exitTx = useSharedValue(0);
  const exitTy = useSharedValue(0);
  const exitScale = useSharedValue(1);
  const exitOpacity = useSharedValue(1);
  const {
    tx: incomingTx,
    ty: incomingTy,
    scale: incomingScale,
    zIndex: incomingZIndex,
    driver: incomingDriver,
  } = useWideIncomingMotion(swapExiting ? 'none' : enterMode, enterTransitionId, swapArmed, swapPhase, onGlideComplete);

  const sheetHeight = useSharedValue(desiredHeight);
  const targetHeight = useSharedValue(desiredHeight);
  const dragStartHeight = useSharedValue(desiredHeight);
  const isDragging = useSharedValue(false);
  const panCancelledPress = useSharedValue(false);
  const [bodyVisible, setBodyVisible] = useState(open);

  useAnimatedReaction(
    () => sheetHeight.get() > collapsedHeight + 1,
    (shown, previous) => {
      if (shown !== previous) runOnJS(setBodyVisible)(shown);
    },
    [collapsedHeight],
  );

  const makePanGesture = useCallback(() => Gesture.Pan()
    .activeOffsetY([-6, 6])
    .failOffsetX([-12, 12])
    .maxPointers(1)
    .onTouchesDown(() => {
      'worklet';
      panCancelledPress.set(false);
    })
    .onStart(() => {
      'worklet';
      isDragging.set(true);
      panCancelledPress.set(true);
      cancelAnimation(sheetHeight);
      dragStartHeight.set(sheetHeight.get());
    })
    .onUpdate(({ translationY }: { translationY: number }) => {
      'worklet';
      const next = Math.max(collapsedHeight, Math.min(expandedHeight, dragStartHeight.get() + translationY));
      sheetHeight.set(next);
    })
    .onEnd(({ translationY, velocityY }: { translationY: number; velocityY: number }) => {
      'worklet';
      isDragging.set(false);
      const current = Math.max(collapsedHeight, Math.min(expandedHeight, dragStartHeight.get() + translationY));
      const span = Math.max(1, expandedHeight - collapsedHeight);
      const progress = (current - collapsedHeight) / span;
      const shouldExpand = velocityY > 240
        ? true
        : velocityY < -240
          ? false
          : progress >= 0.35;
      const target = shouldExpand ? expandedHeight : collapsedHeight;
      targetHeight.set(target);
      sheetHeight.set(reduceMotion ? target : withSpring(target, { ...WIDE_PANEL_SPRING, velocity: velocityY }));
      runOnJS(onOpenChange)(shouldExpand);
    })
    .onFinalize(() => {
      'worklet';
      if (!isDragging.get()) return;
      isDragging.set(false);
      const target = targetHeight.get();
      sheetHeight.set(reduceMotion ? target : withSpring(target, WIDE_PANEL_SPRING));
    }),
  [collapsedHeight, dragStartHeight, expandedHeight, isDragging, onOpenChange, panCancelledPress, reduceMotion, sheetHeight, targetHeight]);

  const headerPan = useMemo(() => makePanGesture(), [makePanGesture]);
  const grabberPan = useMemo(() => makePanGesture(), [makePanGesture]);

  const sheetAnimatedStyle = useAnimatedStyle(() => {
    if (swapExiting) {
      return {
        height: sheetHeight.get(),
        opacity: exitOpacity.get(),
        transform: [
          { translateX: exitTx.get() },
          { translateY: exitTy.get() },
          { scale: exitScale.get() },
        ],
      };
    }
    return {
      height: sheetHeight.get(),
      transform: [
        { translateX: incomingTx.get() },
        { translateY: incomingTy.get() },
        { scale: incomingScale.get() },
      ],
    };
  });
  const bodyFadeStyle = useAnimatedStyle(() => {
    const span = Math.max(1, expandedHeight - collapsedHeight);
    const progress = Math.min(1, Math.max(0, (sheetHeight.get() - collapsedHeight) / span));
    return { opacity: Math.min(1, progress * 1.6) };
  });

  const handleTogglePress = useCallback(() => {
    if (panCancelledPress.get()) {
      panCancelledPress.set(false);
      return;
    }
    onOpenChange(!open);
  }, [onOpenChange, open, panCancelledPress]);

  const toggleLabel = open ? (zh ? '收合行程' : 'Close itinerary') : (zh ? '展開行程' : 'Open itinerary');
  const showBody = open || bodyVisible;
  const zIndex = swapExiting ? (swapPhase === 1 ? 4 : 1) : incomingZIndex;

  return (
    // eslint-disable-next-line hither/no-fading-glass -- the pane mounts opaque; opacity only drops on exit or collapse
    <Reanimated.View
      testID={swapExiting ? 'home-wide-swap-exiting' : 'home-wide-itinerary-pane'}
      onLayout={onSwapReady}
      pointerEvents={swapExiting ? 'none' : 'auto'}
      accessibilityElementsHidden={swapExiting}
      importantForAccessibility={swapExiting ? 'no-hide-descendants' : 'auto'}
      style={[styles.widePane, { left, top, width, zIndex }, sheetAnimatedStyle]}
    >
      {incomingDriver}
      <SyncWideExitReset key={`drag-exit-reset:${swapExiting}`} active={swapExiting} tx={exitTx} ty={exitTy} scale={exitScale} opacity={exitOpacity} />
      {swapExiting && swapArmed && onSwapPhase2 && onSwapExitComplete ? (
        <SyncWideSwapExit
          key={`drag-exit:${enterTransitionId}:${swapPhase}`}
          phase={swapPhase}
          width={width}
          tx={exitTx}
          ty={exitTy}
          scale={exitScale}
          opacity={exitOpacity}
          onPhase2={onSwapPhase2}
          onComplete={onSwapExitComplete}
        />
      ) : null}
      <SyncWideSheetHeight
        key={`${desiredHeight}:${reduceMotion}`}
        sheetHeight={sheetHeight}
        targetHeight={targetHeight}
        target={desiredHeight}
        isDragging={isDragging}
        reduceMotion={reduceMotion}
      />
      <D6Surface radius={MAP_GATHERING_CORNER_RADIUS} resizes />
      <GestureDetector gesture={headerPan}>
        <View collapsable={false}>
          <MotionPressable
            testID="home-itinerary-toggle"
            accessibilityRole="button"
            accessibilityLabel={toggleLabel}
            onPressIn={lightTap}
            onPress={handleTogglePress}
            style={styles.wideDraggableHeading}
            onLayout={({ nativeEvent: { layout: { height } } }) => {
              const next = Math.ceil(height);
              if (next > 0 && next !== headerHeight) setHeaderHeight(next);
              onHeaderHeight(next + TOP_GRABBER_HEIGHT);
            }}
          >
            {headerOverride ?? (
              <WideGatheringHeader
                stop={stop}
                phase={phase}
                cardWidth={width}
                travelMode={travelMode}
                distanceText={distanceText}
                etaSeconds={etaSeconds}
                arrived={arrived}
                total={total}
                memberFaces={memberFaces}
                displayFont={displayFont}
                marqueeEnabled={marqueeEnabled}
                marqueeSpeed={marqueeSpeed}
                reduceMotion={reduceMotion}
                zh={zh}
              />
            )}
          </MotionPressable>
        </View>
      </GestureDetector>
      {showBody ? (
        <Reanimated.View style={[styles.wideDraggableBodyWrap, bodyFadeStyle]}>
          <View testID="home-wide-itinerary-divider" style={styles.wideDivider} />
          <View
            collapsable={false}
            testID="d6-route-viewport"
            pointerEvents={open && !swapExiting ? 'auto' : 'none'}
            accessibilityElementsHidden={!open || swapExiting}
            style={styles.wideItineraryBody}
          >
            {WIDE_ITINERARY_BODY}
          </View>
        </Reanimated.View>
      ) : (
        <View style={styles.wideDraggableSpacer} />
      )}
      <GestureDetector gesture={grabberPan}>
        <View collapsable={false} style={[styles.grabArea, { height: TOP_GRABBER_HEIGHT }]}>
          <MotionPressable
            testID="home-itinerary-grabber"
            accessibilityRole="adjustable"
            accessibilityLabel={toggleLabel}
            accessibilityValue={{ min: 0, max: 1, now: open ? 1 : 0 }}
            accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
            onAccessibilityAction={({ nativeEvent: { actionName } }) => {
              if (actionName === 'increment') onOpenChange(true);
              if (actionName === 'decrement') onOpenChange(false);
            }}
            onPress={handleTogglePress}
            style={[styles.grabTarget, { height: TOP_GRABBER_HEIGHT }]}
            hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
          >
            <View style={styles.grab} />
          </MotionPressable>
        </View>
      </GestureDetector>
    </Reanimated.View>
  );
});

const D6WideTeamPane = React.memo(function D6WideTeamPane({
  left,
  top,
  width,
  height,
  enterMode,
  exitMode,
  transitionId,
  swapArmed,
  swapPhase,
  onSwapReady,
  onGlideComplete,
  onSwapPhase2,
  onExitComplete,
}: {
  left: number;
  top: number;
  width: number;
  height: number;
  enterMode: WideIncomingMode;
  exitMode: 'none' | 'swap' | 'glide';
  transitionId: number;
  swapArmed: boolean;
  swapPhase: 1 | 2;
  onSwapReady?: () => void;
  onGlideComplete?: () => void;
  onSwapPhase2?: () => void;
  onExitComplete?: () => void;
}) {
  const exitTx = useSharedValue(0);
  const exitTy = useSharedValue(0);
  const exitScale = useSharedValue(1);
  const exitOpacity = useSharedValue(1);
  const {
    tx: incomingTx,
    ty: incomingTy,
    scale: incomingScale,
    contentOpacity: incomingOpacity,
    zIndex: incomingZIndex,
    driver: incomingDriver,
  } = useWideIncomingMotion(exitMode !== 'none' ? 'none' : enterMode, transitionId, swapArmed, swapPhase, onGlideComplete);
  const panelAnimatedStyle = useAnimatedStyle(() => {
    if (exitMode === 'swap') {
      return {
        opacity: exitOpacity.get(),
        transform: [
          { translateX: exitTx.get() },
          { translateY: exitTy.get() },
          { scale: exitScale.get() },
        ],
      };
    }
    if (exitMode === 'glide') {
      return {
        opacity: exitOpacity.get(),
        transform: [
          { translateX: exitTx.get() },
          { scale: exitScale.get() },
        ],
      };
    }
    return {
      transform: [
        { translateX: incomingTx.get() },
        { translateY: incomingTy.get() },
        { scale: incomingScale.get() },
      ],
    };
  });
  const contentFadeStyle = useAnimatedStyle(() => ({
    opacity: exitMode !== 'none' ? 1 : incomingOpacity.get(),
  }));

  const exiting = exitMode !== 'none';
  const testID = exitMode === 'swap'
    ? 'home-wide-swap-exiting'
    : exitMode === 'glide'
      ? 'home-wide-team-exiting'
      : 'home-wide-team-pane';
  const zIndex = exitMode === 'swap'
    ? (swapPhase === 1 ? 4 : 1)
    : exitMode === 'glide'
      ? 4
      : incomingZIndex;

  return (
    // eslint-disable-next-line hither/no-fading-glass -- the pane mounts opaque; opacity only drops on exit or collapse
    <Reanimated.View
      testID={testID}
      onLayout={onSwapReady}
      pointerEvents={exiting ? 'none' : 'auto'}
      accessibilityElementsHidden={exiting}
      importantForAccessibility={exiting ? 'no-hide-descendants' : 'auto'}
      style={[styles.widePane, { left, top, width, height, zIndex }, panelAnimatedStyle]}
    >
      {incomingDriver}
      <SyncWideExitReset key={`team-exit-reset:${exiting}`} active={exiting} tx={exitTx} ty={exitTy} scale={exitScale} opacity={exitOpacity} />
      {exitMode === 'swap' && swapArmed && onSwapPhase2 && onExitComplete ? (
        <SyncWideSwapExit
          key={`team-exit:${transitionId}:${swapPhase}`}
          phase={swapPhase}
          width={width}
          tx={exitTx}
          ty={exitTy}
          scale={exitScale}
          opacity={exitOpacity}
          onPhase2={onSwapPhase2}
          onComplete={onExitComplete}
        />
      ) : null}
      {exitMode === 'glide' && onExitComplete ? (
        <SyncWideTeamGlideOut
          key={`team-glide-out:${transitionId}`}
          tx={exitTx}
          scale={exitScale}
          opacity={exitOpacity}
          onComplete={onExitComplete}
        />
      ) : null}
      <D6Surface radius={MAP_GATHERING_CORNER_RADIUS} resizes />
      <Reanimated.View collapsable={false} testID="d6-team-viewport" style={[styles.wideTeamBody, contentFadeStyle]}>
        <View style={styles.wideTeamContent}>
          {WIDE_TEAM_BODY}
        </View>
        {WIDE_TEAM_FOOTER}
      </Reanimated.View>
    </Reanimated.View>
  );
});

function SyncWideSheetHeight({ sheetHeight, targetHeight, target, isDragging, reduceMotion }: {
  sheetHeight: SharedValue<number>;
  targetHeight: SharedValue<number>;
  target: number;
  isDragging: SharedValue<boolean>;
  reduceMotion: boolean;
}) {
  useMountEffect(() => {
    if (isDragging.get()) return;
    if (Math.abs(targetHeight.get() - target) <= 0.5 && Math.abs(sheetHeight.get() - target) <= 0.5) return;
    targetHeight.set(target);
    sheetHeight.set(reduceMotion ? target : withSpring(target, WIDE_PANEL_SPRING));
  });
  return null;
}

const ISLAND_SURFACE = <D6Surface radius={MAP_ISLAND_CORNER_RADIUS} resizes />;
/** The recenter capsule shares the card and island surface, so all home chrome reads at one transparency. */
const CAPSULE_SURFACE = <D6Surface radius={MAP_RECENTER_CAPSULE_WIDTH / 2} outlined={false} />;
const CAPSULE_DAY_SURFACE = <D6Surface radius={MAP_RECENTER_CAPSULE_WIDTH / 2} outlined={false} colorScheme="light" />;

function SyncPane({ pane, value }: { pane: SharedValue<D6Pane | null>; value: D6Pane | null }) {
  useMountEffect(() => { pane.set(value); });
  return null;
}

function SlideOffset({ offset, hidden, reduceMotion }: { offset: SharedValue<number>; hidden: boolean; reduceMotion: boolean }) {
  useMountEffect(() => {
    const target = hidden ? 1 : 0;
    offset.set(reduceMotion ? target : withTiming(target, { duration: hidden ? 240 : 320, easing: Easing.out(Easing.cubic) }));
  });
  return null;
}

/**
 * Folds the completed last stop's card into the calendar button. The pane is parked at the button's closed height
 * before the card hands over, so the compact morph picks up at the folded end instead of re-unfolding.
 */
function FoldLeavingCard({ progress, paneHeight, reduceMotion, onFolded }: {
  progress: SharedValue<number>;
  paneHeight: SharedValue<number>;
  reduceMotion: boolean;
  onFolded: () => void;
}) {
  useMountEffect(() => {
    progress.set(1);
    progress.set(withDelay(CARD_FOLD_HOLD_MS, withTiming(0, {
      duration: reduceMotion ? 0 : CARD_FOLD_MS, easing: Easing.inOut(Easing.cubic),
    }, finished => {
      if (!finished) return;
      cancelAnimation(paneHeight);
      paneHeight.set(TOP_GRABBER_HEIGHT);
      runOnJS(onFolded)();
    }), ReduceMotion.Never));
    return () => cancelAnimation(progress);
  });
  return null;
}

function CompactTopHeight({ report }: { report: (height: number) => void }) {
  useMountEffect(() => { report(ITINERARY_BUTTON_SIZE); });
  return null;
}

export const d6ChromeStyles = StyleSheet.create({
  text: { color: '#fff', fontSize: APP_TEXT_SIZE.caption, fontWeight: '600' },
  muted: { color: '#ffffff99', fontSize: APP_TEXT_SIZE.caption, fontVariant: ['tabular-nums'] },
  primary: { minHeight: 56, borderRadius: 28, backgroundColor: HITHER_ACCENT, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  softButton: { minHeight: 44, borderRadius: 999, backgroundColor: '#ffffff1f', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
});

const styles = StyleSheet.create({
  layer: { ...StyleSheet.absoluteFill, zIndex: 55 },
  hiddenIsland: { opacity: 0 },
  celebrationLayer: { position: 'absolute', left: MAP_FLOATING_EDGE_INSET, right: MAP_FLOATING_EDGE_INSET, zIndex: 1,
    borderRadius: MAP_GATHERING_CORNER_RADIUS, alignItems: 'center', justifyContent: 'center', backgroundColor: '#00000059' },
  celebrationCover: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 1, borderRadius: MAP_GATHERING_CORNER_RADIUS, alignItems: 'center',
    justifyContent: 'center', backgroundColor: '#00000059' },
  celebrationBadge: { width: 42, height: 42, borderRadius: 21, backgroundColor: glass.ok, alignItems: 'center', justifyContent: 'center' },
  topMorph: { position: 'absolute', right: MAP_FLOATING_EDGE_INSET, transformOrigin: 'right top' },
  topFolding: { overflow: 'hidden' },
  top: { position: 'absolute', right: 0, top: 0, borderRadius: MAP_GATHERING_CORNER_RADIUS },
  widePane: { position: 'absolute', borderRadius: MAP_GATHERING_CORNER_RADIUS, overflow: 'hidden' },
  widePaneInner: { flex: 1, minHeight: 0 },
  wideMorphIconOverlay: { alignItems: 'center', justifyContent: 'center' },
  wideDraggableBodyWrap: { flex: 1, minHeight: 0, overflow: 'hidden' },
  wideDraggableSpacer: { flex: 1, minHeight: 0 },
  wideHeading: { flexShrink: 0, paddingHorizontal: 16, paddingVertical: 14 },
  wideDraggableHeading: { flexShrink: 0, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 },
  wideHeader: { gap: 8 },
  wideHeaderTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 24 },
  wideDayPill: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999, backgroundColor: '#ffffff1f' },
  wideDayPillText: { color: '#ffffffe6', fontSize: APP_TEXT_SIZE.caption, lineHeight: APP_TEXT_LINE_HEIGHT.caption, fontWeight: '700' },
  wideDivider: { height: StyleSheet.hairlineWidth, backgroundColor: '#ffffff24', marginHorizontal: 16 },
  wideEmptyHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 14 },
  wideEmptyTitle: { color: '#fff', fontSize: APP_TEXT_SIZE.title, lineHeight: APP_TEXT_LINE_HEIGHT.title, fontWeight: '800' },
  wideCloseButton: { width: 30, height: 30, borderRadius: 15, backgroundColor: '#ffffff1f', alignItems: 'center', justifyContent: 'center', shadowOpacity: 0, shadowRadius: 0, elevation: 0 },
  wideItineraryBody: { flex: 1, minHeight: 0, paddingHorizontal: SHEET_CORNER_ACTION_INSET, paddingTop: 10, paddingBottom: 12 },
  wideTeamBody: { flex: 1, minHeight: 0, paddingHorizontal: SHEET_CORNER_ACTION_INSET, paddingTop: 14, paddingBottom: 14 },
  wideTeamContent: { flex: 1, minHeight: 0 },
  wideTeamFooter: { flexShrink: 0, paddingTop: 8 },
  widePaneButtons: { position: 'absolute', width: ADAPTIVE_CONTROLS_WIDTH, alignItems: 'center', zIndex: 3, shadowOpacity: 0, shadowRadius: 0, elevation: 0 },
  widePaneButton: { overflow: 'hidden', alignItems: 'center', justifyContent: 'center', shadowOpacity: 0, shadowRadius: 0, elevation: 0 },
  widePaneButtonActiveRing: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(121, 147, 255, 0.28)', borderWidth: 1, borderColor: 'rgba(121, 147, 255, 0.72)' },
  wideDockLayer: { zIndex: 3 },
  wideDock: { position: 'absolute', borderRadius: MAP_ISLAND_CORNER_RADIUS, paddingHorizontal: MAP_ISLAND_SIDE_INSET, paddingVertical: 13 },
  wideDockLowHeight: { paddingVertical: 7 },
  wideDockRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: MAP_ISLAND_ACTION_HEIGHT },
  headingButton: { flexShrink: 0, paddingHorizontal: SHEET_CORNER_ACTION_INSET, paddingTop: 18, paddingBottom: 4 },
  headerRow: { flexDirection: 'row', alignItems: 'stretch', gap: 16, minHeight: 60 },
  headerRowStacked: { flexDirection: 'column', alignItems: 'stretch', gap: 6 },
  headerMain: { flex: 1, minWidth: 0, gap: 10, justifyContent: 'center', paddingStart: 1 },
  headerMainStacked: { flex: 0 },
  titleMarquee: { flex: 0, minWidth: 0, alignSelf: 'stretch' },
  dayKicker: { color: '#ffffffb3', fontSize: APP_TEXT_SIZE.caption, lineHeight: APP_TEXT_LINE_HEIGHT.caption, fontWeight: '600' },
  title: { color: '#fff', fontSize: APP_TEXT_SIZE.title + 1, lineHeight: APP_TEXT_LINE_HEIGHT.title + 1, fontWeight: '800' },
  titleLarge: { fontSize: APP_TEXT_SIZE.heading, lineHeight: 37 },
  facts: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 19, rowGap: 9 },
  fact: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 22 },
  factIcon: { width: 18, height: 22, alignItems: 'center', justifyContent: 'center' },
  factText: { color: '#ffffffe8', fontSize: APP_TEXT_SIZE.body, lineHeight: 22, fontWeight: '600', fontVariant: ['tabular-nums'] },
  factTextLarge: { fontSize: APP_TEXT_SIZE.title, lineHeight: 29 },
  memberAvatars: { flexDirection: 'row', alignItems: 'center' },
  memberAvatar: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  memberAvatarOverlap: { marginLeft: -7 },
  memberAvatarUnarrived: { opacity: 0.38 },
  memberAvatarEmoji: { fontSize: 12, lineHeight: 16 },
  memberOverflowPill: { minWidth: 22, height: 22, paddingHorizontal: 5, borderRadius: 11, backgroundColor: '#ffffff24', alignItems: 'center', justifyContent: 'center', zIndex: 0 },
  memberOverflowText: { color: '#ffffffe8', fontSize: 11, lineHeight: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  headerTrailing: { marginLeft: 'auto', alignItems: 'flex-end', justifyContent: 'center', flexShrink: 0 },
  headerTrailingStacked: { alignSelf: 'flex-end' },
  metricColumn: { alignItems: 'flex-end', justifyContent: 'center' },
  reminder: { color: '#ffffffb3', fontSize: 12, lineHeight: 16, fontWeight: '700', textAlign: 'right' },
  timeRow: { flexShrink: 0, flexDirection: 'row', alignItems: 'baseline', gap: 4, marginRight: 2 },
  durationRow: { flexDirection: 'row', alignItems: 'baseline', gap: 3 },
  durationTime: { lineHeight: APP_TEXT_LINE_HEIGHT.metric },
  durationUnit: { fontSize: APP_TEXT_SIZE.caption * REMAINING_TIME_SCALE },
  timeStatus: { flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 8,
    borderRadius: 16, backgroundColor: '#B4C7FF1F' },
  timeStatusText: { color: '#E0E9FF', fontSize: APP_TEXT_SIZE.caption, fontWeight: '700' },
  time: { color: '#fff', fontSize: APP_TEXT_SIZE.metric, lineHeight: APP_TEXT_LINE_HEIGHT.metric, letterSpacing: 0.25, fontStyle: 'italic', fontWeight: '800', fontVariant: ['tabular-nums'] },
  timeLarge: { fontSize: APP_TEXT_SIZE.metric, lineHeight: 72 },
  timeUnit: { color: '#ffffffd0', fontSize: APP_TEXT_SIZE.body, fontWeight: '700' },
  remainingTime: { fontSize: APP_TEXT_SIZE.metric * REMAINING_TIME_SCALE, lineHeight: APP_TEXT_LINE_HEIGHT.metric * REMAINING_TIME_SCALE },
  remainingTimeLarge: { lineHeight: 72 * REMAINING_TIME_SCALE },
  remainingUnit: { fontSize: APP_TEXT_SIZE.body * REMAINING_TIME_SCALE },
  remainingUnitLarge: { fontSize: APP_TEXT_SIZE.title * REMAINING_TIME_SCALE },
  hot: { color: D6_COUNTDOWN_COLOR },
  topBody: { flex: 1, minHeight: 0, paddingHorizontal: SHEET_CORNER_ACTION_INSET, marginTop: TOP_BODY_INSET },
  topBodyCompact: { marginTop: COMPACT_BODY_INSET },
  itineraryButton: { position: 'absolute', right: MAP_FLOATING_EDGE_INSET, width: ITINERARY_BUTTON_SIZE, height: ITINERARY_BUTTON_SIZE },
  itineraryButtonHit: { flex: 1, borderRadius: ITINERARY_BUTTON_SIZE / 2, alignItems: 'center', justifyContent: 'center' },
  floatingActions: { position: 'absolute', left: MAP_FLOATING_EDGE_INSET, right: MAP_FLOATING_EDGE_INSET },
  teamBody: { flex: 1, minHeight: 0, paddingHorizontal: SHEET_CORNER_ACTION_INSET, marginBottom: TEAM_BODY_INSET },
  islandControls: { flexShrink: 0, paddingHorizontal: MAP_ISLAND_SIDE_INSET },
  grabArea: { flexShrink: 0, alignItems: 'center', justifyContent: 'center' },
  grabTarget: { width: 104, alignItems: 'center', justifyContent: 'center' },
  grab: { width: 36, height: 4, borderRadius: 2, backgroundColor: '#ffffff52' },
  controls: { position: 'absolute', right: MAP_FLOATING_EDGE_INSET },
  iconButton: { minWidth: 44, minHeight: 44, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  island: { position: 'absolute', left: MAP_FLOATING_EDGE_INSET, right: MAP_FLOATING_EDGE_INSET,
    borderRadius: MAP_ISLAND_CORNER_RADIUS },
  islandRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: MAP_ISLAND_ACTION_HEIGHT,
    marginTop: 'auto', marginBottom: MAP_ISLAND_BOTTOM_INSET },
  avatar: { height: MAP_ISLAND_ACTION_HEIGHT, width: MAP_ISLAND_ACTION_HEIGHT, borderRadius: MAP_ISLAND_ACTION_HEIGHT / 2,
    borderWidth: 2.5, padding: 2.5, backgroundColor: '#14191B', alignItems: 'center', justifyContent: 'center' },
  avatarDisc: { flex: 1, width: '100%', borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  avatarEmoji: { fontSize: 24, lineHeight: 30 },
  commands: { width: MAP_ISLAND_ACTION_HEIGHT, height: MAP_ISLAND_ACTION_HEIGHT, borderRadius: MAP_ISLAND_ACTION_HEIGHT / 2,
    backgroundColor: '#ffffff1f', alignItems: 'center', justifyContent: 'center' },
  commandBolt: { position: 'absolute', top: 6, left: 7 },
  cta: { flex: 1, minHeight: MAP_ISLAND_ACTION_HEIGHT, borderRadius: MAP_ISLAND_ACTION_HEIGHT / 2 },
  ctaGoingShadow: { borderRadius: MAP_ISLAND_ACTION_HEIGHT / 2, boxShadow: [{ offsetX: 0, offsetY: JOURNEY_BUTTON_DEPTH, blurRadius: 0, color: '#00000066' }] },
  ctaFace: { flex: 1, minHeight: MAP_ISLAND_ACTION_HEIGHT, borderRadius: MAP_ISLAND_ACTION_HEIGHT / 2, overflow: 'hidden',
    backgroundColor: '#ffffff1f',
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 8, paddingVertical: 8 },
  ctaRaisedFace: { minHeight: MAP_ISLAND_ACTION_HEIGHT, backgroundColor: HITHER_ACCENT },
  ctaSoftPressed: { opacity: 0.85 },
  ctaFaceLarge: { paddingVertical: 4 },
  ctaText: { color: '#fff', textAlign: 'center', fontSize: APP_TEXT_SIZE.body, fontWeight: '800' },
  ctaTextLarge: { fontSize: APP_TEXT_SIZE.heading },
  busy: { opacity: 0.6 },
  error: { color: '#ffb5b5', paddingHorizontal: 12, paddingBottom: 4 },
});
