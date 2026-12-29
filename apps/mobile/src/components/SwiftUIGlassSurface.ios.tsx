import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Host, Spacer, VStack } from '@expo/ui/swift-ui';
import { frame, glassEffect } from '@expo/ui/swift-ui/modifiers';
import { liquidGlass } from '../native';
import { useReduceTransparency } from '../hooks/useReduceTransparency';
import { D6_SURFACE_SOLID_COLOR, D6_SURFACE_SOLID_COLOR_LIGHT } from './mapSheetChrome';

export type SwiftUIGlassShape = 'circle' | 'capsule' | 'roundedRectangle';

export type SwiftUIGlassSurfaceProps = {
  style?: StyleProp<ViewStyle>;
  shape?: SwiftUIGlassShape;
  cornerRadius?: number;
  /** Existing fallback tint used only when the OS has no Liquid Glass. */
  fallbackTintColor?: string;
  colorScheme?: 'light' | 'dark';
  children?: React.ReactNode;
};

/**
 * Background-only SwiftUI Liquid Glass surface. Every glass background uses this one, so they share one material;
 * D6NativeSurface repeats the same settings in UIKit for panes that resize under a finger.
 *
 * Foreground RN children remain siblings of this Host, so neither SwiftUI
 * material opacity nor native vibrancy can dim text/icons. Each instance owns
 * one glass shape; callers that need multiple nearby shapes should provide a
 * single native container instead of stacking surfaces.
 */
export default function SwiftUIGlassSurface({
  style,
  shape = 'roundedRectangle',
  cornerRadius = 24,
  fallbackTintColor,
  colorScheme = 'dark',
  children,
}: SwiftUIGlassSurfaceProps) {
  const reduceTransparency = useReduceTransparency();
  if (!liquidGlass.isLiquidGlassAvailable()) {
    return (
      <liquidGlass.GlassView
        tintColor={fallbackTintColor}
        style={[shape === 'roundedRectangle' && { borderRadius: cornerRadius }, style]}
        pointerEvents="box-none"
      >
        {children}
      </liquidGlass.GlassView>
    );
  }

  if (reduceTransparency) {
    return (
      <View style={style} pointerEvents="box-none">
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, {
          borderRadius: shape === 'roundedRectangle' ? cornerRadius : 999, backgroundColor: colorScheme === 'light' ? D6_SURFACE_SOLID_COLOR_LIGHT : D6_SURFACE_SOLID_COLOR,
        }]} />
        {children}
      </View>
    );
  }

  const glassShape = shape === 'roundedRectangle'
    ? { shape, cornerRadius }
    : { shape };

  return (
    <View style={style} pointerEvents="box-none">
      <Host
        matchContents={false}
        ignoreSafeArea="all"
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
        colorScheme={colorScheme}
      >
        <VStack
          spacing={0}
          modifiers={[
            frame({ minWidth: 0, maxWidth: Infinity, minHeight: 0, maxHeight: Infinity }),
            glassEffect({
              glass: { variant: 'regular', interactive: false },
              ...glassShape,
            }),
          ]}
        >
          <Spacer />
        </VStack>
      </Host>
      {children}
    </View>
  );
}
