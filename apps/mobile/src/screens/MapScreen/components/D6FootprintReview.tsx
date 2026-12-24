import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { HitherText } from '../../../components/HitherText';
import type { Destination } from '../../../types';
import type { FootprintSummary } from '../../../state/journeyFootprints';
import { formatDistance } from '../../../utils/geo';
import { APP_TEXT_LINE_HEIGHT, APP_TEXT_SIZE } from '../../../theme/typeScale';

const METRIC_COLOR = '#7993FF';
const EXIT_RED = '#FF453A';
const FACT_TINT = { time: '#AAC0FF', distance: '#F9D48F', replay: '#9BE7C4' };

function clock(ms: number, zh: boolean): string {
  return new Date(ms).toLocaleTimeString(zh ? 'zh-TW' : 'en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
}

function durationParts(ms: number): { hours: number; minutes: number; totalMinutes: number } {
  const totalMinutes = Math.max(1, Math.round(ms / 60_000));
  return { hours: Math.floor(totalMinutes / 60), minutes: totalMinutes % 60, totalMinutes };
}

/** Replaces the top gathering card header while a completed stop's own trail is shown on the map. */
export function D6FootprintReview({ stop, summary, replaySpeed, loading, displayFont, zh, onExit }: {
  stop: Destination;
  summary: FootprintSummary | null;
  replaySpeed: number | null;
  loading: boolean;
  displayFont?: string;
  zh: boolean;
  onExit: () => void;
}) {
  const metricFont = displayFont ? { fontFamily: displayFont, fontStyle: 'normal' as const, fontWeight: '400' as const } : undefined;
  const detail = summary
    ? `${clock(summary.startedAt, zh)} – ${clock(summary.endedAt, zh)}`
    : loading ? (zh ? '讀取足跡中…' : 'Loading trail…') : (zh ? '這段行程沒有足跡紀錄' : 'No trail was recorded for this stop');
  const parts = summary ? durationParts(summary.durationMs) : null;
  const durationA11y = parts
    ? parts.hours > 0
      ? (zh ? `耗時 ${parts.hours} 小時 ${parts.minutes} 分鐘` : `Duration ${parts.hours} hours ${parts.minutes} minutes`)
      : (zh ? `耗時 ${parts.totalMinutes} 分鐘` : `Duration ${parts.totalMinutes} minutes`)
    : undefined;

  return (
    <View testID="d6-footprint-review" style={styles.container}>
      <View style={styles.topRow}>
        <View style={styles.heading}>
          <HitherText typeRole="caption" numberOfLines={1} style={styles.kicker}>
            {zh ? '行程回顧' : 'Trip review'}
          </HitherText>
          <HitherText typeRole="title" numberOfLines={1} style={styles.title}>{stop.title}</HitherText>
        </View>
        {parts ? (
          <View accessible accessibilityLabel={durationA11y} testID="d6-footprint-review-duration" style={styles.metricBlock}>
            <HitherText typeRole="caption" style={styles.metricLabel}>{zh ? '耗時' : 'Duration'}</HitherText>
            {parts.hours > 0 ? (
              <View style={styles.metricRow}>
                <HitherText typeRole="metric" style={[styles.metricValue, styles.durationValue, metricFont]}>{parts.hours}</HitherText>
                <HitherText style={styles.metricUnit}>{zh ? '時' : 'h'}</HitherText>
                {parts.minutes > 0 ? (
                  <>
                    <HitherText typeRole="metric" style={[styles.metricValue, styles.durationValue, metricFont]}>{parts.minutes}</HitherText>
                    <HitherText style={styles.metricUnit}>{zh ? '分' : 'm'}</HitherText>
                  </>
                ) : null}
              </View>
            ) : (
              <View style={styles.metricRow}>
                <HitherText typeRole="metric" style={[styles.metricValue, metricFont]}>{parts.totalMinutes}</HitherText>
                <HitherText style={styles.metricUnit}>{zh ? '分' : 'min'}</HitherText>
              </View>
            )}
          </View>
        ) : null}
      </View>

      <View style={styles.bottomRow}>
        <View style={styles.facts}>
          <View style={styles.fact}>
            <Ionicons name="time-outline" size={16} color={FACT_TINT.time} />
            <HitherText numberOfLines={1} style={styles.factText} testID="d6-footprint-review-time">{detail}</HitherText>
          </View>
          {summary ? (
            <View style={styles.fact}>
              <Ionicons name="footsteps-outline" size={16} color={FACT_TINT.distance} />
              <HitherText style={styles.factText}>{formatDistance(summary.distanceM)}</HitherText>
            </View>
          ) : null}
          {replaySpeed != null ? (
            <View style={styles.fact} accessible accessibilityLabel={zh ? `回放速度 ${Math.round(replaySpeed)} 倍` : `Replay speed ${Math.round(replaySpeed)} times`}>
              <Ionicons name="play-forward-outline" size={16} color={FACT_TINT.replay} />
              <HitherText style={styles.factText} testID="d6-footprint-review-speed">{`${Math.round(replaySpeed)}×`}</HitherText>
            </View>
          ) : null}
        </View>
        <Pressable testID="d6-footprint-review-exit" accessibilityRole="button"
          accessibilityLabel={zh ? '離開回顧' : 'Exit review'} onPress={onExit} style={styles.exit}>
          <HitherText style={styles.exitText}>{zh ? '離開回顧' : 'Done'}</HitherText>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 4 },
  topRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  heading: { flex: 1, minWidth: 0, gap: 3, paddingStart: 1, paddingTop: 1 },
  kicker: { color: '#ffffffb3', fontSize: APP_TEXT_SIZE.caption, lineHeight: APP_TEXT_LINE_HEIGHT.caption, fontWeight: '600' },
  title: { color: '#fff', fontSize: APP_TEXT_SIZE.title, lineHeight: APP_TEXT_LINE_HEIGHT.title, fontWeight: '800' },
  metricBlock: { alignItems: 'flex-end', flexShrink: 0, marginRight: 2 },
  metricLabel: { color: '#7993FFCC', fontSize: 12, lineHeight: 14, fontWeight: '700', marginBottom: 1 },
  metricRow: { flexDirection: 'row', alignItems: 'baseline', gap: 3 },
  metricValue: {
    color: METRIC_COLOR, fontSize: 44, lineHeight: 46, marginBottom: -4, letterSpacing: 0.25,
    fontStyle: 'italic', fontWeight: '800', fontVariant: ['tabular-nums'],
  },
  durationValue: { fontSize: 38, lineHeight: 40, marginBottom: -3 },
  metricUnit: { color: METRIC_COLOR, fontSize: APP_TEXT_SIZE.body, fontWeight: '700' },
  bottomRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  facts: { flex: 1, minWidth: 0, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 14, rowGap: 2 },
  fact: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  factText: {
    color: '#ffffffe8', fontSize: APP_TEXT_SIZE.body, lineHeight: APP_TEXT_LINE_HEIGHT.body,
    fontWeight: '600', fontVariant: ['tabular-nums'],
  },
  exit: {
    minHeight: 32, borderRadius: 16, paddingHorizontal: 14, flexShrink: 0,
    alignItems: 'center', justifyContent: 'center', backgroundColor: EXIT_RED,
  },
  exitText: { color: '#fff', fontSize: APP_TEXT_SIZE.caption, fontWeight: '800' },
});
