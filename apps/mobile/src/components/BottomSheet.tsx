import React, { useCallback, useMemo, useRef, useState } from 'react';
import { useMountEffect } from '../hooks/useMountEffect';
import { useVisibleUi } from '../state/foregroundUi';
import { Platform, ScrollView as RNScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Gesture, GestureDetector, ScrollView as GHScrollView } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  Extrapolation,
  interpolate,
  runOnJS,
  scrollTo,
  useAnimatedRef,
  useAnimatedReaction,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { liquidGlass } from '../native';
import { glass } from '../glass';
import SwiftUIGlassSurface from './SwiftUIGlassSurface';
import { settleTarget } from './sheetMath';
import { SHEET_ACTIVE_OFFSET_Y, SHEET_FAIL_OFFSET_X } from '../store/sheetPane';
import { MAP_SHEET_CORNER_RADIUS, MAP_SHEET_GRABBER_HEIGHT, MAP_SHEET_COMPACT_GRABBER_HEIGHT, SHEET_CORNER_ACTION_INSET } from './mapSheetChrome';
import { guardGesture } from '../screens/MapScreen/components/d6GestureGuard';

// Height tolerance for "the spring actually reached the full detent".
const EPS = 1;
// Content offset (px) under which the list counts as "at the top" — below this
// a downward drag hands off to the sheet (collapse); above it the list scrolls.
const TOP_EPS = 0.5;
// Vertical finger travel (px) before the sheet-vs-scroll mode locks for the
// whole gesture — small taps and horizontal moves never start a resize.
const DECIDE_PX = 3;
const DISMISS_TRAVEL = 90;
const DISMISS_VELOCITY = 700;

// SwiftUI .spring(response: 0.35, dampingFraction: 0.8) translated:
// stiffness = (2π/0.35)² ≈ 322, damping = 2·0.8·√stiffness ≈ 29.
const SPRING = { stiffness: 320, damping: 29, mass: 1 } as const;

// GH ScrollView (so its native pan can run simultaneously with our Pan) wrapped
// as a reanimated component (so useAnimatedScrollHandler runs on the UI thread
// and scrollTo can pin it from a worklet).
const AnimatedScrollView = Animated.createAnimatedComponent(GHScrollView);

// Gesture mode, locked at the first meaningful move and never flipped mid-drag.
const MODE_NONE = 0;
const MODE_SHEET = 1; // finger resizes the sheet (content pinned)
const MODE_SCROLL = 2; // finger scrolls the content (sheet frozen)

function ResetSheetScroll({ reset }: { reset: () => void }) {
  useMountEffect(reset);
  return null;
}

interface SheetMotionInput {
  foreground: boolean;
  height: SharedValue<number>;
  dismissY: SharedValue<number>;
  dismissTranslateY: SharedValue<number> | undefined;
  dismissRequested: boolean | undefined;
  detentsKey: string;
  index: number;
}

type SheetControlSnapshot = Pick<SheetMotionInput, 'foreground' | 'index' | 'dismissRequested'> & {
  detents: number[];
};

interface SheetMotionOwner {
  input: SheetMotionInput | null;
  replay: boolean;
  gestureTarget: { index: number; detentsKey: string } | null;
}

function SheetMotionCommit({ input, owner, controlSnapshot, detents, dismissDistance, gestureClosePending, dismissEpoch, dismiss, dismissComplete }: {
  input: SheetMotionInput;
  owner: React.RefObject<SheetMotionOwner>;
  controlSnapshot: SharedValue<SheetControlSnapshot>;
  detents: number[];
  dismissDistance: number;
  gestureClosePending: SharedValue<boolean>;
  dismissEpoch: SharedValue<number>;
  dismiss: () => void;
  dismissComplete: () => void;
}) {
  useMountEffect(() => {
    const { input: previous, replay, gestureTarget } = owner.current;
    const { foreground, height, dismissY, dismissTranslateY, dismissRequested, index } = input;
    controlSnapshot.value = { foreground, detents, index, dismissRequested };
    const policyChanged = replay || !previous || !Object.is(previous.foreground, foreground)
      || !Object.is(previous.height, height) || !Object.is(previous.dismissY, dismissY);
    const closeChanged = policyChanged || !previous
      || !Object.is(previous.dismissTranslateY, dismissTranslateY)
      || !Object.is(previous.dismissRequested, dismissRequested);
    const detentsChanged = !previous || previous.detentsKey !== input.detentsKey;
    const snapChanged = replay || !previous || previous.foreground !== foreground
      || detentsChanged || previous.index !== index;
    const acceptedGesture = !policyChanged && !detentsChanged
      && gestureTarget?.index === index && gestureTarget.detentsKey === input.detentsKey;
    owner.current = { input, replay: false, gestureTarget: null };

    // Cancellation, resumed close and remeasure share one writer in that order.
    if (policyChanged) {
      dismissEpoch.value += 1;
      if (previous) { cancelAnimation(previous.height); cancelAnimation(previous.dismissY); }
      if (!foreground) { cancelAnimation(height); cancelAnimation(dismissY); }
    }
    if (closeChanged && foreground) {
      const startTranslateDismiss = (notifyDismiss: boolean) => {
        const epoch = ++dismissEpoch.value;
        cancelAnimation(dismissY);
        dismissY.value = withTiming(dismissDistance, { duration: 220 }, (finished) => {
          'worklet';
          if (!finished || dismissEpoch.value !== epoch) return;
          if (notifyDismiss) {
            if (!gestureClosePending.value) return;
            gestureClosePending.value = false;
            runOnJS(dismiss)();
          }
          dismissEpoch.value += 1;
          runOnJS(dismissComplete)();
        });
      };
      if (gestureClosePending.value) {
        if (dismissTranslateY != null) startTranslateDismiss(true);
        else {
          const epoch = ++dismissEpoch.value;
          height.value = withSpring(0, SPRING, (finished) => {
            'worklet';
            if (finished && dismissEpoch.value === epoch && gestureClosePending.value) {
              gestureClosePending.value = false;
              runOnJS(dismiss)();
            }
          });
        }
      } else if (dismissTranslateY != null && dismissRequested != null) {
        if (dismissRequested) {
          dismissEpoch.value += 1;
          cancelAnimation(dismissY);
          dismissY.value = 0;
        } else startTranslateDismiss(false);
      }
    }
    if (snapChanged && !acceptedGesture && foreground && !gestureClosePending.value) {
      const nextIndex = Math.max(0, Math.min(index, detents.length - 1));
      height.value = withSpring(detents[nextIndex], { ...SPRING, velocity: 0 });
    }
  });
  return null;
}

/**
 * Apple-Maps-style pull-up glass sheet with two or more detents.
 *
 * Controlled: the parent owns `height` (a reanimated SharedValue) so it can
 * position floating chrome — the gathering-point carousel and the recenter
 * button — just above the sheet's live top edge, entirely on the UI thread.
 *
 * Gesture handoff (gesture-handler Pan running simultaneously with the list's
 * own scroll, arbitrated in one UI-thread worklet, Apple-Maps decision table):
 *
 *   finger ↑, below full           → sheet expands one step (content pinned)
 *   finger ↑, at full, list scrolled→ content keeps scrolling
 *   finger ↓, list not at top       → content scrolls (sheet frozen)
 *   finger ↓, list at top, ≥ mid    → sheet collapses one step
 *   finger ↓, list at top, at peek  → rubber-bands back
 *
 * The mode is decided once per gesture (start height + direction + scroll
 * offset) and held, so the sheet never jitters between resizing and scrolling.
 * Release settles via the pure sheetMath helpers, carrying the fling velocity.
 */
export default React.memo(function BottomSheet({
  height,
  detents,
  index,
  onIndexChange,
  bottomInset,
  header,
  onHeaderHeight,
  onDismiss,
  onSwipeBack,
  onDismissComplete,
  dismissRequested,
  dismissTranslateY,
  dismissDistance,
  dismissOnDownFromIndex,
  edgeToEdgeAtLast = true,
  contentTopPadding = 0,
  contentHorizontalPadding,
  fillContent = false,
  pinContentBelowHeader = false,
  scrollResetKey,
  onContentHeight,
  compactGrabberSpacing = false,
  hideHeaderOnScroll = false,
  useSwiftUIGlassSurface = false,
  background,
  children,
  testID,
}: {
  /** Live sheet height, owned by the parent (drives sheet + floating chrome). */
  height: SharedValue<number>;
  /** Ascending detent heights, e.g. [peek, mid, full] or [stage1, stage2]. */
  detents: number[];
  index: number;
  onIndexChange: (index: number) => void;
  bottomInset: number;
  /** Chrome pinned over the scroll content on a thin frosted veil (search row). */
  header?: React.ReactNode;
  /** Measured height of the pinned block (grabber + header) — size peek with it. */
  onHeaderHeight?: (h: number) => void;
  /** Close the sheet after a committed downward fling from this detent or above. */
  onDismiss?: () => void;
  onSwipeBack?: () => void;
  /** Called after a translateY-based exit is fully off-screen. */
  onDismissComplete?: () => void;
  /** Controlled visibility for translateY-based sheets. */
  dismissRequested?: boolean;
  /** Shared translateY used by fixed-size sheets during dismissal. */
  dismissTranslateY?: SharedValue<number>;
  /** Distance to move a fixed-size sheet below the viewport. */
  dismissDistance?: number;
  /** Detent index at which a downward drag may dismiss instead of snapping. */
  dismissOnDownFromIndex?: number;
  /** Keep the last detent flush with the screen edges (map sheet default). */
  edgeToEdgeAtLast?: boolean;
  /** Extra space between the pinned header and scroll content. */
  contentTopPadding?: number;
  contentHorizontalPadding?: number;
  fillContent?: boolean;
  pinContentBelowHeader?: boolean;
  scrollResetKey?: string;
  onContentHeight?: (height: number) => void;
  /** Tighten only the map sheet's grabber spacing without changing other sheets. */
  compactGrabberSpacing?: boolean;
  /** Hide the pinned header controls once full-detent content leaves the top. */
  hideHeaderOnScroll?: boolean;
  /** Use the native SwiftUI Liquid Glass surface for this sheet only. */
  useSwiftUIGlassSurface?: boolean;
  background?: React.ReactNode;
  children: React.ReactNode;
  testID?: string;
}) {
  const foreground = useVisibleUi();
  const safeArea = useSafeAreaInsets();
  const scrollRef = useAnimatedRef<RNScrollView>();
  // Live scroll offset, mirrored on the UI thread so the Pan worklet can decide
  // "is the list at the top?" without a JS round-trip.
  const scrollOffset = useSharedValue(0);
  const scrollHandler = useAnimatedScrollHandler((e) => {
    scrollOffset.value = e.contentOffset.y;
  });
  const canHideHeader = hideHeaderOnScroll && index === detents.length - 1;
  const [headerHidden, setHeaderHidden] = useState(false);
  useAnimatedReaction(
    () => canHideHeader && scrollOffset.value > TOP_EPS,
    (next, previous) => {
      if (next !== previous) runOnJS(setHeaderHidden)(next);
    },
    [canHideHeader],
  );
  const headerVisibilityStyle = useAnimatedStyle(() => ({
    opacity: canHideHeader && scrollOffset.value > TOP_EPS ? 0 : 1,
  }), [canHideHeader]);

  const controlSnapshot = useSharedValue<SheetControlSnapshot>({ foreground, detents, index, dismissRequested });
  const bottomInsetSV = useDerivedValue(() => bottomInset, [bottomInset]);
  const dismissIndexSV = useDerivedValue(() => dismissOnDownFromIndex ?? -1, [dismissOnDownFromIndex]);
  const edgeToEdgeAtLastSV = useDerivedValue(() => edgeToEdgeAtLast ? 1 : 0, [edgeToEdgeAtLast]);

  // Per-gesture state (worklet-owned; reset each onBegin, read through onEnd).
  const gStartH = useSharedValue(detents[index]);
  const gStartScroll = useSharedValue(0);
  const gMode = useSharedValue<number>(MODE_NONE);

  // Height of the pinned header block; the scroll content starts below it.
  const [headerH, setHeaderH] = useState(0);
  const headerHRef = useRef(0);
  const onHeaderHeightRef = useRef(onHeaderHeight);
  onHeaderHeightRef.current = onHeaderHeight;

  // JS settle reads latest detents / onIndexChange via refs so pan can stay
  // memoized (not recreated when parent passes a new detents array identity).
  const detentsRef = useRef(detents);
  detentsRef.current = detents;
  const onIndexChangeRef = useRef(onIndexChange);
  onIndexChangeRef.current = onIndexChange;
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;
  const onDismissCompleteRef = useRef(onDismissComplete);
  onDismissCompleteRef.current = onDismissComplete;
  const dismiss = useCallback(() => onDismissRef.current?.(), []);
  const dismissComplete = useCallback(() => onDismissCompleteRef.current?.(), []);
  const dismissTranslateYInternal = useSharedValue(0);
  const dismissY = dismissTranslateY ?? dismissTranslateYInternal;
  // Gesture intent survives cancelled visual motion while the app is inactive.
  const gestureClosePending = useSharedValue(false);
  const dismissEpoch = useSharedValue(0);
  const dismissDistanceSV = useDerivedValue(() => dismissDistance ?? 1000, [dismissDistance]);
  const motionOwner = useRef<SheetMotionOwner>({ input: null, replay: true, gestureTarget: null });
  useMountEffect(() => () => {
    const current = motionOwner.current.input;
    motionOwner.current.replay = true;
    dismissEpoch.value += 1;
    if (current) { cancelAnimation(current.height); cancelAnimation(current.dismissY); }
  });

  // Settle a released sheet-drag on the JS thread — reuses the unit-tested pure
  // helpers, then springs the shared height (carrying the fling velocity) and
  // reports the eager index. gh velocityY is px/s, down-positive; sheetMath
  // wants px/ms with the same sign, and the height grows as the finger rises.
  const settle = useCallback(
    (endH: number, velocityY: number) => {
      const d = detentsRef.current;
      const target = settleTarget({ vy: velocityY / 1000 }, endH, d);
      const owner = motionOwner.current;
      owner.gestureTarget = owner.input?.index === target ? null : { index: target, detentsKey: d.join(',') };
      height.value = withSpring(d[target], { ...SPRING, velocity: -velocityY });
      onIndexChangeRef.current(target);
    },
    [height],
  );

  const detentsKey = detents.join(',');
  const [motionInput, setMotionInput] = useState({ foreground, height, dismissY, dismissTranslateY,
    dismissRequested, detentsKey, index, generation: 0 });
  if (!Object.is(motionInput.foreground, foreground) || !Object.is(motionInput.height, height)
    || !Object.is(motionInput.dismissY, dismissY) || !Object.is(motionInput.dismissTranslateY, dismissTranslateY)
    || !Object.is(motionInput.dismissRequested, dismissRequested) || !Object.is(motionInput.detentsKey, detentsKey)
    || !Object.is(motionInput.index, index)) {
    setMotionInput({ foreground, height, dismissY, dismissTranslateY, dismissRequested, detentsKey, index,
      generation: motionInput.generation + 1 });
  }

  const pan = useMemo(() => {
    // Restores the latest controlled detent; also the recovery for a throwing callback.
    const restoreControlledDetent = () => {
      'worklet';
      const controls = controlSnapshot.value;
      if (gestureClosePending.value || controls.dismissRequested === false) return;
      const d = controls.detents;
      const target = d[Math.max(0, Math.min(controls.index, d.length - 1))];
      cancelAnimation(height);
      cancelAnimation(dismissY);
      dismissY.value = 0;
      gMode.value = MODE_NONE;
      height.value = controls.foreground
        ? withSpring(target, { ...SPRING, velocity: 0 })
        : target;
    };
    // scrollTo dispatches onScroll synchronously back into this runtime, so pin
    // only after the content actually drifted from where the drag started.
    const pinContent = () => {
      'worklet';
      if (Math.abs(scrollOffset.value - gStartScroll.value) > TOP_EPS) {
        scrollTo(scrollRef, 0, gStartScroll.value, false);
      }
    };
    return Gesture.Pan()
        .enabled(foreground)
        .activeOffsetY([-SHEET_ACTIVE_OFFSET_Y, SHEET_ACTIVE_OFFSET_Y])
        // Fail when horizontal wins so CoverFlow (activeOffsetX) owns left/right swipes.
        .failOffsetX([-SHEET_FAIL_OFFSET_X, SHEET_FAIL_OFFSET_X])
        // AnimatedRef isn't a plain React ref; GH only reads the handler tag off it.
        .simultaneousWithExternalGesture(scrollRef as unknown as React.RefObject<React.ComponentType>)
        .onBegin(guardGesture('sheet-begin', () => {
          'worklet';
          const controls = controlSnapshot.value;
          if (gestureClosePending.value || controls.dismissRequested === false) return;
          dismissEpoch.value += 1;
          cancelAnimation(height);
          if (dismissTranslateY != null) {
            cancelAnimation(dismissY);
            dismissY.value = 0;
          }
          gStartH.value = height.value;
          gMode.value = MODE_NONE;
        }, restoreControlledDetent))
        .onUpdate(guardGesture('sheet-update', (e: { translationY: number }) => {
          'worklet';
          const controls = controlSnapshot.value;
          if (gestureClosePending.value || controls.dismissRequested === false) return;
          const d = controls.detents;
          const last = d.length - 1;
          if (gMode.value === MODE_NONE) {
            if (Math.abs(e.translationY) < DECIDE_PX) return;
            const atFull = height.value >= d[last] - EPS;
            const goingDown = e.translationY > 0;
            // Apple-Maps decision table, content-first in BOTH directions:
            //  ↓ + list scrolled (any detent) → scroll the list (content priority)
            //  ↓ + list at top                → collapse the sheet one step
            //  ↑ + below full                 → expand the sheet one step
            //  ↑ + at full                    → scroll the list
            if (goingDown && scrollOffset.value > TOP_EPS) gMode.value = MODE_SCROLL;
            else if (goingDown) gMode.value = MODE_SHEET;
            else if (!atFull) gMode.value = MODE_SHEET;
            else gMode.value = MODE_SCROLL;
            gStartScroll.value = scrollOffset.value;
          }
          if (gMode.value === MODE_SHEET) {
            // Fixed-size sheets leave the detent height untouched while a
            // downward dismissal is being decided. Moving the whole panel
            // prevents the old height rubber-band from flashing a larger
            // sheet before it disappears.
            const dismissIndex = dismissIndexSV.value;
            const fixedDismissDrag = dismissTranslateY != null
              && dismissIndex >= 0
              && gStartH.value >= d[dismissIndex] - EPS
              && e.translationY > 0;
            if (fixedDismissDrag) {
              height.value = gStartH.value;
              dismissY.value = Math.min(dismissDistanceSV.value, e.translationY);
              pinContent();
              return;
            }
            if (dismissTranslateY != null) dismissY.value = 0;
            // Position-based: the sheet tracks the finger across the whole detent
            // range (rubber-banding only past the outer ends), so a long drag can
            // jump straight from peek to full instead of stopping one stage on.
            const lo = d[0] - 40;
            const hi = d[last] + 60;
            height.value = Math.max(lo, Math.min(hi, gStartH.value - e.translationY));
            // Hold the list still while the finger resizes the sheet, so a
            // simultaneous native scroll can't leak through. Not a reset-to-top:
            // it pins to wherever the drag started (≈0 whenever a sheet-drag is
            // possible), and only for the life of this gesture.
            pinContent();
          }
        }, restoreControlledDetent))
        .onEnd(guardGesture('sheet-end', (e: { translationY: number; velocityY: number }, success: boolean) => {
          'worklet';
          const controls = controlSnapshot.value;
          if (gestureClosePending.value || controls.dismissRequested === false) return;
          if (!success) {
            // OS interruption is not a released dismissal gesture.
            cancelAnimation(height);
            cancelAnimation(dismissY);
            height.value = gStartH.value;
            dismissY.value = 0;
            gMode.value = MODE_NONE;
            return;
          }
          if (gMode.value === MODE_SHEET) {
            const d = controls.detents;
            const dismissIndex = dismissIndexSV.value;
            const canDismiss = dismissIndex >= 0
              && dismissIndex < d.length
              && gStartH.value >= d[dismissIndex] - EPS
              && (e.translationY > DISMISS_TRAVEL || e.velocityY > DISMISS_VELOCITY);
            if (canDismiss && onSwipeBack) {
              height.value = withSpring(d[controls.index], SPRING);
              dismissY.value = withSpring(0, SPRING);
              runOnJS(onSwipeBack)();
            } else if (canDismiss) {
              gestureClosePending.value = true;
              const epoch = ++dismissEpoch.value;
              if (dismissTranslateY != null) {
                cancelAnimation(dismissY);
                dismissY.value = withTiming(
                  dismissDistanceSV.value,
                  { duration: 220 },
                  (finished) => {
                    'worklet';
                    if (finished && dismissEpoch.value === epoch && gestureClosePending.value) {
                      gestureClosePending.value = false;
                      runOnJS(dismiss)();
                      runOnJS(dismissComplete)();
                    }
                  },
                );
              } else {
                height.value = withSpring(0, SPRING, (finished) => {
                  'worklet';
                  if (finished && dismissEpoch.value === epoch && gestureClosePending.value) {
                    gestureClosePending.value = false;
                    runOnJS(dismiss)();
                  }
                });
              }
            } else {
              if (dismissTranslateY != null) {
                dismissY.value = withSpring(0, SPRING);
                runOnJS(settle)(gStartH.value - e.translationY, e.velocityY);
              } else {
                runOnJS(settle)(height.value, e.velocityY);
              }
            }
          }
          gMode.value = MODE_NONE;
        }, restoreControlledDetent))
        .onFinalize(guardGesture('sheet-finalize', (_e: unknown, success: boolean) => {
          'worklet';
          // onBegin also runs for taps and horizontal gestures. Those cancel
          // the in-flight spring but never reach onEnd when recognition fails.
          // Restore the latest controlled detent, not an intermediate height.
          if (!success) restoreControlledDetent();
        }, restoreControlledDetent));
  }, [
      foreground,
      controlSnapshot,
      height,
      settle,
      scrollRef,
      dismissIndexSV,
      gStartH,
      gMode,
      gStartScroll,
      scrollOffset,
      dismiss,
      dismissComplete,
      onSwipeBack,
      dismissDistanceSV,
      dismissTranslateY,
      dismissY,
      gestureClosePending,
      dismissEpoch,
    ],
  );

  // Apple-Maps stage morphing, all on the UI thread: peek floats above the
  // bottom edge, while every expanded stage reaches the phone edge. Top
  // corners stay rounded; expanded-stage bottom corners are square so no map
  // strip can show through below the sheet.
  const sheetStyle = useAnimatedStyle(() => {
    const h = height.value;
    const d = controlSnapshot.value.detents;
    const last = d.length - 1;
    // peek/mid share the same horizontal inset so sheet chrome (e.g. 成員/路線/工具
    // Segmented) does not appear to scale when moving between stage 1 and 2.
    // Full still goes edge-to-edge.
    const side = d.length <= 1
      ? (edgeToEdgeAtLastSV.value ? 0 : 10)
      : interpolate(
        h,
        d,
        d.map((_, i) => (edgeToEdgeAtLastSV.value && i === last ? 0 : 10)),
        Extrapolation.CLAMP,
      );
    const topRadius = MAP_SHEET_CORNER_RADIUS;
    // Only Peek is floating. Stage 1 and Stage 2 must meet the physical bottom
    // edge, so their bottom corners cannot expose the map through rounding.
    const bottomRadius = d.length <= 1
      ? (edgeToEdgeAtLastSV.value ? 0 : MAP_SHEET_CORNER_RADIUS)
      : interpolate(h, d, d.map((_, i) => (
        i === 0 ? MAP_SHEET_CORNER_RADIUS : 0
      )), Extrapolation.CLAMP);
    return {
      height: h,
      bottom: sheetBottomOffset(h, d, bottomInsetSV.value),
      left: side,
      right: side,
      borderTopLeftRadius: topRadius,
      borderTopRightRadius: topRadius,
      borderBottomLeftRadius: bottomRadius,
      borderBottomRightRadius: bottomRadius,
      transform: [{ translateY: dismissY.value }],
    };
  });

  // The SwiftUI rounded rectangle owns its own shape and does not inherit the
  // animated RN bottom-corner radius. Extend it below the expanded sheet so
  // its 44pt lower arc is clipped below the physical screen edge.
  const nativeSurfaceStyle = useAnimatedStyle(() => {
    const h = height.value;
    const d = controlSnapshot.value.detents;
    const surfaceBottomExtension = d.length <= 1
      ? 0
      : interpolate(
        h,
        d,
        d.map((_, i) => (i === 0 ? 0 : MAP_SHEET_CORNER_RADIUS)),
        Extrapolation.CLAMP,
      );
    return { bottom: -surfaceBottomExtension };
  });

  return (
    <>
    <SheetMotionCommit key={motionInput.generation} input={motionInput} owner={motionOwner} controlSnapshot={controlSnapshot} detents={detents}
      dismissDistance={dismissDistance ?? 1000} gestureClosePending={gestureClosePending} dismissEpoch={dismissEpoch}
      dismiss={dismiss} dismissComplete={dismissComplete} />
    <GestureDetector gesture={pan}>
      <Animated.View testID={testID} style={[styles.sheet, sheetStyle]}>
        {background ?? (useSwiftUIGlassSurface ? (
          <Animated.View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, nativeSurfaceStyle]}
          >
            <SwiftUIGlassSurface
              shape="roundedRectangle"
              cornerRadius={MAP_SHEET_CORNER_RADIUS}
              fallbackTintColor={Platform.OS === 'android' ? glass.sheetOpaque : undefined}
              style={StyleSheet.absoluteFill}
            />
          </Animated.View>
        ) : (
          <liquidGlass.GlassView
            // iOS uses the untinted system surface; Android keeps the opaque
            // fallback so map content never leaks through the sheet chrome.
            tintColor={Platform.OS === 'android' ? glass.sheetOpaque : undefined}
            style={StyleSheet.absoluteFill}
          />
        ))}
        <AnimatedScrollView
          ref={scrollRef}
          style={[styles.viewport, pinContentBelowHeader && { top: headerH }]}
          // Only enabled once truly resting at the last detent. The Pan
          // worklet already refuses to enter MODE_SCROLL below full (see the
          // decision table above), so this was previously dead protection —
          // except gesture-handler's native scroll recognizer still competes
          // for the touch whenever `scrollEnabled` is true, letting a hair of
          // real scroll leak through while a mid→full expand drag is being
          // pinned every frame. Gating on the *committed* index (not `>= 1`)
          // keeps the recognizer fully off until a brand-new gesture starts
          // at full, so content genuinely can't move mid-transition.
          scrollEnabled={index === detents.length - 1}
          onScroll={scrollHandler}
          onContentSizeChange={onContentHeight ? (_width, height) => onContentHeight(height) : undefined}
          scrollEventThrottle={16}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            flexGrow: fillContent ? 1 : undefined,
            paddingHorizontal: contentHorizontalPadding ?? (pinContentBelowHeader ? SHEET_CORNER_ACTION_INSET : 16),
            paddingBottom: Math.max(40, safeArea.bottom + 24),
            paddingTop: (pinContentBelowHeader ? 0 : headerH) + contentTopPadding,
          }}
        >
          {children}
        </AnimatedScrollView>
        {scrollResetKey != null ? <ResetSheetScroll key={scrollResetKey} reset={() => {
          scrollOffset.value = 0;
          scrollRef.current?.scrollTo({ y: 0, animated: false });
        }} /> : null}
        {/* Header stays transparent so the sheet uses one native material
            surface instead of stacking a second blur over the map. */}
        <View
          style={styles.headerBlock}
          onLayout={(e) => {
            const h = Math.round(e.nativeEvent.layout.height);
            if (h === headerHRef.current) return;
            headerHRef.current = h;
            setHeaderH(h);
            onHeaderHeightRef.current?.(h);
          }}
        >
          <View style={compactGrabberSpacing ? styles.grabZoneCompact : styles.grabZone}>
            <View style={styles.grabber} />
          </View>
          <Animated.View
            style={headerVisibilityStyle}
            pointerEvents={canHideHeader && headerHidden ? 'none' : 'auto'}
          >
            {header}
          </Animated.View>
        </View>
      </Animated.View>
    </GestureDetector>
    </>
  );
});

/**
 * The sheet's live gap to the screen bottom (peek floats high, full sits
 * flush) for a given height. A worklet-safe pure function so both the sheet's
 * own `useAnimatedStyle` and MapScreen's floating chrome can stack on the same
 * baseline as the sheet's top edge, all on the UI thread.
 */
export function sheetBottomOffset(
  h: number,
  detents: number[],
  bottomInset: number,
): number {
  'worklet';
  if (detents.length <= 1) return 0;
  return interpolate(
    h,
    detents,
    detents.map((_, index) => (index === 0 ? bottomInset + 19 : 0)),
    Extrapolation.CLAMP,
  );
}

const styles = StyleSheet.create({
  sheet: {
    position: 'absolute',
    zIndex: 60,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    // Apple-like separator gray (not transparent → material white halo).
    borderColor: glass.hairlineSoft,
  },
  viewport: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
  headerBlock: { position: 'absolute', top: 0, left: 0, right: 0 },
  // Tighter top so peek chrome sits closer to the sheet edge.
  grabZone: { height: MAP_SHEET_GRABBER_HEIGHT, alignItems: 'center', justifyContent: 'center' },
  grabZoneCompact: { height: MAP_SHEET_COMPACT_GRABBER_HEIGHT, alignItems: 'center', justifyContent: 'center' },
  grabber: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: glass.grabber,
  },
});
