import React from 'react';
import { StyleSheet, View } from 'react-native';
import Pressable from './MotionPressable';
import { Ionicons } from '@expo/vector-icons';
import { glass } from '../glass';
import { MAP_RECENTER_CAPSULE_WIDTH } from './mapSheetChrome';
import type { MapRecenterControlProps } from './MapRecenterControl';
import SwiftUIGlassSurface from './SwiftUIGlassSurface';

export default function MapRecenterControl({
  onFitAll,
  onLocate,
  fitAllLabel,
  locateLabel,
  style,
  surface,
}: MapRecenterControlProps) {
  return (
    <View style={[styles.root, surface == null && styles.border, style]}>
      {surface ?? <SwiftUIGlassSurface shape="capsule" style={StyleSheet.absoluteFill} />}
      <Pressable
        style={styles.button}
        onPress={onFitAll}
        testID="map-fit-all"
        accessibilityRole="button"
        accessibilityLabel={fitAllLabel}
      >
        <Ionicons name="expand-outline" size={20} color={glass.textPrimary} />
      </Pressable>
      <View style={styles.divider} />
      <Pressable
        style={styles.button}
        onPress={onLocate}
        testID="map-locate-me"
        accessibilityRole="button"
        accessibilityLabel={locateLabel}
      >
        <Ionicons name="navigate" size={20} color={glass.textPrimary} style={styles.locateIcon} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    width: MAP_RECENTER_CAPSULE_WIDTH,
    height: 96,
    borderRadius: MAP_RECENTER_CAPSULE_WIDTH / 2,
    overflow: 'hidden',
  },
  border: { borderWidth: StyleSheet.hairlineWidth, borderColor: glass.hairlineSoft },
  button: { width: 50, height: 47, alignItems: 'center', justifyContent: 'center' },
  locateIcon: { transform: [{ translateX: -1.5 }, { translateY: 2 }] },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: glass.hairlineStrong },
});
