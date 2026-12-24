import React from 'react';
import { Modal, Pressable, StyleSheet, View, useWindowDimensions, type DimensionValue } from 'react-native';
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
import { D6_SURFACE_SOLID_COLOR, MAP_FLOATING_EDGE_INSET, MAP_SHEET_CORNER_RADIUS } from './mapSheetChrome';
import { useMountEffect } from '../hooks/useMountEffect';
import { computeAdaptiveLayout, MODAL_SUPPORTED_ORIENTATIONS } from '../utils/adaptiveLayout';

const SUPPORTED_ORIENTATIONS = [...MODAL_SUPPORTED_ORIENTATIONS];
const DIALOG_SPRING = { damping: 24, stiffness: 320, mass: 0.85 } as const;
const DIALOG_EXIT_MS = 180;

export const PRESENTED_SHEET_CONTENT_TOP = 0;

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

export type SheetDetent = 'medium' | { fraction: number } | { height: number };

export type SheetPresentationProps = {
  visible: boolean;
  onClose: () => void;
  onDismiss?: () => void;
  onOpenComplete?: () => void;
  testID?: string;
  detents?: readonly SheetDetent[];
  selection?: SheetDetent;
  onSelectionChange?: (detent: SheetDetent) => void;
  backgroundColor?: string;
  useSystemBackground?: boolean;
  /** Gradient drawn over the system material on iOS 26. */
  surfaceTint?: readonly string[];
  allowBackgroundInteraction?: boolean;
  dismissDisabled?: boolean;
  dragIndicator?: 'visible' | 'hidden';
  /** Lets content run under the bottom safe area to the sheet's own edge; the content then keeps its last row clear of it. */
  contentToBottomEdge?: boolean;
  wideWidth?: number;
  wideHeight?: number;
  wideFlushContent?: boolean;
  children: React.ReactNode;
};

export default function SheetPresentation({
  visible,
  onClose,
  onDismiss,
  onOpenComplete,
  testID,
  detents,
  selection = detents?.[0],
  backgroundColor = D6_SURFACE_SOLID_COLOR,
  useSystemBackground = false,
  dismissDisabled,
  wideWidth,
  wideHeight,
  children,
}: SheetPresentationProps) {
  const { width, height: windowHeight } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const progress = useSharedValue(visible ? 1 : 0);
  const cardMotionStyle = useAnimatedStyle(() => {
    const value = progress.get();
    return {
      opacity: Math.min(1, value),
      transform: [{ scale: reducedMotion ? 1 : 0.94 + 0.06 * value }],
    };
  });
  const layout = computeAdaptiveLayout({ width, height: windowHeight });
  const requestClose = dismissDisabled ? undefined : onClose;

  if (layout.wide) {
    const dialogWidth = Math.min(Math.max(240, width - 32), wideWidth ?? layout.dialogWidth);
    const derivedHeight = resolveWideDialogHeight(selection, layout.dialogMaxHeight);
    const dialogHeight = Math.min(layout.dialogMaxHeight, Math.max(280, wideHeight ?? derivedHeight));
    const dialogBackground = useSystemBackground && backgroundColor === 'transparent'
      ? D6_SURFACE_SOLID_COLOR
      : backgroundColor;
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
                  backgroundColor: dialogBackground,
                },
                cardMotionStyle,
              ]}
            >
              {children}
            </Animated.View>
          </View>
        </GestureHandlerRootView>
      </Modal>
    );
  }

  const height: DimensionValue = selection == null || selection === 'medium' ? '50%'
    : 'height' in selection ? selection.height : `${selection.fraction * 100}%`;

  return (
    <Modal
      transparent
      visible={visible}
      animationType="slide"
      supportedOrientations={SUPPORTED_ORIENTATIONS}
      onShow={onOpenComplete}
      onDismiss={onDismiss}
      onRequestClose={requestClose}
    >
      <View style={styles.layer}>
        <Pressable style={StyleSheet.absoluteFill} onPress={requestClose} accessible={false} />
        <View testID={testID} style={[styles.sheet, { backgroundColor, height }]}>
          {children}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  layer: {
    flex: 1,
    justifyContent: 'flex-end',
    padding: MAP_FLOATING_EDGE_INSET,
    backgroundColor: '#00000055',
  },
  sheet: { borderRadius: MAP_SHEET_CORNER_RADIUS, overflow: 'hidden' },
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
});
