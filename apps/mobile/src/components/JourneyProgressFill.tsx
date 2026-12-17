import React, { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Canvas, Picture, Skia, type SkPicture } from '@shopify/react-native-skia';
import { type SharedValue, useAnimatedReaction, useFrameCallback, useReducedMotion,
  useSharedValue, withTiming } from 'react-native-reanimated';
import { useMountEffect } from '../hooks/useMountEffect';
import { useForegroundUi } from '../state/foregroundUi';
import { optionalVisualsAllowed } from '../state/runtimePowerState';
import { energyObservability } from '../state/energyObservability';
import {
  JOURNEY_FILL_MAX_FPS, JOURNEY_FILL_RISE_MS, JOURNEY_FILL_SHADES, drawJourneyBubbles,
  fillLiquidOutlinePath, nextLiquidSurge,
} from '../utils/journeyFill';

/**
 * Progress liquid for the 前往中 button: a calm double-wave liquid meniscus
 * carrying the 1:1 gathering-card charging particles from left to right. Motion
 * stops (leaving a still liquid) under Reduce Motion, Low Power Mode, thermal
 * pressure or in background.
 */
function JourneyProgressFill({ fill, color, running, lowPowerMode, thermalState }: {
  /** 0–1 share of the button that is filled. */
  fill: SharedValue<number>;
  color: string;
  running: boolean;
  lowPowerMode?: boolean | null;
  thermalState?: string | null;
}) {
  const foreground = useForegroundUi();
  const reducedMotion = useReducedMotion();
  const moving = running && foreground && !reducedMotion
    && optionalVisualsAllowed({ thermalState: thermalState ?? null, lowPowerMode: lowPowerMode ?? null });
  const [size, setSize] = useState({ width: 0, height: 0 });
  return (
    <View testID="journey-progress-fill" pointerEvents="none" accessibilityElementsHidden
      style={styles.fill} onLayout={({ nativeEvent: { layout: { width, height } } }) =>
        setSize(current => current.width === width && current.height === height ? current : { width, height })}>
      {size.width > 0 && size.height > 0
        ? <LiquidCanvas key={moving ? 'moving' : 'still'} {...size} fill={fill} color={color} moving={moving} />
        : null}
    </View>
  );
}

function LiquidCanvas({ width, height, fill, color, moving }: {
  width: number;
  height: number;
  fill: SharedValue<number>;
  color: string;
  moving: boolean;
}) {
  const clock = useSharedValue(0);
  const elapsed = useSharedValue(0);
  const lastFill = useSharedValue(fill.value);
  const surge = useSharedValue(0);
  const bubbleOpacity = useSharedValue(0);
  const frame = useFrameCallback(({ timeSincePreviousFrame }) => {
    if (timeSincePreviousFrame == null) {
      elapsed.value = 0;
      lastFill.value = fill.value;
      return;
    }
    elapsed.value += timeSincePreviousFrame;
    if (elapsed.value + 0.5 < 1000 / JOURNEY_FILL_MAX_FPS) return;
    const dt = Math.min(64, elapsed.value);
    clock.value += dt;
    const currentFill = fill.value;
    const deltaFill = currentFill - lastFill.value;
    lastFill.value = currentFill;
    surge.value = nextLiquidSurge(surge.value, deltaFill, dt);
    elapsed.value = 0;
  }, false);
  useMountEffect(() => {
    if (!moving) return undefined;
    frame.setActive(true);
    bubbleOpacity.set(withTiming(1, { duration: JOURNEY_FILL_RISE_MS }));
    const unmountWorkload = energyObservability.mountWorkload({ starfieldCanvasCount: 1, animatedCanvasCount: 1 });
    return () => { frame.setActive(false); unmountWorkload(); };
  });
  const lastBubbleOpacity = useSharedValue(-1);
  const recorder = useMemo(() => Skia.PictureRecorder(), []);
  const backLiquid = useMemo(() => Skia.Path.Make(), []);
  const liquid = useMemo(() => Skia.Path.Make(), []);
  const liquidPaints = useMemo(() => {
    const base = Skia.Color(color);
    const back = Skia.Paint();
    back.setAntiAlias(true);
    back.setColor(base);
    back.setAlphaf(0.42);
    const front = Skia.Paint();
    front.setAntiAlias(true);
    front.setColor(base);
    return { back, front };
  }, [color]);
  const bubblePaints = useMemo(() => {
    const white = Skia.Color('#fff');
    const make = (alpha: number) => {
      const paint = Skia.Paint();
      paint.setAntiAlias(true);
      paint.setColor(white);
      paint.setAlphaf(alpha);
      return paint;
    };
    return {
      glow: JOURNEY_FILL_SHADES.map(shade => make(shade * 0.16)),
      core: JOURNEY_FILL_SHADES.map(shade => make(shade)),
    };
  }, []);
  const initialPicture = useMemo(() => {
    recorder.beginRecording();
    return recorder.finishRecordingAsPicture();
  }, [recorder]);
  const picture = useSharedValue(initialPicture);
  const retiredPicture = useSharedValue<SkPicture | null>(null);
  useAnimatedReaction(() => clock.value + fill.value * 1e-6 + bubbleOpacity.value * 1e-9 + surge.value * 1e-12, () => {
    const time = clock.value;
    const ratio = fill.value;
    const flow = surge.value;
    fillLiquidOutlinePath(backLiquid, time, ratio, width, height, flow, 1);
    fillLiquidOutlinePath(liquid, time, ratio, width, height, flow, 0);
    const canvas = recorder.beginRecording();
    canvas.drawPath(backLiquid, liquidPaints.back);
    canvas.drawPath(liquid, liquidPaints.front);
    if (moving) {
      const alpha = bubbleOpacity.value;
      if (alpha > 0) {
        if (alpha !== lastBubbleOpacity.value) {
          lastBubbleOpacity.value = alpha;
          for (let i = 0; i < JOURNEY_FILL_SHADES.length; i += 1) {
            const shade = JOURNEY_FILL_SHADES[i]!;
            bubblePaints.glow[i]!.setAlphaf(shade * 0.16 * alpha);
            bubblePaints.core[i]!.setAlphaf(shade * alpha);
          }
        }
        drawJourneyBubbles(canvas, bubblePaints.glow, bubblePaints.core, time, ratio * width, height, width);
      }
    }
    const next = recorder.finishRecordingAsPicture();
    const prev = picture.value;
    picture.set(next);
    const retired = retiredPicture.value;
    retiredPicture.set(prev);
    retired?.dispose?.();
  });
  return (
    <Canvas style={StyleSheet.absoluteFill}>
      <Picture picture={picture} />
    </Canvas>
  );
}

const styles = StyleSheet.create({
  fill: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
});

export default React.memo(JourneyProgressFill);
