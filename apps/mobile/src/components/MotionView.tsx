import React from 'react';
import type { StyleProp, ViewProps, ViewStyle } from 'react-native';
import Animated, { LayoutAnimationConfig, useAnimatedStyle, withTiming } from 'react-native-reanimated';
import {
  motionDropIn,
  motionFadeIn,
  motionFadeOut,
  motionLayout,
  motionPopIn,
  motionRiseIn,
  motionStepBack,
  motionStepForward,
  motionTiming,
} from '../theme/motion';

const ENTERING = {
  fade: motionFadeIn,
  rise: motionRiseIn,
  drop: motionDropIn,
  pop: motionPopIn,
  forward: motionStepForward,
  back: motionStepBack,
};

export type MotionEnter = keyof typeof ENTERING;

/**
 * A View that animates its own mount, unmount and position changes.
 * `exit` keeps the unmounted view in its last frame while it fades, so use it
 * where nothing reflows into that frame or the following siblings set `layout`.
 */
export function MotionView({ enter, exit, layout, ...props }: ViewProps & {
  enter?: MotionEnter;
  exit?: 'fade';
  layout?: boolean;
}) {
  return (
    <Animated.View
      {...props}
      entering={enter ? ENTERING[enter] : undefined}
      exiting={exit ? motionFadeOut : undefined}
      layout={layout ? motionLayout : undefined}
    />
  );
}

/**
 * Children already present when this scope mounts appear without their
 * entering animation; children mounted later still animate.
 */
export function SkipInitialEntering({ children }: { children: React.ReactNode }) {
  return <LayoutAnimationConfig skipEntering>{children}</LayoutAnimationConfig>;
}

/** Restores entering animations for a subtree inside {@link SkipInitialEntering}. */
export function AllowInitialEntering({ children }: { children: React.ReactNode }) {
  return <LayoutAnimationConfig skipEntering={false}>{children}</LayoutAnimationConfig>;
}

/** A progress fill whose width eases to `fraction` (0–1) of its container. */
export function MotionFill({ fraction, style }: { fraction: number; style?: StyleProp<ViewStyle> }) {
  const percent = Math.min(1, Math.max(0, fraction)) * 100;
  const fill = useAnimatedStyle(() => ({ width: withTiming(`${percent}%`, motionTiming) }));
  return <Animated.View style={[style, fill]} />;
}
