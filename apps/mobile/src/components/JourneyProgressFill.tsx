import React, { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Canvas, Group, Path, Skia, type SkPath } from '@shopify/react-native-skia';
import { type DerivedValue, type SharedValue, useDerivedValue, useFrameCallback, useReducedMotion,
  useSharedValue, withTiming } from 'react-native-reanimated';
import { useMountEffect } from '../hooks/useMountEffect';
import { useForegroundUi } from '../state/foregroundUi';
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
    && lowPowerMode !== true && (thermalState == null || thermalState === 'nominal');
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
  const liquidBuffer = useMemo(() => Skia.Path.Make(), []);
  const bubbleBuffers = useMemo(() => Array.from({ length: JOURNEY_FILL_SHADES.length * 2 }, () => Skia.Path.Make()), []);
  const liquid = useDerivedValue(() => {
    liquidBuffer.rewind();
    const points = liquidFillOutline(clock.value, fill.value, width, height);
    liquidBuffer.moveTo(points[0], points[1]);
    for (let index = 2; index < points.length; index += 2) liquidBuffer.lineTo(points[index], points[index + 1]);
    liquidBuffer.close();
    return liquidBuffer.copy();
  });
  const bubbles = useDerivedValue(() => {
    const count = JOURNEY_FILL_SHADES.length;
    for (const path of bubbleBuffers) path.rewind();
    if (moving) {
      for (const bubble of journeyBubblesAt(clock.value, fill.value * width, height)) {
        bubbleBuffers[bubble.shade].addCircle(bubble.x, bubble.y, bubble.radius * 1.65);
        bubbleBuffers[bubble.shade + count].addCircle(bubble.x, bubble.y, bubble.radius);
      }
    }
    return bubbleBuffers.slice();
  });
  return (
    <Canvas style={StyleSheet.absoluteFill}>
      <Path path={liquid} color={color} />
      <Group opacity={bubbleOpacity}>
        {JOURNEY_FILL_SHADES.map((opacity, index) => <BubbleLayer key={index}
          index={index} opacity={opacity * 0.18} paths={bubbles} />)}
        {JOURNEY_FILL_SHADES.map((opacity, index) => <BubbleLayer key={index + JOURNEY_FILL_SHADES.length}
          index={index + JOURNEY_FILL_SHADES.length} opacity={opacity} paths={bubbles} />)}
      </Group>
    </Canvas>
  );
}

function BubbleLayer({ paths, index, opacity }: { paths: DerivedValue<SkPath[]>; index: number; opacity: number }) {
  const path = useDerivedValue(() => paths.value[index].copy());
  return <Path path={path} color="#fff" opacity={opacity} />;
}

const styles = StyleSheet.create({
  fill: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
});

export default React.memo(JourneyProgressFill);
