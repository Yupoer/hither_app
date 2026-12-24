import React from 'react';
import { Keyboard, ScrollView, StyleSheet, View, processColor } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { HitherText } from '../../../components/HitherText';
import Pressable from '../../../components/MotionPressable';
import { MotionView } from '../../../components/MotionView';
import SwiftUIGlassSurface from '../../../components/SwiftUIGlassSurface';
import { D6_SURFACE_BORDER_COLOR, D6_SURFACE_COLORS, D6_SURFACE_SOLID_COLOR } from '../../../components/mapSheetChrome';
import { NativeD6SurfaceView } from '../../../native/d6Pane';
import { accentMix } from '../../../glass';
import { useTheme } from '../../../state/PreferencesContext';
import { APP_TEXT_SIZE } from '../../../theme/typeScale';

export type PlaceChoiceOption = {
  testID: string;
  label: string;
  description?: string;
  selected: boolean;
  onPress: () => void;
};

export type AddPlaceChoiceProps = {
  label: string;
  value: string;
  testID: string;
  options: readonly PlaceChoiceOption[];
  expanded: boolean;
  onToggle: () => void;
};

export type AddPlaceChoiceMenuProps = {
  testID: string;
  options: readonly PlaceChoiceOption[];
  onClose: () => void;
  anchor: 'top' | 'bottom';
  insetRight: number;
  offset: number;
};

export default function AddPlaceChoice({ label, value, testID, options, expanded, onToggle }: AddPlaceChoiceProps) {
  const { colors: themeColors } = useTheme();
  const selectable = options.length > 0;
  const content = (
    <>
      <HitherText style={styles.label} numberOfLines={1}>{label}</HitherText>
      <HitherText style={styles.value} numberOfLines={1} ellipsizeMode="middle">{value}</HitherText>
      {selectable ? (
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={15} color="#ffffff88" />
      ) : null}
    </>
  );

  if (!selectable) return <View testID={testID} style={styles.choice}>{content}</View>;

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityValue={{ text: value }}
      accessibilityState={{ expanded }}
      onPress={() => { Keyboard.dismiss(); onToggle(); }}
      style={[styles.choice, expanded && { backgroundColor: accentMix(themeColors.accent, 22) }]}
    >
      {content}
    </Pressable>
  );
}

export function AddPlaceChoiceMenu({ testID, options, onClose, anchor, insetRight, offset }: AddPlaceChoiceMenuProps) {
  const { colors: themeColors } = useTheme();
  if (!options.length) return null;
  const position = anchor === 'top' ? { top: offset } : { bottom: offset };
  return (
    <View style={styles.overlay} pointerEvents="box-none">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Dismiss menu"
        onPress={onClose}
        style={StyleSheet.absoluteFill}
      />
      <View testID={testID + '-menu'} style={[styles.dropdownWrap, { right: insetRight }, position]}>
        <View style={styles.dropdownCard}>
          {NativeD6SurfaceView ? (
            <NativeD6SurfaceView
              pointerEvents="none"
              style={StyleSheet.absoluteFill}
              colors={D6_SURFACE_COLORS.thick.map(processColor)}
              cornerRadius={DROPDOWN_RADIUS}
              borderWidth={StyleSheet.hairlineWidth}
              borderColor={D6_SURFACE_BORDER_COLOR}
              solidColor={D6_SURFACE_SOLID_COLOR}
              blurIntensity={72}
            />
          ) : (
            <SwiftUIGlassSurface
              shape="roundedRectangle"
              cornerRadius={DROPDOWN_RADIUS}
              fallbackTintColor={D6_SURFACE_SOLID_COLOR}
              style={StyleSheet.absoluteFill}
            />
          )}
          <MotionView enter="fade">
            <ScrollView
              testID={testID + '-options'}
              style={styles.options}
              contentContainerStyle={styles.optionsContent}
              nestedScrollEnabled
              keyboardShouldPersistTaps="handled"
            >
              {options.map((option) => (
                <Pressable
                  key={option.testID}
                  testID={option.testID}
                  accessibilityRole="button"
                  accessibilityState={{ selected: option.selected }}
                  onPress={() => { Keyboard.dismiss(); option.onPress(); }}
                  style={[styles.option, option.selected && { backgroundColor: accentMix(themeColors.accent, 18) }]}
                >
                  <View style={styles.optionText}>
                    <HitherText style={[styles.optionTitle, option.selected && styles.optionTitleSelected]} numberOfLines={1}>
                      {option.label}
                    </HitherText>
                    {option.description ? (
                      <HitherText style={styles.optionDetail} numberOfLines={1}>{option.description}</HitherText>
                    ) : null}
                  </View>
                  <View style={styles.mark}>
                    {option.selected ? <Ionicons name="checkmark" size={18} color={themeColors.accent} /> : null}
                  </View>
                </Pressable>
              ))}
            </ScrollView>
          </MotionView>
        </View>
      </View>
    </View>
  );
}

const CHOICE_ROW_HEIGHT = 48;
const DROPDOWN_RADIUS = 18;

const styles = StyleSheet.create({
  choice: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: CHOICE_ROW_HEIGHT,
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 15,
    borderRadius: 14,
    backgroundColor: '#ffffff12',
  },
  label: { color: '#fff', fontSize: APP_TEXT_SIZE.caption, fontWeight: '600', flexShrink: 0 },
  value: { color: '#ffffffc8', fontSize: APP_TEXT_SIZE.caption, flex: 1, textAlign: 'right' },
  overlay: { ...StyleSheet.absoluteFill, zIndex: 20 },
  dropdownWrap: {
    position: 'absolute',
    minWidth: 216,
    maxWidth: '78%',
    borderRadius: DROPDOWN_RADIUS,
    boxShadow: '0 10px 28px rgba(0,0,0,.45)',
  },
  dropdownCard: { borderRadius: DROPDOWN_RADIUS, overflow: 'hidden' },
  options: { flexGrow: 0, maxHeight: 240 },
  optionsContent: { paddingVertical: 6 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 46,
    paddingVertical: 9,
    paddingHorizontal: 14,
  },
  optionText: { flex: 1, minWidth: 0 },
  optionTitle: { color: '#fff', fontSize: APP_TEXT_SIZE.caption, fontWeight: '500' },
  optionTitleSelected: { fontWeight: '700' },
  optionDetail: { color: '#C1C8DA', fontSize: 12, marginTop: 2 },
  mark: { width: 22, alignItems: 'flex-end', justifyContent: 'center' },
});
