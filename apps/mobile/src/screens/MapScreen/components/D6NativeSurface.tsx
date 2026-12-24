import React from 'react';
import { StyleSheet, processColor } from 'react-native';
import { D6_SURFACE_BORDER_COLOR, D6_SURFACE_COLORS, D6_SURFACE_SOLID_COLOR } from '../../../components/mapSheetChrome';
import { liquidGlass } from '../../../native';
import { NativeD6SurfaceView } from '../../../native/d6Pane';

const CLEAR = ['transparent', 'transparent'] as const;

/** The same untinted system glass as SwiftUIGlassSurface, drawn by UIKit so it can resize with a pane on every frame. */
export function D6NativeSurface({ radius, thick = false, outlined = true, testID }: {
  radius: number;
  thick?: boolean;
  outlined?: boolean;
  testID?: string;
}) {
  if (!NativeD6SurfaceView) return null;
  const glass = liquidGlass.isLiquidGlassAvailable();
  return <NativeD6SurfaceView testID={testID} pointerEvents="none" style={StyleSheet.absoluteFill}
    colors={(glass ? CLEAR : D6_SURFACE_COLORS[thick ? 'thick' : 'thin']).map(processColor)} cornerRadius={radius}
    borderWidth={outlined && !glass ? StyleSheet.hairlineWidth : 0} borderColor={D6_SURFACE_BORDER_COLOR}
    solidColor={D6_SURFACE_SOLID_COLOR} blurIntensity={thick ? 72 : 48} />;
}
