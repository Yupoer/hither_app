import React from 'react';
import { Modal, Pressable, StyleSheet, View, useWindowDimensions, type DimensionValue } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { D6_SURFACE_SOLID_COLOR, MAP_FLOATING_EDGE_INSET, MAP_SHEET_CORNER_RADIUS } from './mapSheetChrome';
import { computeAdaptiveLayout, MODAL_SUPPORTED_ORIENTATIONS } from '../utils/adaptiveLayout';

const SUPPORTED_ORIENTATIONS = [...MODAL_SUPPORTED_ORIENTATIONS];

export const PRESENTED_SHEET_CONTENT_TOP = 0;

function resolveWideDialogHeight(detent: SheetDetent | undefined, maxHeight: number): number {
  if (detent == null) return maxHeight;
  if (detent === 'medium') return Math.min(maxHeight, Math.round(maxHeight * 0.72));
  if ('height' in detent) return Math.min(maxHeight, Math.max(280, detent.height));
  return Math.min(maxHeight, Math.max(320, Math.round(maxHeight * Math.min(1, detent.fraction))));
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
  children,
}: SheetPresentationProps) {
  const { width, height: windowHeight } = useWindowDimensions();
  const layout = computeAdaptiveLayout({ width, height: windowHeight });
  const requestClose = dismissDisabled ? undefined : onClose;

  if (layout.wide) {
    const dialogHeight = resolveWideDialogHeight(selection, layout.dialogMaxHeight);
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
        <GestureHandlerRootView style={styles.dialogGestureRoot}>
          <View style={styles.dialogLayer}>
            <Pressable
              testID={testID ? `${testID}-backdrop` : 'sheet-dialog-backdrop'}
              style={StyleSheet.absoluteFill}
              onPress={requestClose}
              accessible={false}
            />
            <View
              testID={testID}
              style={[
                styles.dialogCard,
                {
                  width: layout.dialogWidth,
                  height: dialogHeight,
                  maxHeight: layout.dialogMaxHeight,
                  backgroundColor: dialogBackground,
                },
              ]}
            >
              {children}
            </View>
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
