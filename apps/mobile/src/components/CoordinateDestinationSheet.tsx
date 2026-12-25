import { APP_TEXT_SIZE } from '../theme/typeScale';
import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Modal, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { AppText as Text, AppTextInput as TextInput } from './AppText';
import Pressable from './MotionPressable';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import SheetHeaderAction from './SheetHeaderAction';
import SheetPresentation, { PRESENTED_SHEET_CONTENT_TOP } from './SheetPresentation';
import { MAP_SHEET_CORNER_RADIUS, SHEET_CORNER_ACTION_INSET, sheetCornerHeaderInset } from './mapSheetChrome';
import SwiftUIGlassSurface from './SwiftUIGlassSurface';
import { useTheme } from '../state/PreferencesContext';
import { useTranslation } from '../i18n';
import { glass } from '../glass';
import { radius, spacing, type Palette } from '../theme';
import type { Coordinates } from '../types';
import {
  validateCoordinateDestination,
  type CoordinateDestinationInput,
  type CoordinateValidationError,
} from '../utils/coordinateDestination';
import { MotionView } from './MotionView';

export type { CoordinateDestinationInput, CoordinateValidationError };
export { validateCoordinateDestination };

const COORDINATE_DETENTS = [{ fraction: 0.64 }] as const;

export interface CoordinateDestinationSheetProps {
  visible: boolean;
  initialCoordinates?: Coordinates;
  onClose: () => void;
  onSubmit: (input: CoordinateDestinationInput) => Promise<void>;
}

/**
 * Shared confirmation sheet for long-press map picks and manual lat/lng entry.
 * Both paths end at the same `onSubmit` → `addDestination` caller.
 */
export default React.memo(function CoordinateDestinationSheet({
  visible,
  initialCoordinates,
  onClose,
  onSubmit,
}: CoordinateDestinationSheetProps) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const { t } = useTranslation();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [title, setTitle] = useState('');
  const [latText, setLatText] = useState(visible && initialCoordinates != null ? String(initialCoordinates.latitude) : '');
  const [lngText, setLngText] = useState(visible && initialCoordinates != null ? String(initialCoordinates.longitude) : '');
  const [error, setError] = useState<CoordinateValidationError | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [formIdentity, setFormIdentity] = useState({ visible, initialCoordinates });
  if (!Object.is(formIdentity.visible, visible) || !Object.is(formIdentity.initialCoordinates, initialCoordinates)) {
    setFormIdentity({ visible, initialCoordinates });
    if (visible) {
      setTitle('');
      setLatText(initialCoordinates != null ? String(initialCoordinates.latitude) : '');
      setLngText(initialCoordinates != null ? String(initialCoordinates.longitude) : '');
      setError(null);
      setSubmitting(false);
    }
  }

  async function handleSubmit() {
    if (submitting) return;
    const result = validateCoordinateDestination(title, latText, lngText);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await onSubmit(result.input);
      onClose();
    } catch {
      // Keep fields; caller surfaces map.setFailedTitle when needed.
    } finally {
      setSubmitting(false);
    }
  }

  const errorMessage =
    error === 'empty_title'
      ? t('coord.emptyTitle')
      : error === 'invalid_coords'
        ? t('coord.invalidCoords')
        : null;

  const form = (
    <>
      <View style={styles.header}>
        <Text style={styles.heading}>{t('coord.title')}</Text>
        <SheetHeaderAction action="close" accessibilityLabel={t('common.cancel')} testID="coordinate-cancel"
          onPress={onClose} disabled={submitting} />
      </View>

      <Text style={styles.label}>{t('coord.nameLabel')}</Text>
      <TextInput
        style={styles.input}
        value={title}
        onChangeText={setTitle}
        placeholder={t('coord.namePlaceholder')}
        placeholderTextColor={glass.textTertiary}
        keyboardAppearance="dark"
        accessibilityLabel={t('coord.nameLabel')}
        testID="coordinate-name"
        editable={!submitting}
      />

      <Text style={styles.label}>{t('coord.latLabel')}</Text>
      <TextInput
        style={styles.input}
        value={latText}
        onChangeText={setLatText}
        placeholder="25.0339"
        placeholderTextColor={glass.textTertiary}
        keyboardAppearance="dark"
        keyboardType="numbers-and-punctuation"
        accessibilityLabel={t('coord.latLabel')}
        testID="coordinate-latitude"
        editable={!submitting}
      />

      <Text style={styles.label}>{t('coord.lngLabel')}</Text>
      <TextInput
        style={styles.input}
        value={lngText}
        onChangeText={setLngText}
        placeholder="121.5645"
        placeholderTextColor={glass.textTertiary}
        keyboardAppearance="dark"
        keyboardType="numbers-and-punctuation"
        accessibilityLabel={t('coord.lngLabel')}
        testID="coordinate-longitude"
        editable={!submitting}
      />

      {errorMessage ? (
        <MotionView key={errorMessage} enter="rise">
          <Text style={styles.error} accessibilityLiveRegion="polite">
            {errorMessage}
          </Text>
        </MotionView>
      ) : null}

      <View style={styles.actions}>
        <Pressable
          onPress={() => void handleSubmit()}
          testID="coordinate-submit"
          style={[styles.submitBtn, submitting && styles.submitDisabled]}
          disabled={submitting}
          accessibilityRole="button"
          accessibilityState={{ disabled: submitting }}
        >
          {submitting ? (
            <ActivityIndicator accessibilityRole="progressbar" color="#fff" />
          ) : (
            <Text style={styles.submitText}>{t('coord.submit')}</Text>
          )}
        </Pressable>
      </View>
    </>
  );

  if (Platform.OS === 'ios') {
    return (
      <SheetPresentation
        visible={visible}
        onClose={onClose}
        dismissDisabled={submitting}
        detents={COORDINATE_DETENTS}
        backgroundColor={glass.overlay}
      >
        <ScrollView
          style={styles.nativeScroll}
          contentContainerStyle={styles.nativeForm}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
        >
          {form}
        </ScrollView>
      </SheetPresentation>
    );
  }

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={onClose}
    >
      <View style={styles.flex}>
        <Pressable style={styles.backdrop} onPress={onClose} />
        <View
          style={[
            styles.sheet,
            { paddingBottom: insets.bottom + spacing.lg },
          ]}
        >
          <SwiftUIGlassSurface cornerRadius={0} fallbackTintColor={glass.overlay} style={StyleSheet.absoluteFill} />
          {form}
        </View>
      </View>
    </Modal>
  );
});

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    flex: { flex: 1, justifyContent: 'flex-end' },
    nativeScroll: { flex: 1 },
    nativeForm: {
      padding: SHEET_CORNER_ACTION_INSET,
      gap: spacing.sm,
    },
    backdrop: {
      position: 'absolute',
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      backgroundColor: glass.scrim,
    },
    sheet: {
      overflow: 'hidden',
      borderTopLeftRadius: MAP_SHEET_CORNER_RADIUS,
      borderTopRightRadius: MAP_SHEET_CORNER_RADIUS,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderColor: glass.hairlineSoft,
      paddingHorizontal: SHEET_CORNER_ACTION_INSET,
      paddingTop: SHEET_CORNER_ACTION_INSET,
      gap: spacing.sm,
    },
    header: { flexDirection: 'row', alignItems: 'flex-start', gap: 12,
      ...sheetCornerHeaderInset(PRESENTED_SHEET_CONTENT_TOP + SHEET_CORNER_ACTION_INSET, SHEET_CORNER_ACTION_INSET) },
    heading: {
      flex: 1,
      paddingVertical: 12,
      color: '#fff',
      fontSize: APP_TEXT_SIZE.body,
      fontWeight: '700',
      marginBottom: spacing.sm,
    },
    label: { color: glass.textSecondary, fontSize: APP_TEXT_SIZE.caption, fontWeight: '600' },
    input: {
      backgroundColor: glass.fillStrong,
      borderRadius: radius.md,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: glass.hairlineStrong,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.md,
      fontSize: APP_TEXT_SIZE.body,
      color: '#fff',
    },
    error: { color: '#ff8a80', fontSize: APP_TEXT_SIZE.caption, marginTop: 4 },
    actions: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      gap: spacing.md,
      marginTop: spacing.md,
      alignItems: 'center',
    },
    submitBtn: {
      backgroundColor: colors.accent,
      borderRadius: radius.md,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.md,
      minWidth: 120,
      alignItems: 'center',
    },
    submitDisabled: { opacity: 0.6 },
    submitText: { color: '#fff', fontSize: APP_TEXT_SIZE.caption, fontWeight: '700' },
  });
