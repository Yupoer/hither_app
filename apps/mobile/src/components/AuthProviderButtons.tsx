import { APP_TEXT_SIZE } from '../theme/typeScale';
import React, { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { AppText as Text } from './AppText';
import { Ionicons } from '@expo/vector-icons';
import Pressable from './MotionPressable';
import GoogleGIcon from './GoogleGIcon';

const HEIGHT = 54;
const RADIUS = 16;
const ICON_SIZE = 20;

export type AuthProvider = 'apple' | 'google' | 'email';

type LabelColumn = { width: number; report: (width: number) => void };
const LabelColumnContext = createContext<LabelColumn | null>(null);

/**
 * Stacks sign-in buttons so every label column is as wide as the widest label. Each icon-and-label group stays
 * centered in its button while the icons share one column and the labels start at the same edge.
 */
export function AuthProviderStack({ style, children }: { style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const [width, setWidth] = useState(0);
  const report = useCallback((next: number) => setWidth(current => Math.max(current, Math.ceil(next))), []);
  const column = useMemo(() => ({ width, report }), [width, report]);
  return <LabelColumnContext.Provider value={column}><View style={style}>{children}</View></LabelColumnContext.Provider>;
}

export function AuthProviderButton({ provider, label, onPress, testID, disabled, expanded }: {
  provider: AuthProvider; label: string; onPress: () => void; testID: string; disabled: boolean; expanded?: boolean;
}) {
  const column = useContext(LabelColumnContext);
  return (
    <Pressable disabled={disabled} accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{ disabled, expanded }} testID={testID} onPress={onPress}
      style={[styles.button, styles[provider], disabled && styles.disabled]}>
      <View style={styles.icon}>
        {provider === 'google'
          ? <GoogleGIcon size={ICON_SIZE} />
          : <Ionicons name={provider === 'apple' ? 'logo-apple' : 'mail-outline'} size={ICON_SIZE}
            color={provider === 'apple' ? '#000' : '#EBEFFF'} />}
      </View>
      <Text onLayout={column ? event => column.report(event.nativeEvent.layout.width) : undefined}
        style={[styles.label, provider !== 'email' && styles.lightLabel, column ? { minWidth: column.width } : null]}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { minHeight: HEIGHT, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12,
    paddingHorizontal: 20, paddingVertical: 8, borderRadius: RADIUS },
  icon: { width: ICON_SIZE, alignItems: 'center' },
  apple: { backgroundColor: '#fff' },
  google: { backgroundColor: '#F4F5F9' },
  email: { backgroundColor: '#171D31D9', borderWidth: 1, borderColor: '#BBC7FA66' },
  label: { color: '#fff', fontSize: APP_TEXT_SIZE.body, fontWeight: '600', flexShrink: 1 },
  lightLabel: { color: '#222536' },
  disabled: { opacity: .50 },
});
