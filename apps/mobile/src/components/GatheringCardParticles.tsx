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
  GATHERING_PARTICLE_MAX_FPS, GATHERING_PARTICLE_RISE_MS, GATHERING_PARTICLE_SETTLE_MS,
  GATHERING_PARTICLE_SHADES, gatheringParticlesAt,
} from '../utils/gatheringCardParticles';

function GatheringCardParticles({
  running, visible = true, lowPowerMode, thermalState,
}: {
  running: boolean;
  visible?: boolean;
  lowPowerMode?: boolean | null;
  thermalState?: string | null;
}) {
  const foreground = useForegroundUi();
  const reducedMotion = useReducedMotion();
  const allowsMotion = visible && foreground && !reducedMotion
    && optionalVisualsAllowed({ thermalState: thermalState ?? null, lowPowerMode: lowPowerMode ?? null });
  const [settled, setSettled] = useState(true);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const moving = allowsMotion && running;
  const drawing = allowsMotion && (moving || !settled);
  const blend = useSharedValue(0);
  const clock = useSharedValue(0);
  const frameElapsed = useSharedValue(0);
  const frame = useFrameCallback(({ timeSincePreviousFrame }) => {
    if (timeSincePreviousFrame == null) {
      frameElapsed.value = 0;
      return;
    }
    frameElapsed.value += timeSincePreviousFrame;
    if (frameElapsed.value + 0.5 < 1000 / GATHERING_PARTICLE_MAX_FPS) return;
    clock.value += Math.min(64, frameElapsed.value);
    frameElapsed.value = 0;
  }, false);
  return (
    <View testID="gathering-card-particles" pointerEvents="none" accessibilityElementsHidden
      style={styles.fill} onLayout={({ nativeEvent: { layout: { width, height } } }) =>
        setSize(current => current.width === width && current.height === height ? current : { width, height })}>
      <ParticleMotion key={moving ? 'move' : allowsMotion ? 'settle' : 'idle'}
        moving={moving} allowsMotion={allowsMotion} blend={blend} settle={setSettled} />
      {drawing && size.width > 0 && size.height > 0
        ? <ParticleCanvas {...size} frame={frame} time={clock} blend={blend} />
        : null}
    </View>
  );
}

function ParticleMotion({ moving, allowsMotion, blend, settle }: {
  moving: boolean;
  allowsMotion: boolean;
  blend: SharedValue<number>;
  settle: (value: boolean) => void;
}) {
  useMountEffect(() => {
    if (!allowsMotion) {
      blend.set(0);
      settle(true);
    } else if (moving) {
      settle(false);
      blend.set(withTiming(1, { duration: GATHERING_PARTICLE_RISE_MS }));
    } else {
      blend.set(withTiming(0, { duration: GATHERING_PARTICLE_SETTLE_MS }));
      const timer = setTimeout(() => settle(true), GATHERING_PARTICLE_SETTLE_MS);
      return () => clearTimeout(timer);
    }
  });
  return null;
}

function ParticleCanvas({ width, height, frame, time, blend }: {
  width: number;
  height: number;
  frame: ReturnType<typeof useFrameCallback>;
  time: SharedValue<number>;
  blend: SharedValue<number>;
}) {
  useMountEffect(() => {
    time.set(0);
    frame.setActive(true);
    const unmountWorkload = energyObservability.mountWorkload({ starfieldCanvasCount: 1, animatedCanvasCount: 1 });
    return () => { frame.setActive(false); unmountWorkload(); };
  });
  const layers = useMemo(() => Array.from({ length: GATHERING_PARTICLE_SHADES.length * 2 }, () => makeMutable(Skia.Path.Make())), []);
  useAnimatedReaction(() => gatheringParticlesAt(time.value, width, height), particles => {
    const count = GATHERING_PARTICLE_SHADES.length;
    for (const layer of layers) layer.value.rewind();
    for (const { x, y, radius, shade } of particles) {
      layers[shade].value.addCircle(x, y, radius * 1.65);
      layers[shade + count].value.addCircle(x, y, radius);
    }
    // Reanimated ignores reassigning the same path, so the Canvas needs an explicit redraw signal.
    for (const layer of layers) notifyChange(layer);
  });
  return (
    <Canvas style={StyleSheet.absoluteFill}>
      <Group opacity={blend}>
        {GATHERING_PARTICLE_SHADES.map((opacity, index) => <Path key={index}
          path={layers[index]} color="#fff" opacity={opacity * 0.16} />)}
        {GATHERING_PARTICLE_SHADES.map((opacity, index) => <Path key={index + GATHERING_PARTICLE_SHADES.length}
          path={layers[index + GATHERING_PARTICLE_SHADES.length]} color="#fff" opacity={opacity} />)}
      </Group>
    </Canvas>
  );
}

const styles = StyleSheet.create({
  fill: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
});

export default React.memo(GatheringCardParticles);
