import {
  Easing,
  FadeIn,
  FadeInDown,
  FadeInLeft,
  FadeInRight,
  FadeInUp,
  FadeOut,
  LinearTransition,
  ReduceMotion,
  withTiming,
} from 'react-native-reanimated';

/** Durations in milliseconds. */
export const MOTION_MS = { exit: 160, enter: 220, swap: 260 } as const;

/** iOS-style decelerating curve: fast start, long settle, no overshoot. */
export const MOTION_EASE_OUT = Easing.bezier(0.2, 0.9, 0.25, 1);

const RISE_PT = 8;
const SLIDE_PT = 16;

export const motionFadeIn = FadeIn.duration(MOTION_MS.enter).easing(MOTION_EASE_OUT).reduceMotion(ReduceMotion.System);
export const motionFadeOut = FadeOut.duration(MOTION_MS.exit).easing(MOTION_EASE_OUT).reduceMotion(ReduceMotion.System);

/** Fade in while rising a few points; for inline messages and revealed form sections. */
export const motionRiseIn = FadeInUp.duration(MOTION_MS.enter).easing(MOTION_EASE_OUT)
  .withInitialValues({ transform: [{ translateY: RISE_PT }] }).reduceMotion(ReduceMotion.System);

/** Fade in while dropping a few points; for banners that hang from the top edge. */
export const motionDropIn = FadeInDown.duration(MOTION_MS.enter).easing(MOTION_EASE_OUT)
  .withInitialValues({ transform: [{ translateY: -RISE_PT }] }).reduceMotion(ReduceMotion.System);

const POP_MS = 180;
const POP_SCALE = 0.85;

/** Fade in from slightly smaller, without overshoot; for small badges. */
export function motionPopIn() {
  'worklet';
  const timing = { duration: POP_MS, easing: MOTION_EASE_OUT, reduceMotion: ReduceMotion.System };
  return {
    initialValues: { opacity: 0, transform: [{ scale: POP_SCALE }] },
    animations: { opacity: withTiming(1, timing), transform: [{ scale: withTiming(1, timing) }] },
  };
}

/** Content replacing a previous step, entering from the reading direction. */
export const motionStepForward = FadeInRight.duration(MOTION_MS.swap).easing(MOTION_EASE_OUT)
  .withInitialValues({ transform: [{ translateX: SLIDE_PT }] }).reduceMotion(ReduceMotion.System);
export const motionStepBack = FadeInLeft.duration(MOTION_MS.swap).easing(MOTION_EASE_OUT)
  .withInitialValues({ transform: [{ translateX: -SLIDE_PT }] }).reduceMotion(ReduceMotion.System);

/** Siblings sliding into the space left by an inserted or removed row. */
export const motionLayout = LinearTransition.duration(MOTION_MS.enter).easing(MOTION_EASE_OUT).reduceMotion(ReduceMotion.System);

export const motionTiming = { duration: MOTION_MS.enter, easing: MOTION_EASE_OUT, reduceMotion: ReduceMotion.System } as const;
