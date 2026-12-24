import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../state/PreferencesContext';

const EDIT_BADGE_SIZE = 22;

export default function EditBadge() {
  const { colors } = useTheme();
  return (
    <View pointerEvents="none" style={[styles.badge, { backgroundColor: colors.accent }]}>
      <Ionicons name="pencil" size={12} color={colors.accentText} />
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    position: 'absolute',
    right: -6,
    bottom: -6,
    width: EDIT_BADGE_SIZE,
    height: EDIT_BADGE_SIZE,
    borderRadius: EDIT_BADGE_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
