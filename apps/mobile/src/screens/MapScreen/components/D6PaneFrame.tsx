import React, { createContext, memo, useContext, useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, View, processColor } from 'react-native';
import Animated, { useAnimatedRef, useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { NativeD6PaneView, NativeD6SlotView, NativeD6SurfaceView } from '../../../native/d6Pane';
import { D6_SURFACE_COLORS, D6_SURFACE_BORDER_COLOR, D6_SURFACE_SOLID_COLOR, MAP_FLOATING_GRABBER_HEIGHT } from '../../../components/mapSheetChrome';
import { ScrollEdgeFade } from '../../../components/ScrollEdgeFade';
import { useVisibleUi } from '../../../state/foregroundUi';
import type { useD6PaneDrag } from './useD6PaneDrag';
import { GestureDetector } from 'react-native-gesture-handler';
import { D6PaneScrollContext } from './D6PaneScrollView';
import { D6PaneInteractionContext } from './D6PaneInteraction';

type Props = {
  panel: ReturnType<typeof useD6PaneDrag>;
  direction: 1 | -1;
  cornerRadius: number;
  style: React.ComponentProps<typeof Animated.View>['style'];
  surface: ReactNode;
  header?: ReactNode;
  body: ReactNode;
  grabber: ReactNode;
  footer?: ReactNode;
  open: boolean;
  grabberHeight?: number;
};

type SlotContent = Pick<Props, 'header' | 'body' | 'footer'>;
type ShellProps = Omit<Props, keyof SlotContent> & { hasHeader: boolean; hasBody: boolean; hasFooter: boolean };

/**
 * Header, body and footer change with every distance, ETA or member update. They reach the frame through context so
 * the frame and its gesture detectors, which push their gesture config to native on every render, stay untouched.
 */
const SlotContext = createContext<SlotContent>({ body: null });
function Slot({ name }: { name: keyof SlotContent }) {
  return useContext(SlotContext)[name] ?? null;
}
const HEADER_SLOT = <Slot name="header" />;
const BODY_SLOT = <Slot name="body" />;
const FOOTER_SLOT = <Slot name="footer" />;

export function D6PaneFrame({ header, body, footer, ...shell }: Props) {
  const slots = useMemo(() => ({ header, body, footer }), [header, body, footer]);
  return <SlotContext.Provider value={slots}>
    <D6PaneShell {...shell} hasHeader={Boolean(header)} hasBody={body != null} hasFooter={Boolean(footer)} />
  </SlotContext.Provider>;
}

const D6PaneShell = memo(function D6PaneShell({ panel, direction, cornerRadius, style, surface, hasHeader, hasBody, grabber, hasFooter, open,
  grabberHeight = MAP_FLOATING_GRABBER_HEIGHT }: ShellProps) {
  const { nativeRef, full, closed, layoutHeight, animatedStyle } = panel;
  const visible = useVisibleUi();
  const [overlay, setOverlay] = useState<ReactNode>(null);
  const overlayRef = useAnimatedRef<View>();
  const bodyRef = useAnimatedRef<View>();
  // Rows build their drag geometry from the viewport, so opening or closing the pane must not hand them a new one.
  const viewport = useMemo(() => ({ ref: bodyRef, height: panel.height, closed }), [bodyRef, panel.height, closed]);
  const interaction = useMemo(() => ({ owner: panel.owner, paneGesture: panel.contentGesture,
    scrollGesture: panel.scrollGesture, overlayRef, setOverlay, open: open && visible,
    viewport, reportContent: panel.onContentHeight }),
  [panel.owner, panel.contentGesture, panel.scrollGesture, overlayRef, viewport, open, visible, panel.onContentHeight]);
  const { scrollGesture, scrollRef, scrollHandler, scrollContent, scrollViewport, scrollOffset, onContentHeight } = panel;
  const scroll = useMemo(() => ({ scrollGesture, scrollRef, scrollHandler, scrollContent, scrollViewport, scrollOffset, onContentHeight }),
    [scrollGesture, scrollRef, scrollHandler, scrollContent, scrollViewport, scrollOffset, onContentHeight]);
  const draggableHeader = hasHeader ? <GestureDetector gesture={panel.headerGesture}><View collapsable={false}>{HEADER_SLOT}</View></GestureDetector> : null;
  const draggableFooter = hasFooter ? <GestureDetector gesture={panel.footerGesture}><View collapsable={false} style={styles.footer}>{FOOTER_SLOT}</View></GestureDetector> : null;
  const content = <GestureDetector gesture={panel.contentGesture}>
    <View collapsable={false} style={styles.viewport}>{BODY_SLOT}</View>
  </GestureDetector>;
  const paneContent = <D6PaneScrollContext.Provider value={scroll}>
    {direction === -1 && hasBody
      ? <TeamBodyFade height={panel.height} closed={closed} scrollOffset={panel.scrollOffset}>{content}</TeamBodyFade>
      : content}
  </D6PaneScrollContext.Provider>;
  const overlayLayer = <Animated.View ref={overlayRef} collapsable={false} pointerEvents="none" style={styles.overlay}>
    {open && visible ? overlay : null}
  </Animated.View>;
  if (!NativeD6PaneView || !NativeD6SlotView || !NativeD6SurfaceView) return <D6PaneInteractionContext.Provider value={interaction}>
    <Animated.View pointerEvents="box-none" style={[style, styles.clipped, animatedStyle]}>
      {surface}
      {direction === 1 ? draggableHeader : grabber}
      <View ref={bodyRef} collapsable={false} pointerEvents={open ? 'auto' : 'none'} accessibilityElementsHidden={!open} style={styles.viewport}>{paneContent}</View>
      {direction === 1 ? grabber : draggableFooter}
    </Animated.View>
    {overlayLayer}
  </D6PaneInteractionContext.Provider>;
  const fixedHeight = closed - grabberHeight;
  return <D6PaneInteractionContext.Provider value={interaction}>
    <NativeD6PaneView ref={nativeRef} pointerEvents="box-none" style={[style, { height: full }]}
      closedHeight={closed} referenceHeight={layoutHeight}
      grabberHeight={grabberHeight} direction={direction} cornerRadius={cornerRadius}
      contentVisible={hasBody}>
      {surface ? <NativeD6SurfaceView testID="d6-native-surface" pointerEvents="none" style={StyleSheet.absoluteFill}
        colors={D6_SURFACE_COLORS.thin.map(processColor)} cornerRadius={cornerRadius}
        borderWidth={StyleSheet.hairlineWidth} borderColor={D6_SURFACE_BORDER_COLOR} solidColor={D6_SURFACE_SOLID_COLOR}
        blurIntensity={48} /> : null}
      {hasHeader ? <NativeD6SlotView testID="d6-native-header" style={styles.slot}>{draggableHeader}</NativeD6SlotView> : null}
      <NativeD6SlotView testID="d6-native-body" pointerEvents={open ? 'auto' : 'none'} accessibilityElementsHidden={!open}
        style={[styles.slot, { top: direction === 1 ? fixedHeight : grabberHeight,
          height: Math.max(0, layoutHeight - closed), overflow: 'hidden' }]}>
        <View ref={bodyRef} collapsable={false} style={StyleSheet.absoluteFill}>{paneContent}</View>
      </NativeD6SlotView>
      <NativeD6SlotView testID="d6-native-grabber" style={[styles.slot, {
        top: direction === 1 ? full - grabberHeight : 0, height: grabberHeight,
      }]}>{grabber}</NativeD6SlotView>
      {hasFooter ? <NativeD6SlotView testID="d6-native-footer" style={[styles.slot, { top: full - fixedHeight, height: fixedHeight }]}>{draggableFooter}</NativeD6SlotView> : null}
    </NativeD6PaneView>
    {overlayLayer}
  </D6PaneInteractionContext.Provider>;
});

function TeamBodyFade({ height, closed, scrollOffset, children }: {
  height: SharedValue<number>;
  closed: number;
  scrollOffset: SharedValue<number>;
  children: ReactNode;
}) {
  const visibleMask = useAnimatedStyle(() => ({ height: Math.max(0, height.get() - closed) }));
  return <ScrollEdgeFade scrollOffset={scrollOffset} maskStyle={visibleMask}>{children}</ScrollEdgeFade>;
}

const styles = StyleSheet.create({
  slot: { position: 'absolute', left: 0, right: 0 },
  viewport: { flex: 1, minHeight: 0, overflow: 'hidden' },
  clipped: { overflow: 'hidden' },
  footer: { flexShrink: 0 },
  overlay: { ...StyleSheet.absoluteFill, zIndex: 100 },
});
