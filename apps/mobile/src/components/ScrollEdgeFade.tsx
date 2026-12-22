import React, { useMemo, type ReactNode } from 'react';
import { StyleSheet, View, type LayoutChangeEvent, type ScrollViewProps, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { MaskedView } from '@expo/ui/community/masked-view';
import { LinearGradient } from 'expo-linear-gradient';
import { MAP_ISLAND_BODY_FADE_HEIGHT } from './mapSheetChrome';

const TOP_FADE_HEIGHT = 64;

type ScrollEdgeFadeProps = {
  scrollOffset: SharedValue<number>;
  /** With both sizes the bottom fade only appears while content remains below; without them it stays on. */
  contentHeight?: SharedValue<number>;
  viewportHeight?: SharedValue<number>;
  /** Replaces the full-viewport mask size, e.g. to follow a pane that opens over the viewport. */
  maskStyle?: React.ComponentProps<typeof Animated.View>['style'];
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
};

/** The pane scroll edge: the top fades in as the content scrolls away and the bottom fades while more remains. */
export function ScrollEdgeFade({ scrollOffset, contentHeight, viewportHeight, maskStyle, style, children }: ScrollEdgeFadeProps) {
  const topFade = useAnimatedStyle(() => {
    const progress = Math.min(1, Math.max(0, scrollOffset.get() / MAP_ISLAND_BODY_FADE_HEIGHT));
    return { height: TOP_FADE_HEIGHT * progress };
  });
  const bottomFade = useAnimatedStyle(() => {
    if (!contentHeight || !viewportHeight) return { height: MAP_ISLAND_BODY_FADE_HEIGHT };
    const remaining = contentHeight.get() - viewportHeight.get() - scrollOffset.get();
    return { height: MAP_ISLAND_BODY_FADE_HEIGHT * Math.min(1, Math.max(0, remaining / MAP_ISLAND_BODY_FADE_HEIGHT)) };
  });
  return <MaskedView style={[styles.viewport, style]} maskElement={
    <Animated.View pointerEvents="none" style={[styles.mask, maskStyle ?? styles.maskFill]}>
      <Animated.View style={[styles.fade, topFade]}>
        <LinearGradient colors={['#ffffff00', '#fff']} locations={[0, 1]} style={StyleSheet.absoluteFill} />
      </Animated.View>
      <View style={styles.opaque} />
      <Animated.View style={[styles.fade, bottomFade]}>
        <LinearGradient colors={['#fff', '#ffffff00']} locations={[0, 1]} style={StyleSheet.absoluteFill} />
      </Animated.View>
    </Animated.View>
  }>{children}</MaskedView>;
}

function useScrollEdgeFade() {
  const scrollOffset = useSharedValue(0);
  const contentHeight = useSharedValue(0);
  const viewportHeight = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler(event => { scrollOffset.set(event.contentOffset.y); });
  return useMemo(() => ({
    fade: { scrollOffset, contentHeight, viewportHeight },
    scrollProps: {
      onScroll,
      scrollEventThrottle: 16,
      onLayout: (event: LayoutChangeEvent) => { viewportHeight.set(event.nativeEvent.layout.height); },
      onContentSizeChange: (_width: number, height: number) => { contentHeight.set(height); },
    },
  }), [scrollOffset, contentHeight, viewportHeight, onScroll]);
}

/** A scroll view whose edges fade like the pane bodies; `style` sizes the faded viewport. */
export function EdgeFadeScrollView({ style, onLayout, onContentSizeChange, ...props }: Omit<ScrollViewProps, 'onScroll'>) {
  const edge = useScrollEdgeFade();
  return <ScrollEdgeFade {...edge.fade} style={style}>
    <Animated.ScrollView {...props} {...edge.scrollProps} style={styles.scroll}
      onLayout={event => { edge.scrollProps.onLayout(event); onLayout?.(event); }}
      onContentSizeChange={(width, height) => { edge.scrollProps.onContentSizeChange(width, height); onContentSizeChange?.(width, height); }} />
  </ScrollEdgeFade>;
}

const styles = StyleSheet.create({
  viewport: { flex: 1, minHeight: 0, overflow: 'hidden' },
  scroll: { flex: 1 },
  mask: { position: 'absolute', top: 0, left: 0, right: 0 },
  maskFill: { bottom: 0 },
  fade: { flexShrink: 1 },
  opaque: { flex: 1, backgroundColor: '#fff' },
});
