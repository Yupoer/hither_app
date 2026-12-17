import { useMountEffect } from '../hooks/useMountEffect';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  StyleSheet,
  useWindowDimensions,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { AppText as Text } from './AppText';
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { useOptionalVisuals } from '../state/foregroundUi';
import { GLOBAL_FONT_SCALE_CAP } from '../theme/typeScale';

export const DEFAULT_MARQUEE_PX_PER_SEC = 40;
export const MARQUEE_SPEED_MIN = 20;
export const MARQUEE_SPEED_MAX = 80;
export const MARQUEE_LOOP_GAP = 32;
export const MARQUEE_LOOP_PAUSE_MS = 2000;

type Props = {
  text: string;
  style?: StyleProp<TextStyle>;
  containerStyle?: StyleProp<ViewStyle>;
  /** When false, always show a static single-line ellipsis. Default true. */
  enabled?: boolean;
  /**
   * When false (e.g. off-screen carousel page), hold static ellipsis.
   * When true, wait {@link activationDelayMs} then start marquee if overflowing.
   * Default true.
   */
  active?: boolean;
  /** Delay after becoming active before the first scroll (ms). Default 1600. */
  activationDelayMs?: number;
  /** Pause after each completed scroll loop before starting the next round (ms). Default 2000. */
  loopPauseMs?: number;
  /** Constant scroll speed in px/s (all marquees share this). Default 40. */
  pixelsPerSecond?: number;
  allowFontScaling?: boolean;
  maxFontSizeMultiplier?: number;
};

/**
 * Tunnel marquee: measure OUTSIDE the clip so cold carousel mounts still get
 * full single-line width. Cave mouth (overflow:hidden) only wraps the viewport.
 *
 * Speed is constant px/s: duration = travel / pxPerSec (no min/max clamps that
 * change effective speed by title length).
 *
 * Two identical copies keep the tail and the next head on the same moving track.
 */
export default function OverflowMarquee({
  text,
  style,
  containerStyle,
  enabled = true,
  active = true,
  activationDelayMs = 1600,
  loopPauseMs = MARQUEE_LOOP_PAUSE_MS,
  pixelsPerSecond = DEFAULT_MARQUEE_PX_PER_SEC,
  allowFontScaling = true,
  maxFontSizeMultiplier = GLOBAL_FONT_SCALE_CAP,
}: Props) {
  const { fontScale } = useWindowDimensions();
  const effectiveFontScale = allowFontScaling
    ? maxFontSizeMultiplier > 0 ? Math.min(fontScale, maxFontSizeMultiplier) : fontScale
    : 1;
  const reduceMotion = useReducedMotion();
  const visuals = useOptionalVisuals();
  enabled = enabled && visuals;
  const offset = useSharedValue(0);
  const [viewportW, setViewportW] = useState(0);
  const [textW, setTextW] = useState(0);
  /** True only after active + activationDelayMs (so swipe-in waits 1–2s). */
  const [armed, setArmed] = useState(false);
  /** Bump to remount measure host when layout was zero then became real. */
  const [measureGen, setMeasureGen] = useState(0);
  const retriedRef = useRef(false);

  const fontKey = useMemo(() => {
    const flat = StyleSheet.flatten(style) as TextStyle | undefined;
    if (!flat) return '';
    return [
      flat.fontSize ?? '',
      flat.fontFamily ?? '',
      flat.fontWeight ?? '',
      flat.letterSpacing ?? '',
      flat.fontVariant?.join(',') ?? '',
      effectiveFontScale,
    ].join('|');
  }, [style, effectiveFontScale]);

  const lineHeight = useMemo(() => {
    const flat = StyleSheet.flatten(style) as TextStyle | undefined;
    if (flat && typeof flat.lineHeight === 'number') return Math.ceil(flat.lineHeight * effectiveFontScale);
    if (flat && typeof flat.fontSize === 'number') {
      return Math.ceil(flat.fontSize * 1.2 * effectiveFontScale);
    }
    return undefined;
  }, [style, effectiveFontScale]);

  const pxPerSec = useMemo(() => {
    const n = Number(pixelsPerSecond);
    if (!Number.isFinite(n) || n <= 0) return DEFAULT_MARQUEE_PX_PER_SEC;
    return Math.min(MARQUEE_SPEED_MAX, Math.max(MARQUEE_SPEED_MIN, n));
  }, [pixelsPerSecond]);

  const overflow = textW > viewportW + 1 && viewportW > 0 && textW > 0;
  const shouldMarquee =
    Boolean(enabled) && Boolean(active) && armed && !reduceMotion && overflow;
  const travel = textW + MARQUEE_LOOP_GAP;

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: offset.value }],
  }));

  const onTextWidth = useCallback((w: number) => {
    if (w > 0) setTextW((prev) => (Math.abs(prev - w) > 0.5 ? w : prev));
  }, []);

  // Measure OUTSIDE overflow:hidden so carousel cold mounts get full line width.
  const measureNode = (
    <View
      key={`measure-${measureGen}`}
      style={styles.measureHost}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      collapsable={false}
    >
      <Text
        allowFontScaling={allowFontScaling}
        maxFontSizeMultiplier={maxFontSizeMultiplier}
        style={[style, styles.measureText]}
        onTextLayout={(e) => {
          const w = e.nativeEvent.lines.reduce(
            (max, line) => Math.max(max, line.width),
            0,
          );
          onTextWidth(w);
        }}
        onLayout={(e) => {
          onTextWidth(e.nativeEvent.layout.width);
        }}
      >
        {text}
      </Text>
    </View>
  );

  return (
    <View
      style={[
        styles.outer,
        containerStyle,
        lineHeight != null && { height: lineHeight },
      ]}
    >
      <MarqueeJobs text={text} fontKey={fontKey} active={active} activationDelayMs={activationDelayMs} loopPauseMs={loopPauseMs} enabled={enabled}
        textW={textW} viewportW={viewportW} pxPerSec={pxPerSec} shouldMarquee={shouldMarquee}
        travel={travel} offset={offset} retriedRef={retriedRef}
        setTextW={setTextW} setMeasureGen={setMeasureGen} setArmed={setArmed} />
      {measureNode}
      <View style={[styles.mouth, lineHeight != null && { height: lineHeight }]}>
        <View
          style={[styles.viewport, lineHeight != null && { height: lineHeight }]}
          onLayout={(e) => {
            const w = e.nativeEvent.layout.width;
            if (w > 0) {
              setViewportW((prev) => {
                if (Math.abs(prev - w) <= 0.5) return prev;
                // First real width: allow another measure pass if text was 0.
                if (prev <= 0) retriedRef.current = false;
                return w;
              });
            }
          }}
        >
          {shouldMarquee ? (
            <Animated.View
              style={[
                styles.track,
                { width: travel * 2 },
                animatedStyle,
              ]}
              pointerEvents="none"
            >
              <Text
                allowFontScaling={allowFontScaling}
                maxFontSizeMultiplier={maxFontSizeMultiplier}
                style={[
                  style,
                  styles.scrollText,
                  textW > 0 ? { width: textW } : null,
                ]}
              >
                {text}
              </Text>
              <Text
                allowFontScaling={allowFontScaling}
                maxFontSizeMultiplier={maxFontSizeMultiplier}
                accessible={false}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                style={[style, styles.scrollText, { width: textW }]}
              >
                {text}
              </Text>
            </Animated.View>
          ) : (
            <Text allowFontScaling={allowFontScaling} maxFontSizeMultiplier={maxFontSizeMultiplier} style={style} numberOfLines={1} ellipsizeMode="tail">
              {text}
            </Text>
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  /** Flex slot for the title — does NOT clip (measure lives here). */
  outer: {
    flex: 1,
    minWidth: 0,
  },
  /** Cave mouth — only this clips the scrolling train. */
  mouth: {
    flex: 1,
    minWidth: 0,
    overflow: 'hidden',
  },
  viewport: {
    overflow: 'hidden',
    width: '100%',
    minWidth: 0,
  },
  track: {
    flexDirection: 'row',
    flexShrink: 0,
    columnGap: MARQUEE_LOOP_GAP,
  },
  /**
   * Sibling of mouth (not inside overflow:hidden). Wide host so the full
   * string lays out on one line. Fully invisible.
   */
  measureHost: {
    position: 'absolute',
    opacity: 0,
    left: 0,
    top: 0,
    zIndex: -1,
    width: 10000,
    overflow: 'visible',
  },
  measureText: {
    flexShrink: 0,
    alignSelf: 'flex-start',
  },
  scrollText: {
    flexShrink: 0,
  },
});

type MarqueeJobInputs = {
  text: string; fontKey: string; active: boolean; activationDelayMs: number; loopPauseMs: number; enabled: boolean;
  textW: number; viewportW: number; pxPerSec: number; shouldMarquee: boolean;
  travel: number; offset: ReturnType<typeof useSharedValue<number>>;
  retriedRef: React.RefObject<boolean>; setTextW: React.Dispatch<React.SetStateAction<number>>;
  setMeasureGen: React.Dispatch<React.SetStateAction<number>>; setArmed: React.Dispatch<React.SetStateAction<boolean>>;
};
function MarqueeJobs(props: MarqueeJobInputs) {
  const { text, fontKey, active, activationDelayMs, loopPauseMs, enabled, textW, viewportW, pxPerSec, shouldMarquee, travel } = props;
  const [measureInput, setMeasureInput] = useState({ text, fontKey, generation: 0 });
  if (!Object.is(measureInput.text, text) || !Object.is(measureInput.fontKey, fontKey)) {
    setMeasureInput({ text, fontKey, generation: measureInput.generation + 1 });
  }
  const [activationInput, setActivationInput] = useState({ active, activationDelayMs, enabled, text, generation: 0 });
  if (!Object.is(activationInput.active, active) || !Object.is(activationInput.activationDelayMs, activationDelayMs)
    || !Object.is(activationInput.enabled, enabled) || !Object.is(activationInput.text, text)) {
    setActivationInput({ active, activationDelayMs, enabled, text, generation: activationInput.generation + 1 });
  }
  const [retryInput, setRetryInput] = useState({ enabled, textW, viewportW, generation: 0 });
  if (!Object.is(retryInput.enabled, enabled) || !Object.is(retryInput.textW, textW) || !Object.is(retryInput.viewportW, viewportW)) {
    setRetryInput({ enabled, textW, viewportW, generation: retryInput.generation + 1 });
  }
  const [scrollInput, setScrollInput] = useState({ pxPerSec, shouldMarquee, text, travel, loopPauseMs, generation: 0 });
  if (!Object.is(scrollInput.pxPerSec, pxPerSec)
    || !Object.is(scrollInput.shouldMarquee, shouldMarquee)
    || !Object.is(scrollInput.text, text) || !Object.is(scrollInput.travel, travel)
    || !Object.is(scrollInput.loopPauseMs, loopPauseMs)) {
    setScrollInput({ pxPerSec, shouldMarquee, text, travel, loopPauseMs, generation: scrollInput.generation + 1 });
  }
  return <>
    <MarqueeMeasurementReset key={`measure-${measureInput.generation}`} {...props} />
    <MarqueeActivationDelay key={`activation-${activationInput.generation}`} {...props} />
    <MarqueeRemeasureRetry key={`retry-${retryInput.generation}`} {...props} />
    <MarqueeScrollMotion key={`scroll-${scrollInput.generation}`} {...props} />
  </>;
}
function MarqueeMeasurementReset({ setTextW, retriedRef, setMeasureGen }: MarqueeJobInputs) {
  useMountEffect(() => {
    setTextW(0);
    retriedRef.current = false;
    setMeasureGen((g) => g + 1);
  });
  return null;
}
function MarqueeActivationDelay({ enabled, active, activationDelayMs, setArmed }: MarqueeJobInputs) {
  useMountEffect(() => {
    if (!enabled || !active) {
      setArmed(false);
      return;
    }
    setArmed(false);
    const delay = Math.max(0, activationDelayMs);
    const t = setTimeout(() => setArmed(true), delay);
    return () => clearTimeout(t);
  });
  return null;
}
function MarqueeRemeasureRetry({ enabled, viewportW, textW, retriedRef, setMeasureGen }: MarqueeJobInputs) {
  useMountEffect(() => {
    if (!enabled || viewportW <= 0 || textW > 0 || retriedRef.current) return;
    const t = setTimeout(() => {
      if (textW > 0) return;
      retriedRef.current = true;
      setMeasureGen((g) => g + 1);
    }, 50);
    return () => clearTimeout(t);
  });
  return null;
}
function MarqueeScrollMotion({ offset, shouldMarquee, travel, pxPerSec, loopPauseMs }: MarqueeJobInputs) {
  useMountEffect(() => {
    cancelAnimation(offset);
    offset.value = 0;
    if (!shouldMarquee || travel <= 0) return;

    // Constant px/s — longer titles take longer, but all move at the same speed.
    const duration = Math.max(1, Math.round((travel / pxPerSec) * 1000));
    const scroll = withTiming(-travel, { duration, easing: Easing.linear, reduceMotion: ReduceMotion.System });
    const pause = Math.max(0, loopPauseMs);
    const cycle = pause > 0
      ? withSequence(
          scroll,
          withDelay(pause, withTiming(-travel, { duration: 1, easing: Easing.linear, reduceMotion: ReduceMotion.System })),
        )
      : scroll;

    offset.value = withRepeat(cycle, -1, false);

    return () => cancelAnimation(offset);
  });
  return null;
}
