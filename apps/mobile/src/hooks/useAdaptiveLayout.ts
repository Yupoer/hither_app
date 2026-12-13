import { useContext, useMemo } from 'react';
import { useWindowDimensions } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import {
  computeAdaptiveLayout,
  type AdaptiveInsets,
  type AdaptiveLayout,
} from '../utils/adaptiveLayout';

const ZERO_INSETS: AdaptiveInsets = { top: 0, right: 0, bottom: 0, left: 0 };

export function useAdaptiveLayout(dockClosedHeight?: number): AdaptiveLayout {
  const { width, height } = useWindowDimensions();
  const { top, right, bottom, left } = useContext(SafeAreaInsetsContext) ?? ZERO_INSETS;
  return useMemo(
    () => computeAdaptiveLayout({
      width,
      height,
      insets: { top, right, bottom, left },
      dockClosedHeight,
    }),
    [width, height, top, right, bottom, left, dockClosedHeight],
  );
}
