import React from 'react';
import { type StyleProp, type ViewStyle } from 'react-native';
import { liquidGlass } from '../native';
import type { SwiftUIGlassShape } from './SwiftUIGlassSurface.ios';

export type { SwiftUIGlassSurfaceProps } from './SwiftUIGlassSurface.ios';

type Props = {
  style?: StyleProp<ViewStyle>;
  shape?: SwiftUIGlassShape;
  cornerRadius?: number;
  fallbackTintColor?: string;
  colorScheme?: 'light' | 'dark';
  children?: React.ReactNode;
};

/** Non-iOS fallback; the platform-specific iOS file renders SwiftUI glass. */
export default function SwiftUIGlassSurface({
  style,
  shape = 'roundedRectangle',
  cornerRadius = 24,
  fallbackTintColor,
  children,
}: Props) {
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
