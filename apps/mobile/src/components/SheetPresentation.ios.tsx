import React from 'react';
import { Modal, Platform, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { BottomSheet, ConcentricRectangle, EdgeCornerStyle, Group, Host, RNHostView, ZStack } from '@expo/ui/swift-ui';
import {
  interactiveDismissDisabled,
  onAppear,
  presentationBackground,
  presentationBackgroundInteraction,
  presentationDetents,
  presentationDragIndicator,
  foregroundStyle,
  ignoreSafeArea,
  type PresentationDetent,
  type ShapeStyle,
} from '@expo/ui/swift-ui/modifiers';
import {
  D6_SURFACE_SOLID_COLOR,
  MAP_FLOATING_EDGE_INSET,
  MAP_SHEET_CORNER_RADIUS,
} from './mapSheetChrome';
import SwiftUIGlassSurface from './SwiftUIGlassSurface';
import { useMountEffect } from '../hooks/useMountEffect';
import { computeAdaptiveLayout, MODAL_SUPPORTED_ORIENTATIONS } from '../utils/adaptiveLayout';
import type { SheetDetent, SheetPresentationProps } from './SheetPresentation';

export const PRESENTED_SHEET_CONTENT_TOP = 16;

const SUPPORTED_ORIENTATIONS = [...MODAL_SUPPORTED_ORIENTATIONS];
const DIALOG_GLASS_TINT = 'rgba(28, 38, 36, 0.32)';
const DIALOG_SPRING = { damping: 24, stiffness: 320, mass: 0.85 } as const;
const DIALOG_EXIT_MS = 180;

function resolveWideDialogHeight(detent: SheetDetent | undefined, maxHeight: number): number {
  if (detent == null) return maxHeight;
  if (detent === 'medium') return Math.min(maxHeight, Math.round(maxHeight * 0.72));
  if ('height' in detent) return Math.min(maxHeight, Math.max(280, detent.height));
  return Math.min(maxHeight, Math.max(320, Math.round(maxHeight * Math.min(1, detent.fraction))));
}

function WideDialogMotion({
  visible,
  reducedMotion,
  progress,
}: {
  visible: boolean;
  reducedMotion: boolean;
  progress: SharedValue<number>;
}) {
  useMountEffect(() => {
    if (reducedMotion) {
      progress.set(visible ? 1 : 0);
      return;
    }
    if (visible) {
      progress.set(0);
      progress.set(withSpring(1, DIALOG_SPRING));
    } else {
      progress.set(withTiming(0, { duration: DIALOG_EXIT_MS, easing: Easing.out(Easing.cubic) }));
    }
  });
  return null;
}

/**
 * On iOS 26, omitting `presentationCornerRadius` lets the system floating sheet stay concentric with the physical
 * display bezel on every iPhone model; all four corners follow that native concentric container.
 */
const SHEET_CORNERS = {
  topLeadingCorner: EdgeCornerStyle.concentric(),
  topTrailingCorner: EdgeCornerStyle.concentric(),
  bottomLeadingCorner: EdgeCornerStyle.concentric(),
  bottomTrailingCorner: EdgeCornerStyle.concentric(),
};

const SYSTEM_MATERIAL: ShapeStyle = { type: 'material', material: 'thin' };

const DEFAULT_DETENTS: readonly SheetDetent[] = [{ fraction: 0.84 }];

export default function SheetPresentation({
  visible,
  onClose,
  onDismiss,
  onOpenComplete,
  testID,
  detents = DEFAULT_DETENTS,
  selection,
  onSelectionChange,
  backgroundColor = D6_SURFACE_SOLID_COLOR,
  useSystemBackground = false,
  surfaceTint,
  allowBackgroundInteraction = false,
  dismissDisabled = false,
  dragIndicator,
  wideWidth,
  wideHeight,
  wideFlushContent = false,
  children,
}: SheetPresentationProps) {
  const { width, height } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const progress = useSharedValue(visible ? 1 : 0);
  const cardMotionStyle = useAnimatedStyle(() => {
    const value = progress.get();
    return {
      opacity: Math.min(1, value),
      transform: [{ scale: reducedMotion ? 1 : 0.94 + 0.06 * value }],
    };
  });
  const layout = computeAdaptiveLayout({ width, height });

  if (layout.wide) {
    const dialogWidth = Math.min(Math.max(240, width - 32), wideWidth ?? layout.dialogWidth);
    const derivedHeight = resolveWideDialogHeight(selection ?? detents?.[0], layout.dialogMaxHeight);
    const dialogHeight = Math.min(layout.dialogMaxHeight, Math.max(280, wideHeight ?? derivedHeight));
    const requestClose = dismissDisabled ? undefined : onClose;
    const cardBackground = useSystemBackground ? undefined : backgroundColor;
    return (
      <Modal
        transparent
        visible={visible}
        animationType="fade"
        supportedOrientations={SUPPORTED_ORIENTATIONS}
        onShow={onOpenComplete}
        onDismiss={onDismiss}
        onRequestClose={requestClose}
      >
        <WideDialogMotion key={String(visible)} visible={visible} reducedMotion={reducedMotion} progress={progress} />
        <GestureHandlerRootView style={styles.dialogGestureRoot}>
          <View style={styles.dialogLayer}>
            <Pressable
              testID={testID ? `${testID}-backdrop` : 'sheet-dialog-backdrop'}
              style={StyleSheet.absoluteFill}
              onPress={requestClose}
              accessible={false}
            />
            <Animated.View
              testID={testID}
              style={[
                styles.dialogCard,
                {
                  width: dialogWidth,
                  height: dialogHeight,
                  maxHeight: layout.dialogMaxHeight,
                },
                cardBackground != null && { backgroundColor: cardBackground },
                cardMotionStyle,
              ]}
            >
              {useSystemBackground ? (
                <>
                  <SwiftUIGlassSurface
                    shape="roundedRectangle"
                    cornerRadius={MAP_SHEET_CORNER_RADIUS}
                    fallbackTintColor={D6_SURFACE_SOLID_COLOR}
                    style={StyleSheet.absoluteFill}
                  />
                  <View
                    pointerEvents="none"
                    style={[
                      StyleSheet.absoluteFill,
                      { backgroundColor: surfaceTint?.[0] ?? DIALOG_GLASS_TINT },
                    ]}
                  />
                </>
              ) : null}
              <View style={[styles.dialogContent, wideFlushContent && styles.dialogContentFlush]}>
                {children}
              </View>
            </Animated.View>
          </View>
        </GestureHandlerRootView>
      </Modal>
    );
  }

  const usesSystemInsets = Number.parseInt(String(Platform.Version), 10) >= 26;
  const indicator = dragIndicator ?? (dismissDisabled && detents.length === 1 ? 'hidden' : 'visible');
  const hideIndicatorInset = usesSystemInsets && indicator === 'hidden';
  const surfaceLayers: ShapeStyle[] = useSystemBackground
    ? [SYSTEM_MATERIAL, ...(surfaceTint ? [{ type: 'linearGradient' as const, colors: [...surfaceTint], startPoint: { x: 0.5, y: 0 }, endPoint: { x: 0.5, y: 1 } }] : [])]
    : [backgroundColor];

  function handleSelectionChange(detent: PresentationDetent) {
    if (detent !== 'large') onSelectionChange?.(detent);
  }

  return (
    <Host style={styles.anchor} pointerEvents="box-none" colorScheme="dark">
      <BottomSheet
        testID={testID ? `${testID}-presentation` : undefined}
        isPresented={visible}
        onIsPresentedChange={presented => { if (!presented && visible && !dismissDisabled) onClose(); }}
        onDismiss={onDismiss}
      >
        <Group modifiers={[
          presentationDetents([...detents], { selection, onSelectionChange: onSelectionChange ? handleSelectionChange : undefined }),
          presentationDragIndicator(indicator),
          presentationBackground('transparent'),
          presentationBackgroundInteraction(allowBackgroundInteraction ? 'enabled' : 'disabled'),
          interactiveDismissDisabled(dismissDisabled),
          ...(onOpenComplete ? [onAppear(onOpenComplete)] : []),
        ]}>
          <ZStack modifiers={hideIndicatorInset ? [ignoreSafeArea({ edges: 'bottom' })] : undefined}>
          {usesSystemInsets ? surfaceLayers.map((style, index) => (
            <ConcentricRectangle key={index} corners={SHEET_CORNERS} modifiers={[foregroundStyle(style), ignoreSafeArea({ edges: 'bottom' })]} />
          )) : null}
          <RNHostView matchContents={false}>
            <GestureHandlerRootView style={[styles.root, !usesSystemInsets && styles.inset]}>
              <View testID={testID} style={[
                styles.content,
                usesSystemInsets ? styles.systemContent : [styles.insetSurface, { backgroundColor }],
                hideIndicatorInset && styles.noIndicatorContent,
              ]}>
                {children}
              </View>
            </GestureHandlerRootView>
          </RNHostView>
          </ZStack>
        </Group>
      </BottomSheet>
    </Host>
  );
}

const styles = StyleSheet.create({
  anchor: { position: 'absolute', width: 1, height: 1 },
  root: { flex: 1 },
  inset: { paddingHorizontal: MAP_FLOATING_EDGE_INSET, paddingBottom: 8 },
  content: { flex: 1, paddingTop: PRESENTED_SHEET_CONTENT_TOP },
  systemContent: { paddingBottom: 8 },
  noIndicatorContent: { paddingTop: 0, paddingBottom: 0 },
  insetSurface: {
    borderRadius: MAP_SHEET_CORNER_RADIUS,
    overflow: 'hidden',
  },
  dialogGestureRoot: { flex: 1 },
  dialogLayer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#00000070',
  },
  dialogCard: {
    borderRadius: MAP_SHEET_CORNER_RADIUS,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.22)',
  },
  dialogContent: {
    flex: 1,
    paddingTop: PRESENTED_SHEET_CONTENT_TOP,
    paddingBottom: 8,
  },
  dialogContentFlush: {
    paddingTop: 0,
    paddingBottom: 0,
  },
});
