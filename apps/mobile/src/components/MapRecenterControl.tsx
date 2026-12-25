import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Pressable from './MotionPressable';
import { glass } from '../glass';
import { MAP_RECENTER_CAPSULE_WIDTH } from './mapSheetChrome';
import SwiftUIGlassSurface from './SwiftUIGlassSurface';
import { Ionicons } from '@expo/vector-icons';

export type MapRecenterControlProps = {
  onFitAll: () => void;
  onLocate: () => void;
  fitAllLabel: string;
  locateLabel: string;
  style?: StyleProp<ViewStyle>;
  /** Replaces the default glass so the capsule can share its host chrome's surface. */
  surface?: React.ReactNode;
};

/** Android/older-runtime fallback for the native vertical glass control. */
const MapRecenterControl = React.memo(function MapRecenterControl({
  onFitAll,
  onLocate,
  fitAllLabel,
  locateLabel,
  style,
  surface,
}: MapRecenterControlProps) {
  return (
    <View style={[styles.root, style]}>
      {surface ?? <SwiftUIGlassSurface
        shape="capsule"
        fallbackTintColor={glass.pill}
        style={StyleSheet.absoluteFill}
      />}
      <Pressable
        style={styles.button}
        onPress={onFitAll}
        testID="map-fit-all"
        accessibilityRole="button"
        accessibilityLabel={fitAllLabel}
      >
        <Ionicons name="expand-outline" size={20} color={glass.textPrimary} />
      </Pressable>
      <Pressable
        style={styles.button}
        onPress={onLocate}
        testID="map-locate-me"
        accessibilityRole="button"
        accessibilityLabel={locateLabel}
      >
        <Ionicons name="navigate" size={20} color={glass.textPrimary} />
      </Pressable>
    </View>
  );
});

export default MapRecenterControl;

const styles = StyleSheet.create({
  root: {
    width: MAP_RECENTER_CAPSULE_WIDTH,
    height: 96,
    borderRadius: MAP_RECENTER_CAPSULE_WIDTH / 2,
    overflow: 'hidden',
  },
  button: { width: 50, height: 48, alignItems: 'center', justifyContent: 'center' },
});
