import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { HitherText } from '../../../components/HitherText';
import SwiftUIGlassSurface from '../../../components/SwiftUIGlassSurface';
import { MAP_ISLAND_ACTION_HEIGHT, MAP_ISLAND_CORNER_RADIUS, MAP_ISLAND_SIDE_INSET } from '../../../components/mapSheetChrome';
import type { Destination } from '../../../types';
import type { FootprintSummary } from '../../../state/journeyFootprints';
import { formatDistance } from '../../../utils/geo';
import { APP_TEXT_LINE_HEIGHT, APP_TEXT_SIZE } from '../../../theme/typeScale';

function clock(ms: number, zh: boolean): string {
  return new Date(ms).toLocaleTimeString(zh ? 'zh-TW' : 'en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
}

function duration(ms: number, zh: boolean): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return zh ? `${minutes} 分鐘` : `${minutes} min`;
  const rest = minutes % 60;
  return zh ? `${Math.floor(minutes / 60)} 小時${rest ? ` ${rest} 分` : ''}` : `${Math.floor(minutes / 60)} h${rest ? ` ${rest} min` : ''}`;
}

/** Replaces the bottom island while a completed stop's own trail is shown on the map. */
export function D6FootprintReview({ stop, summary, loading, zh, onExit }: {
  stop: Destination;
  summary: FootprintSummary | null;
  loading: boolean;
  zh: boolean;
  onExit: () => void;
}) {
  const detail = summary
    ? `${clock(summary.startedAt, zh)} – ${clock(summary.endedAt, zh)}`
    : loading ? (zh ? '讀取足跡中…' : 'Loading trail…') : (zh ? '這段行程沒有足跡紀錄' : 'No trail was recorded for this stop');
  return (
    <View testID="d6-footprint-review" style={styles.card}>
      <SwiftUIGlassSurface cornerRadius={MAP_ISLAND_CORNER_RADIUS} fallbackTintColor="#26302ECC" style={StyleSheet.absoluteFill} />
      <View style={styles.text}>
        <HitherText typeRole="title" numberOfLines={1} style={styles.title}>{stop.title}</HitherText>
        <HitherText numberOfLines={1} style={styles.detail} testID="d6-footprint-review-time">{detail}</HitherText>
        {summary ? (
          <View style={styles.facts}>
            <Ionicons name="time-outline" size={16} color="#ffffffb3" />
            <HitherText style={styles.fact} testID="d6-footprint-review-duration">
              {zh ? `耗時 ${duration(summary.durationMs, zh)}` : duration(summary.durationMs, zh)}
            </HitherText>
            <Ionicons name="footsteps-outline" size={16} color="#ffffffb3" />
            <HitherText style={styles.fact}>{formatDistance(summary.distanceM)}</HitherText>
          </View>
        ) : null}
      </View>
      <Pressable testID="d6-footprint-review-exit" accessibilityRole="button"
        accessibilityLabel={zh ? '離開回顧' : 'Exit review'} onPress={onExit} style={styles.exit}>
        <HitherText style={styles.exitText}>{zh ? '離開回顧' : 'Done'}</HitherText>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: MAP_ISLAND_CORNER_RADIUS,
    paddingVertical: 14, paddingLeft: MAP_ISLAND_SIDE_INSET + 6, paddingRight: MAP_ISLAND_SIDE_INSET, overflow: 'hidden' },
  text: { flex: 1, minWidth: 0, gap: 2 },
  title: { color: '#fff', fontSize: APP_TEXT_SIZE.title, lineHeight: APP_TEXT_LINE_HEIGHT.title, fontWeight: '800' },
  detail: { color: '#ffffffe8', fontSize: APP_TEXT_SIZE.body, lineHeight: APP_TEXT_LINE_HEIGHT.body, fontWeight: '600',
    fontVariant: ['tabular-nums'] },
  facts: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  fact: { color: '#ffffffb3', fontSize: APP_TEXT_SIZE.caption, lineHeight: APP_TEXT_LINE_HEIGHT.caption, fontWeight: '600',
    fontVariant: ['tabular-nums'], marginRight: 8 },
  exit: { minHeight: MAP_ISLAND_ACTION_HEIGHT, borderRadius: MAP_ISLAND_ACTION_HEIGHT / 2, paddingHorizontal: 18,
    alignItems: 'center', justifyContent: 'center', backgroundColor: '#ffffff26' },
  exitText: { color: '#fff', fontSize: APP_TEXT_SIZE.body, fontWeight: '800' },
});
