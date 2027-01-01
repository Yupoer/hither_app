import React from 'react';
import { StyleSheet, View } from 'react-native';
import Pressable from './MotionPressable';
import { Ionicons } from '@expo/vector-icons';
import { glass } from '../glass';
import { MAP_RECENTER_CAPSULE_WIDTH, MAP_RECENTER_DAY_ICONS } from './mapSheetChrome';
import { liquidGlass } from '../native';
import { useTheme } from '../state/PreferencesContext';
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
  const day = useTheme().themeName === 'day' && liquidGlass.isLiquidGlassAvailable();
  return (
    <View style={[styles.root, style]}>
      {surface ?? <SwiftUIGlassSurface shape="capsule" colorScheme={day ? 'light' : 'dark'} style={StyleSheet.absoluteFill} />}
      <Pressable
        style={styles.button}
        onPress={onFitAll}
        testID="map-fit-all"
        accessibilityRole="button"
        accessibilityLabel={fitAllLabel}
      >
        <Ionicons name="expand-outline" size={20} color={day ? MAP_RECENTER_DAY_ICONS.fit : glass.textPrimary} />
      </Pressable>
      <Pressable
        style={styles.button}
        onPress={onLocate}
        testID="map-locate-me"
        accessibilityRole="button"
        accessibilityLabel={locateLabel}
      >
        <Ionicons name="navigate" size={20} color={day ? MAP_RECENTER_DAY_ICONS.locate : glass.textPrimary} style={styles.locateIcon} />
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
  button: { width: 50, height: 48, alignItems: 'center', justifyContent: 'center' },
  locateIcon: { transform: [{ translateX: -1.5 }, { translateY: 2 }] },
});
