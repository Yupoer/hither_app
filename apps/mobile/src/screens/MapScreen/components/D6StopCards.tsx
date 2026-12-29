import { APP_TEXT_LINE_HEIGHT, APP_TEXT_SIZE } from '../../../theme/typeScale';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import React, { useMemo, useRef, useState } from 'react';
import {
  Keyboard,
  Modal,
  Platform,
  Pressable as BackdropPressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { AppText as Text, AppTextInput as TextInput } from '../../../components/AppText';
import Pressable from '../../../components/MotionPressable';
import Slider from '@react-native-community/slider';
import { HitherText } from '../../../components/HitherText';
import { MotionView } from '../../../components/MotionView';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { maps, type MapRegion, type PlaceResult } from '../../../native';
import { useMountEffect } from '../../../hooks/useMountEffect';
import { useVisibleUi } from '../../../state/foregroundUi';
import { useTheme } from '../../../state/PreferencesContext';
import OverflowMarquee from '../../../components/OverflowMarquee';
import SystemToggle from '../../../components/SystemToggle';
import SwiftUIGlassSurface from '../../../components/SwiftUIGlassSurface';
import SheetHeaderAction from '../../../components/SheetHeaderAction';
import EditBadge from '../../../components/EditBadge';
import SheetPresentation, { PRESENTED_SHEET_CONTENT_TOP, type SheetDetent } from '../../../components/SheetPresentation';
import { EdgeFadeScrollView } from '../../../components/ScrollEdgeFade';
import type { VisibleBand } from '../../../components/mapCameraMath';
import {
  MAP_FLOATING_EDGE_INSET,
  MAP_ISLAND_BOTTOM_INSET,
  MAP_ISLAND_SIDE_INSET,
  MAP_SHEET_ACTION_HIT_SIZE,
  MAP_SHEET_CORNER_RADIUS,
  SHEET_CORNER_ACTION_INSET,
  sheetCornerHeaderInset,
} from '../../../components/mapSheetChrome';
import { useArrivalRadiusPreview, type ArrivalRadiusPreview } from '../../../components/arrivalRadiusPreview';
import { lightTap } from '../../../utils/haptics';
import { normalizePlaceSearchResults } from '../../../utils/normalizePlaceSearchResults';
import { dateForTripDay, localDayKey } from '../../../utils/tripDay';
import type { FavoritePlace } from '../../../api/client';
import type { TravelMode } from '../../../utils/geo';
import type { Destination } from '../../../types';
import { D6IconButton, D6Surface, d6ChromeStyles } from './D6HomeChrome';
import AddPlaceChoice, { AddPlaceChoiceMenu, type PlaceChoiceOption } from './D6AddPlaceChoice';
import { computeAdaptiveLayout, MODAL_SUPPORTED_ORIENTATIONS } from '../../../utils/adaptiveLayout';

const STOP_EXPANDED_FRACTION = 0.87;
const STOP_EXPANDED_DETENT: SheetDetent = { fraction: STOP_EXPANDED_FRACTION };
const STOP_MIN_SHEET_HEIGHT = 200;
const STOP_INITIAL_FRACTION = 0.36;
const ADD_COORDINATE_SHEET_HEIGHT = 140;
const ADD_COORDINATE_DETENTS = [{ height: ADD_COORDINATE_SHEET_HEIGHT }] satisfies readonly SheetDetent[];
const ADD_PLACE_BODY_TOP_PADDING = 18;
/** The confirm popup opens comfortably below half-screen and caps at 46% before scrolling. */
const ADD_CONFIRM_INITIAL_FRACTION = 0.42;
const ADD_CONFIRM_MAX_FRACTION = 0.46;
/** Layout reports arrive every frame while a sheet resizes; the fit waits for them to stop. */
const SHEET_FIT_SETTLE_MS = 120;
const SEARCH_BAR_MIN_HEIGHT = 68;
const RESULT_ROW_MIN_HEIGHT = 48;
const RESULTS_VERTICAL_PADDING = 4;
const MAX_VISIBLE_RESULT_ROWS = 4;

/** iOS 26 sheets draw their own material and tint behind the content. */
const SYSTEM_SHEET_SURFACE = Platform.OS === 'ios' && Number.parseInt(String(Platform.Version), 10) >= 26;

const STOP_SCROLL_END_GAP = 16;
const SHEET_BOTTOM_ACTION_GAP = 14;
const ADD_COMMIT_TOP_GAP = 9;
const STOP_ACTION_TOP_GAP = 2;
const MAX_NATIVE_BOTTOM_EXTRA = 56;

const DETAIL_TIMING = { duration: 280, easing: Easing.inOut(Easing.cubic) };
const STOP_COLLAPSE_SETTLE_MS = DETAIL_TIMING.duration + 180;

const PLACE_ICONS = [
  '🚩', '📍', '⭐', '🏠', '🏨',
  '🛏️', '🛍️', '🍽️', '🍜', '🍣',
  '☕', '🍰', '🍺', '🧋', '⛩️',
  '🗼', '🏯', '🏰', '🏛️', '🎡',
  '🎢', '🚉', '🚌', '✈️', '🚕',
  '⛴️', '🌳', '⛰️', '🏖️', '🌊',
  '🌸', '📷', '🎫', '🎵', '♨️',
] as const;
const ICON_MODAL_ORIENTATIONS = [...MODAL_SUPPORTED_ORIENTATIONS];
const TRAVEL_OPTIONS: readonly ('auto' | TravelMode)[] = ['auto', 'transit', 'walk', 'drive', 'bicycle'];
const MODES: Record<'auto' | TravelMode, readonly [string, string]> = {
  auto: ['自動', 'Automatic'], transit: ['大眾運輸', 'Transit'], walk: ['步行', 'Walking'],
  drive: ['開車', 'Driving'], bicycle: ['腳踏車', 'Cycling'],
};

/** The modal itself must not fade: iOS 26 glass presented from opacity 0 stays see-through, so only the scrim and content do. */
function PlaceIconDialog({ testID, selected, color, busy, zh, onPick, onClose }: {
  testID: string;
  selected?: string | null;
  color: string;
  busy: boolean;
  zh: boolean;
  onPick: (emoji: string) => void;
  onClose: () => void;
}) {
  const { width } = useWindowDimensions();
  return (
    <Modal visible transparent animationType="none" statusBarTranslucent supportedOrientations={ICON_MODAL_ORIENTATIONS} onRequestClose={onClose}>
      <View style={styles.iconModalOverlay}>
        <MotionView enter="fade" pointerEvents="none" style={styles.iconModalScrim} />
        <BackdropPressable accessibilityRole="button" accessibilityLabel={zh ? '關閉圖示選擇器' : 'Dismiss icon picker'}
          onPress={onClose} style={StyleSheet.absoluteFill} />
        <View testID={`${testID}-menu`} style={[styles.iconModalCard, { width: Math.min(340, width - 36) }]}>
          <D6Surface radius={24} thick />
          <MotionView enter="fade" style={styles.iconModalContent}>
            <View style={styles.iconModalHeader}>
              <HitherText style={styles.iconModalTitle}>{zh ? '選擇地點圖示' : 'Choose place icon'}</HitherText>
              <Pressable accessibilityRole="button" accessibilityLabel={zh ? '關閉圖示選擇器' : 'Close icon picker'}
                onPress={onClose} style={styles.iconModalClose}>
                <Ionicons name="close" size={18} color="#ffffffd8" />
              </Pressable>
            </View>
            <ScrollView showsVerticalScrollIndicator={false} style={styles.iconModalScroll} contentContainerStyle={styles.iconModalGrid}>
              {PLACE_ICONS.map(emoji => (
                <Pressable key={emoji} testID={`${testID}-${emoji}`} accessibilityRole="button" accessibilityLabel={emoji}
                  accessibilityState={{ selected: selected === emoji }} disabled={busy}
                  onPress={() => { lightTap(); onPick(emoji); }}
                  style={[styles.iconModalChoice, selected === emoji && { backgroundColor: color }]}>
                  <Text allowFontScaling={false} style={styles.emojiText}>{emoji}</Text>
                </Pressable>
              ))}
            </ScrollView>
          </MotionView>
        </View>
      </View>
    </Modal>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return <Text style={d6ChromeStyles.text} numberOfLines={2}>{children}</Text>;
}

function Action({ title, onPress, primary = false, destructive = false, disabled = false, testID, style }: {
  title: string; onPress: () => void; primary?: boolean; destructive?: boolean; disabled?: boolean; testID?: string; style?: StyleProp<ViewStyle>;
}) {
  const { colors: themeColors } = useTheme();
  return <Pressable testID={testID} motion={primary ? 'depth' : 'scale'} accessibilityRole="button" accessibilityLabel={title} disabled={disabled} onPress={onPress}
    style={[primary ? [d6ChromeStyles.primary, { backgroundColor: themeColors.accent }] : d6ChromeStyles.softButton, styles.action, disabled && styles.disabled, style]}>
    <HitherText style={[styles.actionText, primary && { color: themeColors.accentText }, destructive && styles.destructive]}>{title}</HitherText>
  </Pressable>;
}

function CardRow({ label, value, onPress, children }: {
  label: string; value?: string; onPress?: () => void; children?: React.ReactNode;
}) {
  const content = <>
    <HitherText style={[styles.rowLabel, styles.grow]}>{label}</HitherText>
    {value ? <HitherText style={styles.rowValue} numberOfLines={2}>{value}</HitherText> : null}
    {children ?? (onPress ? <Ionicons name="chevron-forward" size={19} color="#ffffff99" /> : null)}
  </>;
  return <View>{onPress
    ? <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={styles.row}>{content}</Pressable>
    : <View style={styles.row}>{content}</View>}</View>;
}

export type D6StopEditor = 'time' | 'icon' | 'transport' | 'radius' | null;

type StopCardProps = {
  visible: boolean;
  onDismiss: () => void;
  stop: Destination;
  departureDate?: string;
  color: string;
  zh: boolean;
  current: boolean;
  canEdit: boolean;
  canSetStay: boolean;
  stays: boolean;
  busy: boolean;
  displayFont?: string;
  edit: D6StopEditor;
  onEdit: (edit: D6StopEditor) => void;
  radius: number;
  radiusOverride?: number;
  radiusPreview: ArrivalRadiusPreview;
  onRadius: (meters?: number) => void;
  travelMode: TravelMode | 'auto';
  modeEtas: Readonly<Record<TravelMode, number | null>>;
  onMode: (mode: TravelMode | 'auto') => void;
  onTime: (value: Date | null, reminder: number) => Promise<boolean>;
  onIcon: (emoji: string) => Promise<boolean>;
  onStay: (next: boolean) => Promise<boolean>;
  onClose: () => void;
  onMaps: () => void;
  onDelete: () => void;
  onHistory?: () => void;
  error?: string | null;
};

function formatClock(time: Date, zh: boolean) {
  return time.toLocaleTimeString(zh ? 'zh-TW' : 'en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
}

function TimeEditor({ stop, departureDate, displayFont, zh, busy, onTime }: Pick<StopCardProps, 'stop' | 'departureDate' | 'displayFont' | 'zh' | 'busy' | 'onTime'>) {
  const [time, setTime] = useState(() => {
    if (stop.meetAt) {
      const stored = new Date(stop.meetAt);
      if (Number.isFinite(stored.getTime())) return stored;
    }
    const day = dateForTripDay(departureDate, stop.day ?? 1) ?? new Date();
    const now = new Date();
    day.setHours(now.getHours(), Math.ceil(now.getMinutes() / 15) * 15, 0, 0);
    return day;
  });
  const [reminder, setReminder] = useState(stop.meetRedMinutes ?? 10);
  const step = (minutes: number) => setTime(current => {
    const next = new Date(current);
    const total = (current.getHours() * 60 + current.getMinutes() + minutes + 1440) % 1440;
    next.setHours(Math.floor(total / 60), total % 60, 0, 0);
    return next;
  });
  return <View style={styles.editor}>
    <View style={styles.timeControls}>
      <D6IconButton name="remove" label={zh ? '減 15 分鐘' : 'Subtract 15 minutes'} onPress={() => step(-15)} style={styles.softIcon} />
      <Text style={[styles.bigTime, displayFont && { fontFamily: displayFont, fontStyle: 'normal', fontWeight: 'normal' }]}>{formatClock(time, zh)}</Text>
      <D6IconButton name="add" label={zh ? '加 15 分鐘' : 'Add 15 minutes'} onPress={() => step(15)} style={styles.softIcon} />
    </View>
    <HitherText typeRole="caption" style={styles.timeHint}>
      {zh ? `時間到自動開始前往「${stop.title}」，隊長可延後` : `Navigation to "${stop.title}" starts automatically at this time. The leader can postpone.`}
    </HitherText>
    <CardRow label={zh ? '提醒' : 'Reminder'} value={zh ? `剩 ${reminder} 分` : `${reminder} min before`} onPress={() => setReminder(reminder === 5 ? 10 : reminder === 10 ? 15 : 5)} />
    <View style={styles.actionRow}>
      <Action title={zh ? '清除' : 'Clear'} disabled={busy} onPress={() => void onTime(null, reminder)} />
      <Action title={zh ? '完成' : 'Done'} testID="d6-stop-time-save" primary disabled={busy} onPress={() => void onTime(time, reminder)} />
    </View>
  </View>;
}

function OnMountTrigger({ onMount }: { onMount: () => void }) {
  useMountEffect(onMount);
  return null;
}

export function D6StopCard(props: StopCardProps) {
  const { height: windowHeight } = useWindowDimensions();
  const maxStopHeight = Math.max(STOP_MIN_SHEET_HEIGHT, Math.round(windowHeight * STOP_EXPANDED_FRACTION));
  const [fittedHeight, setFittedHeight] = useState(() =>
    Math.min(maxStopHeight, Math.max(STOP_MIN_SHEET_HEIGHT, Math.round(windowHeight * STOP_INITIAL_FRACTION))),
  );
  const fittedHeightRef = useRef(fittedHeight);
  const [expanded, setExpanded] = useState(false);
  const stopKey = `${props.stop.id}:${props.visible}`;
  const [prevStopKey, setPrevStopKey] = useState(stopKey);
  if (prevStopKey !== stopKey) {
    setPrevStopKey(stopKey);
    if (expanded) setExpanded(false);
  }
  const inlineEditOpen = props.edit != null && props.edit !== 'icon';
  const [wasInlineEditOpen, setWasInlineEditOpen] = useState(inlineEditOpen);
  const [collapseGen, setCollapseGen] = useState(0);
  const collapsingInlineRef = useRef(false);
  const collapseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  if (wasInlineEditOpen !== inlineEditOpen) {
    setWasInlineEditOpen(inlineEditOpen);
    if (!inlineEditOpen) {
      if (expanded) setExpanded(false);
      setCollapseGen(value => value + 1);
    }
  }
  const stopParts = useRef({ header: 0, scroll: 0, card: 0 });
  const nativeBottomExtraRef = useRef(0);
  const fitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clampedFittedHeight = Math.min(maxStopHeight, Math.max(STOP_MIN_SHEET_HEIGHT, fittedHeight));
  const compactDetent = useMemo<SheetDetent>(() => ({ height: clampedFittedHeight }), [clampedFittedHeight]);
  const detents = useMemo<readonly SheetDetent[]>(() => [compactDetent, STOP_EXPANDED_DETENT], [compactDetent]);
  const selection = expanded || inlineEditOpen ? STOP_EXPANDED_DETENT : compactDetent;
  const fitStopSheet = () => {
    if (inlineEditOpen || expanded || collapsingInlineRef.current) return;
    const { header: headerH, scroll: scrollH, card: cardH } = stopParts.current;
    if (headerH <= 0 || scrollH <= 0) return;
    if (SYSTEM_SHEET_SURFACE && cardH > 0) {
      const extra = cardH + PRESENTED_SHEET_CONTENT_TOP - fittedHeightRef.current;
      if (extra >= 0 && extra <= MAX_NATIVE_BOTTOM_EXTRA) nativeBottomExtraRef.current = extra;
    }
    const needed = Math.ceil(PRESENTED_SHEET_CONTENT_TOP + SHEET_CORNER_ACTION_INSET + headerH + scrollH - nativeBottomExtraRef.current);
    const clamped = Math.min(maxStopHeight, Math.max(STOP_MIN_SHEET_HEIGHT, needed));
    if (clamped === fittedHeightRef.current) return;
    fittedHeightRef.current = clamped;
    setFittedHeight(clamped);
  };
  const fitStopSheetWhenSettled = (delayMs = SHEET_FIT_SETTLE_MS) => {
    if (fitTimer.current) clearTimeout(fitTimer.current);
    fitTimer.current = setTimeout(fitStopSheet, delayMs);
  };
  const beginInlineCollapseWindow = () => {
    collapsingInlineRef.current = true;
    if (collapseTimerRef.current) clearTimeout(collapseTimerRef.current);
    collapseTimerRef.current = setTimeout(() => {
      collapsingInlineRef.current = false;
      fitStopSheetWhenSettled();
    }, STOP_COLLAPSE_SETTLE_MS);
  };
  useMountEffect(() => () => {
    if (fitTimer.current) clearTimeout(fitTimer.current);
    if (collapseTimerRef.current) clearTimeout(collapseTimerRef.current);
  });
  const { onEdit } = props;
  const handleEdit = (editor: D6StopEditor) => {
    if (editor == null || editor === 'icon') {
      setExpanded(false);
      beginInlineCollapseWindow();
    }
    onEdit(editor);
  };
  const handleSelectionChange = (detent: SheetDetent) => {
    if (inlineEditOpen) return;
    const wantsExpanded = typeof detent === 'object' && 'fraction' in detent;
    if (wantsExpanded && collapsingInlineRef.current) return;
    setExpanded(wantsExpanded);
  };
  return (
    <SheetPresentation testID="d6-stop-sheet" visible={props.visible} detents={detents} selection={selection} onSelectionChange={handleSelectionChange}
      onClose={props.onClose} onDismiss={props.onDismiss} backgroundColor="transparent" useSystemBackground
      allowBackgroundInteraction contentToBottomEdge>
      {SYSTEM_SHEET_SURFACE ? null : <D6Surface radius={MAP_SHEET_CORNER_RADIUS} />}
      <OnMountTrigger key={`reset:${props.stop.id}`} onMount={() => {
        stopParts.current = { header: 0, scroll: 0, card: 0 };
        nativeBottomExtraRef.current = 0;
        collapsingInlineRef.current = false;
        if (fitTimer.current) clearTimeout(fitTimer.current);
        if (collapseTimerRef.current) clearTimeout(collapseTimerRef.current);
      }} />
      {collapseGen > 0 ? (
        <OnMountTrigger key={`collapse:${props.stop.id}:${collapseGen}`} onMount={beginInlineCollapseWindow} />
      ) : null}
      <StopCardContent
        key={props.stop.id}
        {...props}
        onEdit={handleEdit}
        onCardHeight={cardH => {
          if (inlineEditOpen || expanded || collapsingInlineRef.current) return;
          stopParts.current.card = cardH;
          fitStopSheetWhenSettled();
        }}
        onHeaderHeight={headerH => {
          stopParts.current.header = headerH;
          fitStopSheetWhenSettled();
        }}
        onScrollContentHeight={scrollH => {
          if (inlineEditOpen || expanded || collapsingInlineRef.current) return;
          stopParts.current.scroll = scrollH;
          fitStopSheetWhenSettled();
        }}
      />
    </SheetPresentation>
  );
}

function RadiusRow({ zh, radius, radiusOverride, radiusPreview, onPress }:
  Pick<StopCardProps, 'zh' | 'radius' | 'radiusOverride' | 'radiusPreview'> & { onPress?: () => void }) {
  const previewRadius = useArrivalRadiusPreview(radiusPreview);
  return <CardRow label={zh ? '抵達範圍' : 'Arrival radius'}
    value={radiusOverride != null ? `${previewRadius ?? radius} m` : zh ? '自動' : 'Automatic'} onPress={onPress} />;
}

function StopCardContent(props: StopCardProps & {
  onCardHeight: (height: number) => void;
  onHeaderHeight: (height: number) => void;
  onScrollContentHeight: (height: number) => void;
}) {
  const { stop, departureDate, color, zh, current, canEdit, canSetStay, stays, busy, edit, onEdit, radius, radiusOverride,
    radiusPreview, onRadius, travelMode, modeEtas, onMode, onIcon, onStay, onClose, onMaps, onDelete, onHistory, error,
    onCardHeight, onHeaderHeight, onScrollContentHeight } = props;
  const [timeDraftKey, setTimeDraftKey] = useState(0);
  const [stayKey, setStayKey] = useState(0);
  const { bottom: insetBottom } = useSafeAreaInsets();
  const date = stop.day == null ? null : dateForTripDay(departureDate, stop.day);
  const dateLabel = date && formatD6TripDate(date, zh);
  const time = stop.meetAt ? new Date(stop.meetAt) : null;
  const showReservedTime = time && Number.isFinite(time.getTime());
  const switchEdit = (editor: D6StopEditor) => {
    if (editor === 'time' && edit !== 'time') setTimeDraftKey(value => value + 1);
    onEdit(edit === editor ? null : editor);
  };
  const tile = [styles.tile, { backgroundColor: color }];
  const tileEmoji = <Text allowFontScaling={false} style={styles.tileEmoji}>{stop.emoji ?? '📍'}</Text>;
  const changeStay = (next: boolean) => {
    void onStay(next).then(applied => { if (!applied) setStayKey(value => value + 1); });
  };
  return (
    <View testID="d6-stop-card" style={styles.sheetBody} onLayout={event => onCardHeight(event.nativeEvent.layout.height)}>
      <View testID="d6-stop-header" style={styles.stopHeader} onLayout={event => onHeaderHeight(event.nativeEvent.layout.height)}>
        <View style={styles.stopHeaderActions}>
          <SheetHeaderAction action="maps" accessibilityLabel={zh ? '地圖' : 'Maps'} onPress={onMaps} testID="d6-stop-maps" />
          <SheetHeaderAction action="close" accessibilityLabel={zh ? '關閉集合點詳情' : 'Close stop details'} onPress={onClose} testID="d6-stop-close" />
        </View>
        <View style={[styles.identityRow, styles.stopIdentityRow]}>
          <View style={styles.cardIdentity}>
            {stays ? <View style={tile}><Ionicons name="bed-outline" size={24} color="#fff" /></View>
              : canEdit ? <Pressable testID="d6-stop-icon" accessibilityRole="button" accessibilityLabel={zh ? '更改集合點圖示' : 'Change stop icon'}
                disabled={busy} onPress={() => onEdit('icon')} style={tile}>{tileEmoji}<EditBadge /></Pressable>
                : <View style={tile}>{tileEmoji}</View>}
            <View style={styles.grow}>
              <HitherText typeRole="title" style={styles.name} numberOfLines={2}>{stop.title}</HitherText>
              <HitherText style={styles.rowValue}>
                {dateLabel ?? (stop.day == null ? (zh ? '待排' : 'Unscheduled') : (zh ? `第 ${stop.day} 天` : `Day ${stop.day}`))}
              </HitherText>
            </View>
          </View>
        </View>
      </View>
      <ScrollView testID="d6-stop-scroll" style={styles.scrollBody} contentContainerStyle={{ paddingBottom: SYSTEM_SHEET_SURFACE ? STOP_SCROLL_END_GAP : insetBottom + STOP_SCROLL_END_GAP }} onContentSizeChange={(_width, contentHeight) => onScrollContentHeight(contentHeight)} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <CardRow label={zh ? '集合出發時間' : 'Departure time'} value={showReservedTime ? formatClock(time, zh) : '—'}
          onPress={canEdit && !stays ? () => switchEdit('time') : undefined} />
        {canEdit ? <DetailEditor open={edit === 'time'}><TimeEditor key={`${stop.id}:${timeDraftKey}`} {...props} /></DetailEditor> : null}
        {current && canEdit ? <CardRow label={zh ? '前往方式' : 'Travel mode'} value={MODES[travelMode][zh ? 0 : 1]} onPress={() => switchEdit('transport')} /> : null}
        {current && canEdit ? <DetailEditor open={edit === 'transport'}><View style={styles.editor}>
          {TRAVEL_OPTIONS.map(mode => <CardRow key={mode} label={MODES[mode][zh ? 0 : 1]}
            value={mode === 'auto' || modeEtas[mode] == null ? undefined : `${Math.ceil(modeEtas[mode] / 60)} ${zh ? '分' : 'min'}`}
            onPress={() => onMode(mode)}>{mode === travelMode ? <Ionicons name="checkmark" size={19} color="#fff" /> : <View />}</CardRow>)}
        </View></DetailEditor> : null}
        <RadiusRow zh={zh} radius={radius} radiusOverride={radiusOverride} radiusPreview={radiusPreview}
          onPress={canEdit ? () => switchEdit('radius') : undefined} />
        {canEdit ? <DetailEditor open={edit === 'radius'} style={styles.radiusEditor}>
          <Slider accessibilityLabel={zh ? '抵達範圍（公尺）' : 'Arrival radius in metres'} minimumValue={20} maximumValue={200} step={10}
            value={radius} onValueChange={radiusPreview.set} onSlidingComplete={onRadius}
            minimumTrackTintColor="#ffffffcf" maximumTrackTintColor="#ffffff35" />
          <Action title={zh ? '自動' : 'Automatic'} primary style={styles.automatic} onPress={() => onRadius(undefined)} />
        </DetailEditor> : null}
        {canSetStay ? <CardRow label={zh ? '住宿' : 'Accommodation'}>
          <SystemToggle key={stayKey} accessibilityLabel={zh ? '住宿' : 'Accommodation'} testID="d6-stop-stay" value={stays} disabled={busy} onValueChange={changeStay} />
        </CardRow> : null}
        {error ? <MotionView enter="rise"><Text accessibilityRole="alert" style={styles.destructive}>{error}</Text></MotionView> : null}
        {onHistory || canEdit ? (
          <View testID="d6-stop-actions" style={[styles.actionRow, styles.detailActions]}>
            {onHistory ? <Action title={zh ? '抵達紀錄' : 'Arrivals'} onPress={onHistory} /> : null}
            {canEdit ? <Action title={zh ? '刪除' : 'Delete'} disabled={busy} destructive onPress={onDelete} /> : null}
          </View>
        ) : null}
      </ScrollView>
      {canEdit && !stays && edit === 'icon' ? (
        <PlaceIconDialog testID="d6-stop-icon" selected={stop.emoji} color={color} busy={busy} zh={zh}
          onPick={emoji => { onEdit(null); void onIcon(emoji); }} onClose={() => onEdit(null)} />
      ) : null}
    </View>
  );
}

function DetailEditor({ open, children, style }: { open: boolean; children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const contentHeight = useSharedValue(0);
  const motion = useAnimatedStyle(() => ({
    height: withTiming(open ? contentHeight.get() : 0, DETAIL_TIMING),
    opacity: withTiming(open ? 1 : 0, { duration: 180 }),
  }), [open]);
  return <Animated.View pointerEvents={open ? 'auto' : 'none'} accessibilityElementsHidden={!open}
    importantForAccessibility={open ? 'auto' : 'no-hide-descendants'} style={[styles.editorClip, motion]}>
    <View onLayout={event => contentHeight.set(event.nativeEvent.layout.height)} style={[styles.editorMeasure, style]}>{children}</View>
  </Animated.View>;
}

export type StopPlacement = { kind: 'first' } | { kind: 'after'; stopId: string } | { kind: 'last' };

type AddCardProps = {
  session: { day: number; stay: boolean; placement: StopPlacement; emoji?: string };
  place: PlaceResult | null;
  title: string;
  favoritePlaces: readonly FavoritePlace[];
  biasRegion?: MapRegion;
  tripDays: number;
  departureDate?: string;
  stops: readonly Destination[];
  color: string;
  canEdit: boolean;
  canSetStay: boolean;
  quota: boolean;
  favorite: boolean;
  favoriteBusy: boolean;
  busy: boolean;
  sheetVisible: boolean;
  onSheetDismiss: () => void;
  nestedSheets?: React.ReactNode;
  zh: boolean;
  error?: string | null;
  onClose: () => void;
  onCenter: () => void;
  onPick: (place: PlaceResult) => void;
  onClearPlace: () => void;
  /** The map rows left uncovered by the search bar and the confirm sheet, or null once the flow ends. */
  onVisibleBand: (band: VisibleBand | null) => void;
  onTitle: (title: string) => void;
  onDay: (day: number) => void;
  onPlacement: (placement: StopPlacement) => void;
  onStay: (stay: boolean) => void;
  onEmoji?: (emoji: string) => void;
  onFavorite: () => void;
  onImport: () => void;
  onCommit: () => void;
};

function SearchPlaces({ query, region, onResult }: {
  query: string;
  region?: MapRegion;
  onResult: (results: PlaceResult[] | null) => void;
}) {
  useMountEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      void maps.searchPlaces(query, region, { throwOnError: true })
        .then(items => { if (active) onResult(normalizePlaceSearchResults(items)); })
        .catch(() => { if (active) onResult(null); });
    }, 380);
    return () => { active = false; clearTimeout(timer); };
  });
  return null;
}

function AddPlaceHeader({
  place,
  title,
  emoji,
  stay,
  color,
  busy,
  iconPickerOpen,
  zh,
  onTitle,
  onToggleIconPicker,
  onStartEditing,
}: {
  place: PlaceResult;
  title: string;
  emoji?: string;
  stay: boolean;
  color: string;
  busy: boolean;
  iconPickerOpen: boolean;
  zh: boolean;
  onTitle: (title: string) => void;
  onToggleIconPicker: () => void;
  onStartEditing: () => void;
}) {
  const { colors: themeColors } = useTheme();
  const [editing, setEditing] = useState(false);
  const beginEdit = () => {
    onStartEditing();
    setEditing(true);
  };
  const finishEdit = (nextText?: string) => {
    const resolved = (nextText ?? title).trim() || place.name;
    onTitle(resolved);
    setEditing(false);
  };
  return (
    <View style={[styles.cardHead, styles.addHead]}>
      <View style={styles.addIdentity}>
        <Pressable
          testID="d6-add-icon"
          accessibilityRole="button"
          accessibilityLabel={zh ? '更改地點圖示' : 'Change place icon'}
          accessibilityState={{ expanded: iconPickerOpen }}
          disabled={busy || stay}
          onPress={onToggleIconPicker}
          style={[styles.placeIcon, { backgroundColor: color }]}
        >
          {emoji ? (
            <Text allowFontScaling={false} style={styles.tileEmoji}>{emoji}</Text>
          ) : (
            <Ionicons name={stay ? 'bed-outline' : 'location-outline'} size={24} color="#fff" />
          )}
        </Pressable>
        <View style={styles.addHeaderText}>
          {editing ? (
            <TextInput
              testID="confirm-place-name"
              accessibilityLabel={zh ? '集合點名稱' : 'Place name'}
              autoFocus
              selectTextOnFocus
              value={title}
              onChangeText={onTitle}
              placeholder={place.name}
              placeholderTextColor="#ffffff80"
              returnKeyType="done"
              onEndEditing={({ nativeEvent }) => finishEdit(nativeEvent.text)}
              style={[styles.editName, { borderBottomColor: themeColors.accent }]}
            />
          ) : (
            <Pressable
              testID="d6-place-rename"
              accessibilityRole="button"
              accessibilityLabel={zh ? '修改集合點名稱' : 'Edit place name'}
              onPress={beginEdit}
              style={styles.titleField}
            >
              <OverflowMarquee
                text={title}
                enabled
                style={styles.name}
                containerStyle={styles.placeTitleMarquee}
              />
            </Pressable>
          )}
          {place.address ? (
            <OverflowMarquee
              text={place.address.replace(/\s*\n+\s*/g, ' · ').trim()}
              enabled
              style={styles.placeAddress}
              containerStyle={styles.placeAddressMarquee}
            />
          ) : null}
        </View>
        <Pressable
          testID="d6-place-edit-button"
          accessibilityRole="button"
          accessibilityLabel={editing ? (zh ? '完成修改名稱' : 'Done editing name') : (zh ? '修改集合點名稱' : 'Edit place name')}
          onPress={() => {
            if (editing) {
              Keyboard.dismiss();
              finishEdit();
            } else {
              beginEdit();
            }
          }}
          style={[styles.editBadge, editing && { backgroundColor: themeColors.accent }]}
        >
          <Ionicons
            name={editing ? 'checkmark' : 'create-outline'}
            size={24}
            color={editing ? themeColors.accentText : '#ffffffeb'}
            style={!editing ? styles.editIconOptical : undefined}
          />
        </Pressable>
      </View>
    </View>
  );
}


function FadedFields({ onFrame, onContent, children }: {
  onFrame: (frame: { y: number; height: number }) => void;
  onContent: (height: number) => void;
  children: React.ReactNode;
}) {
  return <View testID="d6-add-fields" style={styles.addFieldsScroll} onLayout={event => onFrame(event.nativeEvent.layout)}>
    <EdgeFadeScrollView testID="d6-add-fields-scroll" keyboardShouldPersistTaps="handled" nestedScrollEnabled contentContainerStyle={styles.addFields}
      onContentSizeChange={(_width, height) => onContent(height)}>
      {children}
    </EdgeFadeScrollView>
  </View>;
}

/** Without a presented sheet there is no native onDismiss, so a hidden add flow finishes its dismissal on mount. */
function FinishWithoutSheet({ onFinish }: { onFinish: () => void }) {
  useMountEffect(onFinish);
  return null;
}

export function D6AddPlace(props: AddCardProps) {
  const { session, place, title, favoritePlaces, biasRegion, departureDate, stops, canEdit, canSetStay, quota,
    favorite, favoriteBusy, busy, sheetVisible, onSheetDismiss, nestedSheets, zh, color, onClose, onCenter, onPick, onClearPlace, onVisibleBand,
    onTitle, onDay, onPlacement, onStay, onEmoji, onFavorite, onImport, onCommit, error } = props;
  const [query, setQuery] = useState('');
  const [response, setResponse] = useState<{ key: string; results: PlaceResult[] | null } | null>(null);
  const [pinCoordinates, setPinCoordinates] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [selector, setSelector] = useState<'day' | 'placement' | 'icon' | null>(null);
  const [fieldsTop, setFieldsTop] = useState(112);
  const [searchBarHeight, setSearchBarHeight] = useState(SEARCH_BAR_MIN_HEIGHT);
  const visible = useVisibleUi();
  const { colors: themeColors } = useTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const { top: insetTop, right: insetRight, bottom: insetBottom, left: insetLeft } = insets;
  const layout = useMemo(
    () => computeAdaptiveLayout({
      width,
      height,
      insets: { top: insetTop, right: insetRight, bottom: insetBottom, left: insetLeft },
    }),
    [width, height, insetTop, insetRight, insetBottom, insetLeft],
  );
  const searchBottom = (layout.wide ? layout.topEdge : Math.max(56, insets.top)) + searchBarHeight;
  const maxSheetHeight = Math.min(
    Math.max(ADD_COORDINATE_SHEET_HEIGHT, Math.round(height - searchBottom - MAP_FLOATING_EDGE_INSET)),
    Math.round(height * ADD_CONFIRM_MAX_FRACTION),
  );
  const [sheetHeight, setSheetHeight] = useState(() => Math.round(height * ADD_CONFIRM_INITIAL_FRACTION));
  const sheetHeightRef = useRef(sheetHeight);
  const fieldsSize = useRef({ viewport: 0, content: 0 });
  const addParts = useRef({ header: 0, error: 0, footer: 0, card: 0 });
  const addNativeBottomExtraRef = useRef(0);
  const keyboardUp = useRef(false);
  const fitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reportBand = (nextSheetHeight: number) => onVisibleBand(layout.wide ? null : { top: searchBottom, bottom: height - nextSheetHeight });
  const fitSheet = () => {
    const { viewport, content } = fieldsSize.current;
    const { header: headerH, error: measuredErrorH, footer: footerH, card: cardH } = addParts.current;
    if (keyboardUp.current || content <= 0) return;
    const errorH = error ? measuredErrorH : 0;
    let rawHeight: number;
    if (headerH > 0 && footerH > 0) {
      if (SYSTEM_SHEET_SURFACE && cardH > 0) {
        const extra = cardH - sheetHeightRef.current;
        if (extra >= 0 && extra <= MAX_NATIVE_BOTTOM_EXTRA) addNativeBottomExtraRef.current = extra;
      }
      rawHeight = Math.ceil(ADD_PLACE_BODY_TOP_PADDING + headerH + content + errorH + footerH - addNativeBottomExtraRef.current);
    } else {
      if (viewport <= 0) return;
      rawHeight = Math.ceil(sheetHeightRef.current + content - viewport);
    }
    const fitted = Math.min(maxSheetHeight, Math.max(ADD_COORDINATE_SHEET_HEIGHT, rawHeight));
    if (fitted === sheetHeightRef.current) return;
    sheetHeightRef.current = fitted;
    setSheetHeight(fitted);
    reportBand(fitted);
  };
  const fitSheetWhenSettled = () => {
    if (fitTimer.current) clearTimeout(fitTimer.current);
    fitTimer.current = setTimeout(fitSheet, SHEET_FIT_SETTLE_MS);
  };
  useMountEffect(() => {
    const ios = Platform.OS === 'ios';
    const show = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', () => { keyboardUp.current = true; });
    const hide = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => { keyboardUp.current = false; });
    reportBand(sheetHeightRef.current);
    return () => {
      show.remove();
      hide.remove();
      if (fitTimer.current) clearTimeout(fitTimer.current);
      onVisibleBand(null);
    };
  });
  const search = query.trim();
  const localized = session.stay ? `${search} ${zh ? '飯店' : 'hotel'}` : search;
  const searchKey = JSON.stringify([localized, biasRegion]);
  const currentResponse = response?.key === searchKey ? response.results : undefined;
  const pick = (item: PlaceResult) => {
    Keyboard.dismiss();
    setShowSuggestions(false);
    setPinCoordinates(false);
    setSelector(null);
    onPick(item);
  };
  const dayName = (day: number) => zh ? `第 ${day} 天` : `Day ${day}`;
  const dayDate = (day: number) => {
    const date = dateForTripDay(departureDate, day);
    return date ? formatD6TripDate(date, zh) : undefined;
  };
  const first = zh ? '第一站' : 'First stop';
  const last = zh ? '最後一站' : 'Last stop';
  const placement = session.placement;
  const afterStop = placement.kind === 'after' ? stops.find(stop => stop.id === placement.stopId) : null;
  const afterLabel = (stopTitle: string) => zh ? `${stopTitle} 之後` : `After ${stopTitle}`;
  const placementLabel = placement.kind === 'first' || !stops.length ? first : afterStop ? afterLabel(afterStop.title) : last;
  const choosePlacement = (value: StopPlacement) => { onPlacement(value); setSelector(null); };
  const dates: PlaceChoiceOption[] = place && props.tripDays > 1
    ? Array.from({ length: props.tripDays }, (_, index) => {
      const day = index + 1;
      const date = dayDate(day);
      return {
        testID: `d6-place-day-${day}`,
        label: date ?? dayName(day),
        description: date ? dayName(day) : undefined,
        selected: session.day === day,
        onPress: () => { onDay(day); setSelector(null); },
      };
    })
    : [];
  const positions: PlaceChoiceOption[] = place && canEdit && !session.stay && stops.length > 0
    ? [
      { testID: 'd6-place-first', label: first, selected: placement.kind === 'first', onPress: () => choosePlacement({ kind: 'first' }) },
      ...stops.slice(0, -1).map(stop => ({
        testID: `d6-place-after-${stop.id}`,
        label: afterLabel(stop.title),
        selected: placement.kind === 'after' && placement.stopId === stop.id,
        onPress: () => choosePlacement({ kind: 'after', stopId: stop.id }),
      })),
      { testID: 'd6-place-last', label: last, selected: placement.kind === 'last' || (placement.kind === 'after' && !afterStop),
        onPress: () => choosePlacement({ kind: 'last' }) },
    ]
    : [];
  const toggleSelector = (value: 'day' | 'placement' | 'icon') => {
    Keyboard.dismiss();
    setSelector(current => current === value ? null : value);
  };
  const needsSheet = place != null || pinCoordinates;
  const sheetPresented = sheetVisible && needsSheet;
  // A swipe can report the finished dismissal before the close request; the close then has no sheet left to wait for.
  const [sheetGone, setSheetGone] = useState(false);
  const [wasPresented, setWasPresented] = useState(sheetPresented);
  if (wasPresented !== sheetPresented) {
    setWasPresented(sheetPresented);
    if (sheetPresented) setSheetGone(false);
  }
  const confirmDetents = useMemo(() => [{ height: sheetHeight }] satisfies readonly SheetDetent[], [sheetHeight]);
  const detents = place ? confirmDetents : ADD_COORDINATE_DETENTS;
  const dismissSearch = () => { Keyboard.dismiss(); setShowSuggestions(false); };
  return (
    <View pointerEvents="box-none" style={styles.addLayer}>
      {sheetVisible && showSuggestions ? <BackdropPressable testID="d6-add-search-backdrop" accessible={false} style={StyleSheet.absoluteFill}
        onPress={dismissSearch} /> : null}
      {!sheetVisible && (!needsSheet || sheetGone) ? <FinishWithoutSheet onFinish={onSheetDismiss} /> : null}
      <View collapsable={false} pointerEvents="box-none" style={StyleSheet.absoluteFill}>
        {sheetVisible && !needsSheet ? <MotionView enter="fade" exit="fade"
          style={[
            styles.centerAction,
            layout.wide
              ? {
                left: Math.max(layout.leftEdge, Math.round((width - layout.dockWidth) / 2)),
                right: undefined,
                width: layout.dockWidth,
                maxWidth: layout.dockWidth,
                bottom: layout.bottomEdge,
              }
              : { bottom: Math.max(24, insets.bottom - 8) + MAP_ISLAND_BOTTOM_INSET },
          ]}>
          <Action testID="d6-add-map-center" title={zh ? '設定集合點' : 'Add a stop at map center'} primary
            onPress={() => { Keyboard.dismiss(); setShowSuggestions(false); onCenter(); }} />
        </MotionView> : null}
      </View>
      {needsSheet ? null : nestedSheets}
      {sheetVisible && <>
        {visible && showSuggestions && !place && search ? <SearchPlaces
          key={searchKey} query={localized} region={biasRegion}
          onResult={results => setResponse({ key: searchKey, results })}
        /> : null}
        <View collapsable={false} pointerEvents="none" style={StyleSheet.absoluteFill}>
          {!place && !pinCoordinates ? <MotionView enter="fade" exit="fade" style={styles.crosshair}>
            <Ionicons name="location" size={30} color={themeColors.accent} />
          </MotionView> : null}
        </View>
        <View style={[
          styles.search,
          layout.wide
            ? { top: layout.topEdge, left: layout.leftEdge, right: undefined, width: layout.panelWidth }
            : { top: Math.max(56, insets.top) },
        ]}>
          <View style={styles.searchBar} onLayout={event => setSearchBarHeight(event.nativeEvent.layout.height)}>
            <SwiftUIGlassSurface shape="capsule" fallbackTintColor="#26302E99" style={StyleSheet.absoluteFill} />
            <View style={styles.searchIcon}><Ionicons name="search" size={20} color="#ffffffb0" /></View>
            <TextInput testID="map-search-input" accessibilityLabel={zh ? '搜尋地點' : 'Search places'}
              placeholder={session.stay ? (zh ? '搜尋住宿' : 'Search accommodation') : (zh ? '搜尋地點' : 'Search places')}
              placeholderTextColor="#ffffff80" value={query} onFocus={() => { setPinCoordinates(false); setShowSuggestions(true); if (place) onClearPlace(); }}
              onChangeText={value => { setQuery(value); setResponse(null); }} style={styles.searchInput} returnKeyType="search" />
            <SheetHeaderAction action="close" accessibilityLabel={zh ? '關閉搜尋' : 'Close search'} onPress={onClose} testID="d6-add-close" />
          </View>
          {showSuggestions && !place ? (
            <MotionView exit="fade" style={styles.results}>
              <SwiftUIGlassSurface shape="roundedRectangle" cornerRadius={24} fallbackTintColor="#26302E99" style={StyleSheet.absoluteFill} />
              {/* Only the rows rise in: native glass under an ancestor fading up from 0 stays see-through. */}
              <MotionView enter="rise" style={styles.resultsContent}>
              <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
                {currentResponse === null ? <Text accessibilityRole="alert" style={styles.destructive}>{zh ? '搜尋暫時無法使用' : 'Search is temporarily unavailable'}</Text> : null}
                {currentResponse?.map(item => <Pressable key={item.id} accessibilityRole="button" style={styles.result}
                  onPress={() => pick(item)}><Ionicons name={session.stay ? 'bed-outline' : 'location-outline'} size={20} color="#fff" /><Label>{item.name}</Label></Pressable>)}
                {!session.stay && !query.trim() ? favoritePlaces.map(item => <Pressable key={item.id} accessibilityRole="button" style={styles.result}
                  onPress={() => pick({ id: item.id, name: item.title, address: item.address, coordinates: item.coordinates })}>
                  <Ionicons name="heart-outline" size={19} color="#FFB5C7" /><Label>{item.title}</Label></Pressable>) : null}
                <Pressable testID="d6-add-coordinates" accessibilityRole="button" accessibilityLabel={zh ? '座標' : 'Coordinates'}
                  style={styles.result} onPress={() => {
                    Keyboard.dismiss();
                    setShowSuggestions(false);
                    setPinCoordinates(true);
                  }}><Ionicons name="grid-outline" size={20} color="#fff" /><Label>{zh ? '座標' : 'Coordinates'}</Label></Pressable>
                <Pressable accessibilityRole="button" style={[styles.result, styles.lastResult]} onPress={onImport}><Ionicons name="cloud-upload-outline" size={20} color="#fff" /><Label>{zh ? '匯入 KML' : 'Import KML'}</Label></Pressable>
              </ScrollView>
              </MotionView>
            </MotionView>
          ) : null}
        </View>
      </>}
      <SheetPresentation testID="d6-add-sheet" visible={sheetPresented} detents={detents} selection={detents[0]} onClose={onClose}
        onDismiss={() => { setSheetGone(true); onSheetDismiss(); }}
        dragIndicator="hidden" backgroundColor="transparent" useSystemBackground allowBackgroundInteraction>
        {SYSTEM_SHEET_SURFACE ? null : <D6Surface radius={MAP_SHEET_CORNER_RADIUS} />}
        <OnMountTrigger key={`reset:${place?.id ?? 'none'}`} onMount={() => {
          fieldsSize.current = { viewport: 0, content: 0 };
          addParts.current = { header: 0, error: 0, footer: 0, card: 0 };
          addNativeBottomExtraRef.current = 0;
          if (fitTimer.current) clearTimeout(fitTimer.current);
        }} />
        {place ? (
          <OnMountTrigger key={`refit:${place.id}:${session.stay}:${Boolean(error)}`} onMount={() => {
            if (!error) addParts.current.error = 0;
            fitSheetWhenSettled();
          }} />
        ) : null}
        <View
          testID="d6-add-card"
          style={[styles.addSheetBody, place && styles.addPlaceBody]}
          onLayout={event => {
            if (!place) return;
            addParts.current.card = event.nativeEvent.layout.height;
            fitSheetWhenSettled();
          }}
        >
          <View collapsable={false} style={[styles.addSwap, !place && styles.addSwapHint]}>
          {!place ? <MotionView key="pin" enter="fade" exit="fade" testID="d6-coordinate-pin-hint" accessibilityLiveRegion="polite">
            <Text style={styles.pinTitle}>{zh ? '長按地圖選擇位置' : 'Touch and hold a spot on the map'}</Text>
            <Text style={styles.rowValue}>{zh ? '放下圖釘後，就能用該位置新增集合點。' : 'Drop a pin to use that location for your new stop.'}</Text>
          </MotionView> : <MotionView key={place.id} enter="fade" exit="fade" style={styles.addSwap}>
            <View testID="d6-add-header" onLayout={event => {
              addParts.current.header = event.nativeEvent.layout.height;
              fitSheetWhenSettled();
            }}>
              <AddPlaceHeader
                key={place.id}
                place={place}
                title={title}
                emoji={session.emoji}
                stay={session.stay}
                color={color}
                busy={busy}
                iconPickerOpen={selector === 'icon'}
                zh={zh}
                onTitle={onTitle}
                onToggleIconPicker={() => toggleSelector('icon')}
                onStartEditing={() => setSelector(null)}
              />
            </View>
            <FadedFields
              onFrame={({ y, height: viewport }) => {
                setFieldsTop(y);
                fieldsSize.current.viewport = viewport;
                fitSheetWhenSettled();
              }}
              onContent={content => {
                fieldsSize.current.content = content;
                fitSheetWhenSettled();
              }}
            >
              <AddPlaceChoice label={zh ? '行程日期' : 'Trip date'} value={dayDate(session.day) ?? dayName(session.day)}
                options={dates} expanded={selector === 'day'} onToggle={() => toggleSelector('day')} testID="d6-place-day" />
              {canEdit && !session.stay ? (
                <AddPlaceChoice label={zh ? '加入哪一站' : 'Place in itinerary'} value={placementLabel}
                  options={positions} expanded={selector === 'placement'} onToggle={() => toggleSelector('placement')} testID="d6-place-position" />
              ) : null}
              {canSetStay ? (
                <View style={styles.stayRow}>
                  <View style={styles.grow}>
                    <HitherText style={styles.choiceLabel}>{zh ? '設為住宿' : 'Set as accommodation'}</HitherText>
                    {session.stay ? <HitherText style={styles.optionDetail}>{zh ? '住宿會顯示在獨立區塊。' : 'Shown in a separate accommodation section.'}</HitherText> : null}
                  </View>
                  <SystemToggle testID="d6-add-stay" accessibilityLabel={zh ? '設為住宿' : 'Set as accommodation'} value={session.stay}
                    disabled={busy} onValueChange={stay => { setSelector(null); onStay(stay); }} />
                </View>
              ) : null}
              <View style={styles.stayRow}>
                <HitherText style={[styles.choiceLabel, styles.grow]}>{zh ? '加到我的最愛' : 'Add to favorites'}</HitherText>
                <SystemToggle testID="d6-place-favorite" accessibilityLabel={zh ? '加到我的最愛' : 'Add to favorites'} value={favorite}
                  disabled={favoriteBusy} onValueChange={next => { if (next !== favorite) onFavorite(); }} />
              </View>
            </FadedFields>
            {error ? (
              <MotionView testID="d6-add-error" enter="rise" onLayout={event => {
                addParts.current.error = event.nativeEvent.layout.height;
                fitSheetWhenSettled();
              }}>
                <Text accessibilityRole="alert" style={styles.destructive}>{error}</Text>
              </MotionView>
            ) : null}
            <View testID="d6-add-footer" style={styles.commitFooter} onLayout={event => {
              addParts.current.footer = event.nativeEvent.layout.height;
              fitSheetWhenSettled();
            }}>
              <Action testID="confirm-place-add" title={quota ? (zh ? '解鎖更多集合點' : 'Unlock more stops') : canEdit ? (zh ? '加入' : 'Add') : (zh ? '建議' : 'Suggest')}
                primary style={[styles.footerAction, styles.commitAction]} disabled={busy || !title.trim()} onPress={() => { if (!quota) lightTap(); onCommit(); }} />
            </View>
          </MotionView>}
          </View>
          {needsSheet ? nestedSheets : null}
          {place && selector === 'day' ? (
            <AddPlaceChoiceMenu
              testID="d6-place-day"
              options={dates}
              onClose={() => setSelector(null)}
              anchor="top"
              insetRight={SHEET_CORNER_ACTION_INSET}
              offset={SHEET_CORNER_ACTION_INSET + fieldsTop + 50}
            />
          ) : null}
          {place && selector === 'placement' ? (
            <AddPlaceChoiceMenu
              testID="d6-place-position"
              options={positions}
              onClose={() => setSelector(null)}
              anchor="bottom"
              insetRight={SHEET_CORNER_ACTION_INSET}
              offset={60}
            />
          ) : null}
          {place && selector === 'icon' ? (
            <PlaceIconDialog testID="d6-add-icon" selected={session.emoji} color={color} busy={busy} zh={zh}
              onPick={emoji => { onEmoji?.(emoji); setSelector(null); }} onClose={() => setSelector(null)} />
          ) : null}
        </View>
      </SheetPresentation>
    </View>
  );
}

export function formatD6TripDate(date: Date, zh: boolean) {
  return zh
    ? `${date.getMonth() + 1}/${date.getDate()} 週${'日一二三四五六'[date.getDay()]}`
    : date.toLocaleDateString('en-US', { month: 'numeric', day: 'numeric', weekday: 'short' });
}

export function defaultD6Departure(departureDate?: string) {
  return departureDate ?? localDayKey(new Date());
}

const styles = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  cardHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, marginBottom: 10,
    ...sheetCornerHeaderInset(PRESENTED_SHEET_CONTENT_TOP + SHEET_CORNER_ACTION_INSET, SHEET_CORNER_ACTION_INSET) },
  sheetBody: { flex: 1, minHeight: 0, paddingTop: SHEET_CORNER_ACTION_INSET, paddingHorizontal: SHEET_CORNER_ACTION_INSET },
  scrollBody: { flex: 1, minHeight: 0 },
  titleRow: { alignItems: 'center', marginBottom: 4 },
  stopHeader: { position: 'relative' },
  stopHeaderActions: { position: 'absolute', top: 0, right: 0, flexDirection: 'row', alignItems: 'center', gap: 12, zIndex: 2,
    ...sheetCornerHeaderInset(PRESENTED_SHEET_CONTENT_TOP + SHEET_CORNER_ACTION_INSET, SHEET_CORNER_ACTION_INSET) },
  identityRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  stopIdentityRow: { paddingTop: 2, paddingRight: MAP_SHEET_ACTION_HIT_SIZE * 2 + 20 },
  addSheetBody: { flex: 1, minHeight: 0, padding: SHEET_CORNER_ACTION_INSET, justifyContent: 'flex-end' },
  footerAction: { flexGrow: 0, flexShrink: 0 },
  centerAction: { borderRadius: 28, position: 'absolute', left: MAP_FLOATING_EDGE_INSET + MAP_ISLAND_SIDE_INSET, right: MAP_FLOATING_EDGE_INSET + MAP_ISLAND_SIDE_INSET,
    boxShadow: '0 5px 18px rgba(0,0,0,.24)' },
  commitFooter: { paddingTop: ADD_COMMIT_TOP_GAP, paddingBottom: SHEET_BOTTOM_ACTION_GAP },
  commitAction: { width: '66.67%', alignSelf: 'center' },
  addPlaceBody: { justifyContent: 'flex-start', paddingTop: ADD_PLACE_BODY_TOP_PADDING, paddingHorizontal: 14, paddingBottom: 0 },
  addSwap: { flex: 1, minHeight: 0 },
  addSwapHint: { justifyContent: 'flex-end' },
  addHead: { marginTop: 0, marginRight: 0, marginLeft: 0, marginBottom: 16, paddingHorizontal: 6, paddingTop: 4 },
  editorClip: { overflow: 'hidden' },
  editorMeasure: { position: 'absolute', top: 0, left: 0, right: 0 },
  cardIdentity: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: MAP_SHEET_ACTION_HIT_SIZE },
  tile: { width: MAP_SHEET_ACTION_HIT_SIZE, height: MAP_SHEET_ACTION_HIT_SIZE, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  tileEmoji: { fontSize: 25, color: '#fff' },
  name: { color: '#fff', fontSize: APP_TEXT_SIZE.title + 1, lineHeight: APP_TEXT_LINE_HEIGHT.title + 1, fontWeight: '800' },
  titleField: {
    alignSelf: 'stretch',
    paddingBottom: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255,255,255,0.28)',
  },
  placeTitleMarquee: { flex: 0, minWidth: 0, alignSelf: 'stretch' },
  editBadge: {
    width: 48,
    height: 48,
    borderRadius: 15,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  // Ionicons `create-outline` places its heavy square lower-left while the pencil juts upper-right;
  // nudging up-right centers its visual weight inside the square tile.
  editIconOptical: { transform: [{ translateX: 1.5 }, { translateY: -1.5 }] },
  editName: {
    color: '#fff',
    fontSize: APP_TEXT_SIZE.title + 1,
    fontWeight: '800',
    minHeight: 34,
    paddingVertical: 1,
    paddingBottom: 6,
    borderBottomWidth: 1.5,
  },
  softIcon: { backgroundColor: '#ffffff1f' },
  soft: { backgroundColor: '#ffffff1f' },
  row: { minHeight: 58, paddingVertical: 8, paddingRight: 8, flexDirection: 'row', alignItems: 'center', gap: 10, borderTopWidth: StyleSheet.hairlineWidth, borderColor: '#ffffff25' },
  radiusEditor: { paddingTop: 8, paddingBottom: 14 },
  automatic: { width: '50%', alignSelf: 'center', flexGrow: 0, marginTop: 8 },
  actionRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
  detailActions: { paddingHorizontal: 8, flexWrap: 'wrap', marginTop: STOP_ACTION_TOP_GAP },
  action: { flexGrow: 1, minHeight: 50 },
  rowLabel: { color: '#fff', fontSize: APP_TEXT_SIZE.body, fontWeight: '600' },
  rowValue: { color: '#ffffffba', fontSize: APP_TEXT_SIZE.body, flexShrink: 1, fontVariant: ['tabular-nums'] },
  actionText: { color: '#fff', fontSize: APP_TEXT_SIZE.body, fontWeight: '700', textAlign: 'center' },
  pinTitle: { color: '#fff', fontSize: APP_TEXT_SIZE.title, fontWeight: '700', marginBottom: 6 },
  disabled: { opacity: .45 },
  destructive: { color: '#FF8686' },
  editor: { padding: 10, borderRadius: 18, backgroundColor: '#ffffff0b' },
  timeControls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 5 },
  timeHint: { color: '#ffffff99', paddingHorizontal: 6, paddingTop: 4, paddingBottom: 2 },
  bigTime: { color: '#fff', fontSize: APP_TEXT_SIZE.metric, fontWeight: '800', fontStyle: 'italic', fontVariant: ['tabular-nums'] },
  emojiText: { fontSize: 27, color: '#fff' },
  addLayer: { ...StyleSheet.absoluteFill, zIndex: 83 },
  crosshair: { position: 'absolute', left: '50%', top: '50%', marginLeft: -15, marginTop: -30 },
  search: { position: 'absolute', left: MAP_FLOATING_EDGE_INSET, right: MAP_FLOATING_EDGE_INSET },
  searchBar: { minHeight: SEARCH_BAR_MIN_HEIGHT, flexDirection: 'row', alignItems: 'center', borderRadius: 34, gap: 6, paddingVertical: 12, paddingLeft: 18, paddingRight: 12, backgroundColor: 'transparent', boxShadow: '0 5px 18px rgba(0,0,0,.24)' },
  searchIcon: { height: MAP_SHEET_ACTION_HIT_SIZE, justifyContent: 'center' },
  searchInput: { flex: 1, minHeight: MAP_SHEET_ACTION_HIT_SIZE, fontSize: APP_TEXT_SIZE.body, color: '#fff' },
  resultsContent: { flexShrink: 1 },
  results: { marginTop: 8, borderRadius: 24, paddingHorizontal: 12, paddingVertical: RESULTS_VERTICAL_PADDING, backgroundColor: 'transparent',
    overflow: 'hidden', boxShadow: '0 5px 18px rgba(0,0,0,.24)',
    maxHeight: RESULT_ROW_MIN_HEIGHT * MAX_VISIBLE_RESULT_ROWS + RESULTS_VERTICAL_PADDING * 2 },
  result: { minHeight: RESULT_ROW_MIN_HEIGHT, flexDirection: 'row', alignItems: 'center', gap: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: '#ffffff1a' },
  lastResult: { borderBottomWidth: 0 },
  addIdentity: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 12 },
  addHeaderText: { flex: 1, minWidth: 0 },
  placeIcon: { width: 48, height: 48, borderRadius: 15, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  placeAddressMarquee: { flex: 0, minWidth: 0, marginTop: 7, alignSelf: 'stretch' },
  placeAddress: { color: '#ffffffa6', fontSize: APP_TEXT_SIZE.caption, lineHeight: 18 },
  iconModalOverlay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
  },
  iconModalScrim: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.5)' },
  iconModalContent: { flexShrink: 1 },
  iconModalCard: {
    borderRadius: 24,
    overflow: 'hidden',
    maxHeight: '72%',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.22)',
    boxShadow: '0 16px 36px rgba(0,0,0,0.48)',
  },
  iconModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 10,
  },
  iconModalTitle: { color: '#fff', fontSize: APP_TEXT_SIZE.body, fontWeight: '700' },
  iconModalClose: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconModalScroll: { flexGrow: 0 },
  iconModalGrid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 10, paddingBottom: 14, rowGap: 4 },
  iconModalChoice: { width: '20%', minHeight: 50, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  addFieldsScroll: { flex: 1, minHeight: 0, marginBottom: 0 },
  addFields: { gap: 10 },
  choiceLabel: { color: '#fff', fontSize: APP_TEXT_SIZE.caption, fontWeight: '600', flexShrink: 1 },
  optionDetail: { color: '#C1C8DA', fontSize: APP_TEXT_SIZE.caption, marginTop: 2 },
  stayRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 12, minHeight: 42 },
});
