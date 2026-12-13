import { APP_TEXT_SIZE } from '../../../theme/typeScale';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { MaskedView } from '@expo/ui/community/masked-view';
import React, { memo, useCallback, useRef, useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  View,
  type GestureResponderEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { AppText as Text } from '../../../components/AppText';
import Pressable from '../../../components/MotionPressable';
import { GestureDetector, type NativeGesture } from 'react-native-gesture-handler';
import Animated, { FadeIn, useAnimatedStyle, withSpring, withTiming, type AnimatedRef, type DerivedValue,
  type EntryAnimationsValues, type SharedValue } from 'react-native-reanimated';
import { useMountEffect } from '../../../hooks/useMountEffect';
import { mediumTap, selectionTick } from '../../../utils/haptics';
import type { D6Day } from '../d6Itinerary';
import type { D6DragBounds, D6DragTarget } from './d6RouteDrag';

export type D6DayBounds = { version: number; days: { day: number; bounds: D6DragBounds }[] };

type Props = {
  days: readonly D6Day[];
  day: D6Day;
  busy: boolean;
  /** Shows the add-day chip after the last day; a rest on it keeps the strip there. */
  canAddDay: boolean;
  chinese: boolean;
  accent: string;
  displayFont?: string;
  flashedDay: number | null;
  dragTarget: DerivedValue<D6DragTarget | null>;
  gesture: NativeGesture;
  stripRef: AnimatedRef<View>;
  /** Window frames of the day chips, measured for dragged rows dropped onto a day. */
  dayBounds: SharedValue<D6DayBounds>;
  onChangeDay: (day: number) => void;
  onAddDay: () => void;
};

const WEEKDAYS_ZH = ['日', '一', '二', '三', '四', '五', '六'];
const WEEKDAYS_EN = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

/**
 * The swipeable day strip. It owns its scroll state so a swipe re-renders only the chips, never the itinerary rows,
 * and it renders again only when its own props change.
 */
export const D6RouteDayStrip = memo(function D6RouteDayStrip({
  days, day, busy, canAddDay, chinese, accent, displayFont, flashedDay, dragTarget, gesture, stripRef, dayBounds,
  onChangeDay, onAddDay,
}: Props) {
  const count = days.length;
  const weekdays = chinese ? WEEKDAYS_ZH : WEEKDAYS_EN;
  const [stripMore, setStripMore] = useState(false);
  const [stripBefore, setStripBefore] = useState(false);
  const stripScroll = useRef<ScrollView | null>(null);
  const [stripWidth, setStripWidth] = useState(0);
  const centeredWidth = useRef(0);
  const stripDragging = useRef(false);
  /** Where a touch on a strip chip went down; the chip can still report a press for a swipe the strip could not follow. */
  const chipTouchX = useRef<number | null>(null);
  /** The day under the strip's center while a drag is moving it, valid only until the selected day changes. */
  const [scrub, setScrub] = useState<{ day: number; from: number } | null>(null);
  const highlightedDay = scrub?.from === day.number ? scrub.day : day.number;
  const tickedDay = useRef(day.number);
  const stripMetrics = useRef({ offset: 0, width: 0, content: 0 });
  const settleTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dayViews = useRef(new Map<number, View>());
  const dayMeasurementVersion = useRef(0);
  /** Later offsets come from animated scrolls, so the strip slides to a new day instead of jumping to it. */
  const [initialOffset] = useState(() => ({ x: (day.number - 1) * DAY_STRIDE, y: 0 }));
  /** The day the add-day chip asked for; it springs in when the saved range mounts its chip. */
  const [addedDay, setAddedDay] = useState<number | null>(null);

  useMountEffect(() => () => {
    if (settleTimeout.current) clearTimeout(settleTimeout.current);
  });

  const updateStrip = useCallback((event?: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (event) {
      const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
      stripMetrics.current = { offset: contentOffset.x, width: layoutMeasurement.width, content: contentSize.width };
    }
    const { offset, width, content } = stripMetrics.current;
    setStripMore(width > 0 && content - width - offset > 4);
    setStripBefore(offset > 4);
  }, []);

  /** Day chips are drop targets for dragged rows; their window frames only change once the strip comes to rest. */
  const measureDays = useCallback(() => {
    const version = ++dayMeasurementVersion.current;
    dayBounds.set({ version, days: [] });
    for (const [dayNumber, view] of dayViews.current) {
      view.measureInWindow((x, y, dayWidth, dayHeight) => {
        if (dayWidth <= 0 || dayHeight <= 0) return;
        dayBounds.modify(current => {
          'worklet';
          return current.version === version ? { version, days: [
            ...current.days.filter(entry => entry.day !== dayNumber),
            { day: dayNumber, bounds: { x, y, width: dayWidth, height: dayHeight } },
          ] } : current;
        });
      });
    }
  }, [dayBounds]);

  function scrollToDay(animated = true) {
    tickedDay.current = day.number;
    stripScroll.current?.scrollTo({ x: (day.number - 1) * DAY_STRIDE, animated });
  }

  function centeredDay(offset: number) {
    return Math.max(1, Math.min(count, Math.round(offset / DAY_STRIDE) + 1));
  }

  function tickCenteredDay(offset: number) {
    if (!stripDragging.current) return;
    const next = centeredDay(offset);
    const crossed = Math.abs(next - tickedDay.current);
    if (crossed === 0) return;
    tickedDay.current = next;
    setScrub({ day: next, from: day.number });
    for (let step = 0; step < crossed; step++) selectionTick();
  }

  function touchChip(event: GestureResponderEvent) {
    chipTouchX.current = event.nativeEvent.pageX;
  }

  function swipedFromChip(event: GestureResponderEvent) {
    const start = chipTouchX.current;
    chipTouchX.current = null;
    return start != null && Math.abs(event.nativeEvent.pageX - start) > CHIP_TAP_SLOP;
  }

  function cancelStripSettle() {
    if (settleTimeout.current) clearTimeout(settleTimeout.current);
    settleTimeout.current = null;
  }

  /** Native snapping leaves a release exactly on a snap point in place; any other release still decelerates onto one. */
  function onSnapPoint(offset: number) {
    return Math.abs(offset - Math.round(offset / DAY_STRIDE) * DAY_STRIDE) < 0.01;
  }

  /**
   * A swiped-to day is only loaded once the strip has rested on it, so quick swipes never load the days they pass.
   * Resting past the last day centers the add-day chip; the strip stays there so the chip can be tapped.
   * Native snapping owns the resting position: on iOS an animated scroll issued from here cancels the strip's own
   * snap and comes back as another momentum end, so a rest never scrolls the strip and only a swipe selects a day.
   */
  function settleStrip(event: NativeSyntheticEvent<NativeScrollEvent>) {
    measureDays();
    if (!stripDragging.current) return;
    const offset = event.nativeEvent.contentOffset.x;
    tickCenteredDay(offset);
    stripDragging.current = false;
    cancelStripSettle();
    if (canAddDay && Math.round(offset / DAY_STRIDE) >= count) return setScrub(null);
    const next = centeredDay(offset);
    if (next === day.number) return;
    setScrub({ day: next, from: day.number });
    settleTimeout.current = setTimeout(() => {
      settleTimeout.current = null;
      onChangeDay(next);
    }, STRIP_SETTLE_MS);
  }

  return (
    <View ref={stripRef} collapsable={false} style={styles.stripInner}>
      <D6RouteDayScroll key={day.number} onScrollToDay={scrollToDay} />
      <MaskedView style={styles.stripMask} maskElement={<View style={styles.stripMaskRow}>
        {stripBefore ? <LinearGradient colors={['#ffffff00', '#fff']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.stripFade} /> : null}
        <View style={styles.stripOpaque} />
        {stripMore ? <LinearGradient colors={['#fff', '#ffffff00']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.stripFade} /> : null}
      </View>}>
      <GestureDetector gesture={gesture}>
      <ScrollView
        ref={stripScroll}
        testID="d6-route-strip"
        horizontal
        directionalLockEnabled
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={32}
        scrollEnabled={!busy}
        decelerationRate="fast"
        snapToInterval={DAY_STRIDE}
        contentOffset={initialOffset}
        onScrollBeginDrag={() => { stripDragging.current = true; cancelStripSettle(); }}
        onScroll={(event) => { tickCenteredDay(event.nativeEvent.contentOffset.x); updateStrip(event); }}
        onMomentumScrollEnd={settleStrip}
        onScrollEndDrag={(event) => {
          if (onSnapPoint(event.nativeEvent.contentOffset.x)) settleStrip(event);
        }}
        onLayout={({ nativeEvent: { layout } }) => {
          stripMetrics.current.width = layout.width;
          setStripWidth(layout.width);
          updateStrip();
          measureDays();
          if (layout.width === stripWidth) scrollToDay(false);
        }}
        onContentSizeChange={(width) => {
          stripMetrics.current.content = width;
          updateStrip();
          measureDays();
          // Scrolls clamp to the current content, so a new width is centered only once its padding is laid out.
          if (stripWidth > 0 && centeredWidth.current !== stripWidth) {
            centeredWidth.current = stripWidth;
            scrollToDay(false);
          }
        }}
        contentContainerStyle={[styles.dayList, { paddingHorizontal: Math.max(6, (stripWidth - DAY_CHIP_WIDTH) / 2) }]}
      >
        {days.map((item) => {
          const selected = item.number === day.number;
          const highlighted = item.number === highlightedDay;
          const drop = flashedDay === item.number;
          return (
            <Animated.View key={item.number} entering={item.number === addedDay ? popDayIn : undefined}>
            <Pressable
              ref={(element) => { if (element) dayViews.current.set(item.number, element); else dayViews.current.delete(item.number); }}
              testID={`d6-route-day-${item.number}`}
              accessibilityRole="button"
              accessibilityLabel={item.date.toLocaleDateString(chinese ? 'zh-TW' : 'en', { month: 'long', day: 'numeric', weekday: 'long' })}
              accessibilityState={{ selected, disabled: busy }}
              disabled={busy}
              onPressIn={touchChip}
              onPress={(event) => {
              if (swipedFromChip(event)) return;
              cancelStripSettle();
              if (item.number === day.number) return setScrub(null);
              selectionTick();
              onChangeDay(item.number);
            }}
              style={[styles.day, highlighted && styles.daySelected, drop && styles.dropDay, drop && { borderColor: accent }]}
            >
              <Text maxFontSizeMultiplier={1} style={[styles.weekday, highlighted && styles.daySelectedText]}>{weekdays[item.date.getDay()]}</Text>
              <Text maxFontSizeMultiplier={1} style={[
                styles.date, highlighted && styles.daySelectedText,
                displayFont ? { fontFamily: displayFont, fontWeight: 'normal', fontStyle: 'normal' } : null,
              ]}>{item.date.getDate()}</Text>
              <View style={[styles.color, { backgroundColor: item.color }]} />
              <D6DropDayHighlight day={item.number} target={dragTarget} accent={accent} />
            </Pressable>
            </Animated.View>
          );
        })}
        {canAddDay ? (
          <Animated.View key={count} entering={addedDay === count ? ADD_DAY_RETURN : undefined}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={chinese ? '增加一天' : 'Add a day'}
            disabled={busy}
            testID="d6-route-add-day"
            style={styles.addDay}
            onPressIn={touchChip}
            onPress={(event) => {
              if (swipedFromChip(event)) return;
              cancelStripSettle();
              mediumTap();
              setAddedDay(count + 1);
              onAddDay();
            }}
          >
            <Ionicons name="add" size={23} color="rgba(255,255,255,.65)" />
          </Pressable>
          </Animated.View>
        ) : null}
      </ScrollView>
      </GestureDetector>
      </MaskedView>
    </View>
  );
});

function D6DropDayHighlight({ day, target, accent }: {
  day: number;
  target: DerivedValue<D6DragTarget | null>;
  accent: string;
}) {
  const highlight = useAnimatedStyle(() => {
    const destination = target.get();
    return { opacity: destination?.kind === 'day' && destination.day === day ? 1 : 0 };
  });
  return <Animated.View pointerEvents="none" accessibilityElementsHidden
    style={[styles.dayHighlight, { borderColor: accent, backgroundColor: `${accent}33` }, highlight]} />;
}

/** The add-day chip steps aside for the day it created and fades back in one slot further on. */
const ADD_DAY_RETURN = FadeIn.delay(160).duration(200);

/** A new day swells out of the add-day chip's slot while the strip slides the earlier days left. */
function popDayIn(_: EntryAnimationsValues) {
  'worklet';
  return {
    initialValues: { opacity: 0, transform: [{ scale: 0.3 }] },
    animations: {
      opacity: withTiming(1, { duration: 160 }),
      transform: [{ scale: withSpring(1, { damping: 13, stiffness: 170, mass: 0.9 }) }],
    },
  };
}

function D6RouteDayScroll({ onScrollToDay }: { onScrollToDay: () => void }) {
  useMountEffect(() => {
    const id = requestAnimationFrame(() => onScrollToDay());
    return () => cancelAnimationFrame(id);
  });
  return null;
}

const STRIP_FADE_WIDTH = 28;
const STRIP_SETTLE_MS = 500;
const CHIP_TAP_SLOP = 10;
const DAY_CHIP_WIDTH = 46;
const DAY_GAP = 6;
const DAY_STRIDE = DAY_CHIP_WIDTH + DAY_GAP;
const DAY_CHIP_HEIGHT = 62;
const STRIP_VERTICAL_PADDING = 3;

const styles = StyleSheet.create({
  stripInner: { flex: 1, minWidth: 0 },
  stripMask: { height: DAY_CHIP_HEIGHT + STRIP_VERTICAL_PADDING * 2 },
  stripMaskRow: { ...StyleSheet.absoluteFill, flexDirection: 'row' },
  stripOpaque: { flex: 1, backgroundColor: '#fff' },
  stripFade: { width: STRIP_FADE_WIDTH },
  dayList: { gap: DAY_GAP, alignItems: 'center', paddingVertical: STRIP_VERTICAL_PADDING },
  day: { height: DAY_CHIP_HEIGHT, width: DAY_CHIP_WIDTH, borderRadius: 16, borderWidth: 2, borderColor: 'transparent', gap: 1, backgroundColor: 'rgba(255,255,255,.07)', alignItems: 'center', justifyContent: 'center', paddingTop: 3, paddingBottom: 5 },
  daySelected: { backgroundColor: 'white' },
  dropDay: { transform: [{ scale: 1.08 }] },
  dayHighlight: { ...StyleSheet.absoluteFill, borderWidth: 2, borderRadius: 14 },
  weekday: { color: 'rgba(255,255,255,.65)', fontSize: APP_TEXT_SIZE.caption, fontWeight: '600' },
  date: { color: 'white', fontSize: APP_TEXT_SIZE.heading, fontWeight: '800', fontStyle: 'italic', fontVariant: ['tabular-nums'] },
  daySelectedText: { color: '#111' },
  color: { width: 14, height: 3, borderRadius: 2, marginTop: 1 },
  addDay: { width: DAY_CHIP_WIDTH, height: DAY_CHIP_HEIGHT, alignItems: 'center', justifyContent: 'center', borderRadius: 16, borderWidth: 1.5, borderStyle: 'dashed', borderColor: 'rgba(255,255,255,.3)' },
});
