import React, { useCallback, useMemo, useState } from 'react';
import { StyleSheet, View, type StyleProp, type TextStyle } from 'react-native';
import Reanimated, {
  cancelAnimation, Easing, runOnJS, type SharedValue, useAnimatedStyle, useSharedValue, withTiming,
} from 'react-native-reanimated';
import { HitherText } from './HitherText';
import { useMountEffect } from '../hooks/useMountEffect';
import { buildOdometerColumns, type OdometerColumn } from '../utils/odometer';

type OdometerTextRole = React.ComponentProps<typeof HitherText>['typeRole'];

export const ODOMETER_DURATION_MS = 420;

interface OdometerTextProps {
  value: string | number;
  typeRole?: OdometerTextRole;
  scaleWithAppText?: boolean;
  allowFontScaling?: boolean;
  reduceMotion?: boolean;
  testID?: string;
  style?: StyleProp<TextStyle>;
  accessibilityLabel?: string;
}

interface Transition {
  from: string;
  to: string;
  id: number;
}

/**
 * Renders numeric values with a vertical mechanical odometer roll whenever the
 * value changes. Falls back to static text on initial mount and under Reduce Motion.
 */
export function OdometerText({
  value, typeRole = 'metric', scaleWithAppText = true, allowFontScaling, reduceMotion = false, testID, style, accessibilityLabel,
}: OdometerTextProps) {
  const textValue = String(value);
  const [lastValue, setLastValue] = useState(textValue);
  const [transition, setTransition] = useState<Transition | null>(null);

  if (textValue !== lastValue) {
    setLastValue(textValue);
    if (!reduceMotion && lastValue !== '') {
      setTransition(prev => ({ from: lastValue, to: textValue, id: (prev?.id ?? 0) + 1 }));
    } else {
      setTransition(null);
    }
  }

  const handleSettled = useCallback((id: number) => {
    setTransition(current => (current?.id === id ? null : current));
  }, []);

  if (!transition) {
    return (
      <HitherText
        typeRole={typeRole}
        scaleWithAppText={scaleWithAppText}
        allowFontScaling={allowFontScaling}
        testID={testID}
        numberOfLines={1}
        accessibilityLabel={accessibilityLabel}
        style={style}
      >
        {value}
      </HitherText>
    );
  }

  const flat = StyleSheet.flatten(style) ?? {};
  const fontSize = typeof flat.fontSize === 'number' ? flat.fontSize : 48;
  const rawLineHeight = typeof flat.lineHeight === 'number' ? flat.lineHeight : Math.round(fontSize * 1.2);
  const vMargin = typeof flat.marginVertical === 'number' ? flat.marginVertical : 0;
  const slotHeight = vMargin < 0
    ? Math.max(Math.round(fontSize * 1.05), rawLineHeight + vMargin * 2)
    : rawLineHeight;
  const marginStyle = {
    marginVertical: vMargin < 0 ? Math.max(vMargin, (slotHeight - rawLineHeight) / 2) : flat.marginVertical,
    marginTop: flat.marginTop,
    marginBottom: flat.marginBottom,
  };
  const innerTextStyle: TextStyle = {
    ...flat,
    lineHeight: slotHeight,
    marginVertical: 0,
    marginTop: 0,
    marginBottom: 0,
  };

  return (
    <View
      testID={testID}
      accessible
      accessibilityLabel={accessibilityLabel ?? textValue}
      style={[styles.wrap, marginStyle, { height: slotHeight }]}
    >
      <HitherText
        typeRole={typeRole}
        scaleWithAppText={scaleWithAppText}
        allowFontScaling={allowFontScaling}
        numberOfLines={1}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[innerTextStyle, styles.anchor]}
      >
        {value}
      </HitherText>
      <OdometerRoll
        key={transition.id}
        id={transition.id}
        from={transition.from}
        to={transition.to}
        slotHeight={slotHeight}
        typeRole={typeRole}
        scaleWithAppText={scaleWithAppText}
        allowFontScaling={allowFontScaling}
        textStyle={innerTextStyle}
        onSettled={handleSettled}
      />
    </View>
  );
}

function OdometerRoll({
  id, from, to, slotHeight, typeRole, scaleWithAppText, allowFontScaling, textStyle, onSettled,
}: {
  id: number;
  from: string;
  to: string;
  slotHeight: number;
  typeRole: OdometerTextRole;
  scaleWithAppText: boolean;
  allowFontScaling?: boolean;
  textStyle: TextStyle;
  onSettled: (id: number) => void;
}) {
  const columns = useMemo(() => buildOdometerColumns(from, to), [from, to]);
  const progress = useSharedValue(0);

  useMountEffect(() => {
    progress.set(withTiming(1, {
      duration: ODOMETER_DURATION_MS,
      easing: Easing.out(Easing.cubic),
    }, finished => {
      if (finished) runOnJS(onSettled)(id);
    }));
    return () => cancelAnimation(progress);
  });

  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.overlay, { height: slotHeight }]}
    >
      {columns.map(column => (
        <OdometerColumnView
          key={column.key}
          column={column}
          slotHeight={slotHeight}
          progress={progress}
          typeRole={typeRole}
          scaleWithAppText={scaleWithAppText}
          allowFontScaling={allowFontScaling}
          textStyle={textStyle}
        />
      ))}
    </View>
  );
}

function OdometerColumnView({
  column, slotHeight, progress, typeRole, scaleWithAppText, allowFontScaling, textStyle,
}: {
  column: OdometerColumn;
  slotHeight: number;
  progress: SharedValue<number>;
  typeRole: OdometerTextRole;
  scaleWithAppText: boolean;
  allowFontScaling?: boolean;
  textStyle: TextStyle;
}) {
  const steps = column.reel.length - 1;
  const displayed = useMemo(
    () => (column.direction === -1 ? [...column.reel].reverse() : column.reel),
    [column.direction, column.reel],
  );
  const animatedStyle = useAnimatedStyle(() => {
    if (steps <= 0) return { transform: [{ translateY: 0 }] };
    const offset = column.direction === 1
      ? -progress.value * steps * slotHeight
      : -(1 - progress.value) * steps * slotHeight;
    return { transform: [{ translateY: offset }] };
  }, [column.direction, slotHeight, steps]);

  return (
    <View style={[styles.columnClip, { height: slotHeight }]}>
      <Reanimated.View style={animatedStyle}>
        {displayed.map((char, index) => (
          <HitherText
            key={index}
            typeRole={typeRole}
            scaleWithAppText={scaleWithAppText}
            allowFontScaling={allowFontScaling}
            numberOfLines={1}
            style={[textStyle, { height: slotHeight }]}
          >
            {char}
          </HitherText>
        ))}
      </Reanimated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'relative', justifyContent: 'center' },
  anchor: { opacity: 0 },
  overlay: {
    ...StyleSheet.absoluteFill,
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'flex-end',
    overflow: 'hidden',
    paddingHorizontal: 4,
    marginHorizontal: -4,
  },
  columnClip: { overflow: 'hidden', paddingHorizontal: 4, marginHorizontal: -4 },
});

export default OdometerText;
