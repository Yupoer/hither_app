import React, { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Canvas, Group, notifyChange, Path, Skia } from '@shopify/react-native-skia';
import { makeMutable, type SharedValue, useAnimatedReaction, useFrameCallback, useReducedMotion,
  useSharedValue, withTiming } from 'react-native-reanimated';
import { useMountEffect } from '../hooks/useMountEffect';
import { useForegroundUi } from '../state/foregroundUi';
import { optionalVisualsAllowed } from '../state/runtimePowerState';
import { energyObservability } from '../state/energyObservability';
import {
  JOURNEY_FILL_MAX_FPS, JOURNEY_FILL_RISE_MS, JOURNEY_FILL_SHADES, journeyBubblesAt, liquidFillOutline,
} from '../utils/journeyFill';

/**
 * Progress liquid for the 前往中 button: the filled part ends in a moving wave
 * and carries charging bubbles from left to right. Motion stops (leaving a still
 * liquid) under Reduce Motion, Low Power Mode, thermal pressure or in background.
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
  const bubbleOpacity = useSharedValue(0);
  const frame = useFrameCallback(({ timeSincePreviousFrame }) => {
    if (timeSincePreviousFrame == null) {
      elapsed.value = 0;
      return;
    }
    elapsed.value += timeSincePreviousFrame;
    if (elapsed.value + 0.5 < 1000 / JOURNEY_FILL_MAX_FPS) return;
    clock.value += Math.min(64, elapsed.value);
    elapsed.value = 0;
  }, false);
  useMountEffect(() => {
    if (!moving) return undefined;
    frame.setActive(true);
    bubbleOpacity.set(withTiming(1, { duration: JOURNEY_FILL_RISE_MS }));
    const unmountWorkload = energyObservability.mountWorkload({ starfieldCanvasCount: 1, animatedCanvasCount: 1 });
    return () => { frame.setActive(false); unmountWorkload(); };
  });
  const liquid = useMemo(() => makeMutable(Skia.Path.Make()), []);
  const layers = useMemo(() => Array.from({ length: JOURNEY_FILL_SHADES.length * 2 }, () => makeMutable(Skia.Path.Make())), []);
  useAnimatedReaction(() => liquidFillOutline(clock.value, fill.value, width, height), points => {
    liquid.value.rewind();
    liquid.value.moveTo(points[0], points[1]);
    for (let index = 2; index < points.length; index += 2) liquid.value.lineTo(points[index], points[index + 1]);
    liquid.value.close();
    // Reanimated ignores reassigning the same path, so the Canvas needs an explicit redraw signal.
    notifyChange(liquid);
  });
  useAnimatedReaction(() => moving ? journeyBubblesAt(clock.value, fill.value * width, height) : [], bubbles => {
    const count = JOURNEY_FILL_SHADES.length;
    for (const layer of layers) layer.value.rewind();
    for (const { x, y, radius, shade } of bubbles) {
      layers[shade].value.addCircle(x, y, radius * 1.65);
      layers[shade + count].value.addCircle(x, y, radius);
    }
    for (const layer of layers) notifyChange(layer);
  });
  return (
    <Canvas style={StyleSheet.absoluteFill}>
      <Path path={liquid} color={color} />
      <Group opacity={bubbleOpacity}>
        {JOURNEY_FILL_SHADES.map((opacity, index) => <Path key={index}
          path={layers[index]} color="#fff" opacity={opacity * 0.18} />)}
        {JOURNEY_FILL_SHADES.map((opacity, index) => <Path key={index + JOURNEY_FILL_SHADES.length}
          path={layers[index + JOURNEY_FILL_SHADES.length]} color="#fff" opacity={opacity} />)}
      </Group>
    </Canvas>
  );
}

const styles = StyleSheet.create({
  fill: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
});

export default React.memo(JourneyProgressFill);
