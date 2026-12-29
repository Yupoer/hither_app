import type { Destination } from '../../types';
import type { D6Journey } from './components/D6HomeChrome';

export type MeetingDisplay =
  | { kind: 'none' }
  | { kind: 'status'; status: 'calculating'; reminder?: string }
  | { kind: 'countdown'; minutes: number; seconds: number; label: string; hot: true; reminder?: string }
  | { kind: 'duration'; hours: number; minutes: number; reminder?: string }
  | { kind: 'daysDuration'; days: number; hours: number; reminder?: string }
  | { kind: 'time'; value: string; hot?: boolean; unit?: boolean; reminder?: string };

const DEFAULT_REMINDER_MINUTES = 10;

function formatClock(timestamp: number, locale: string): string {
  return new Date(timestamp).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
}

function formatCountdownLabel(totalSeconds: number): { minutes: number; seconds: number; label: string } {
  const safe = Math.max(0, totalSeconds);
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return { minutes, seconds, label: `${minutes}:${String(seconds).padStart(2, '0')}` };
}

export function d6MeetingDisplay(
  stop: Destination | null,
  phase: D6Journey,
  eta: number | null,
  now: number,
  locale: string,
): MeetingDisplay {
  if (phase === 'arrived') return { kind: 'none' };
  const zh = locale.toLowerCase().startsWith('zh');
  const meetAt = stop?.meetAt ? Date.parse(stop.meetAt) : NaN;
  const hasMeetAt = Number.isFinite(meetAt);

  if (phase === 'going') {
    if (eta == null || !Number.isFinite(eta)) {
      return hasMeetAt
        ? { kind: 'status', status: 'calculating', reminder: zh ? `${formatClock(meetAt, locale)} 集合` : `Meet ${formatClock(meetAt, locale)}` }
        : { kind: 'status', status: 'calculating' };
    }
    const clampedEta = Math.max(0, eta);
    const reminder = hasMeetAt
      ? (now + clampedEta * 1000 > meetAt
        ? (zh ? '可能遲到' : 'May be late')
        : (zh ? `${formatClock(meetAt, locale)} 集合` : `Meet ${formatClock(meetAt, locale)}`))
      : undefined;
    const reminderField = reminder ? { reminder } : {};
    if (clampedEta < 3600) {
      const { minutes, seconds, label } = formatCountdownLabel(Math.floor(clampedEta));
      return { kind: 'countdown', minutes, seconds, label, hot: true, ...reminderField };
    }
    const totalMinutes = Math.ceil(clampedEta / 60);
    if (totalMinutes < 1440) {
      return { kind: 'duration', hours: Math.floor(totalMinutes / 60), minutes: totalMinutes % 60, ...reminderField };
    }
    const totalHours = Math.floor(totalMinutes / 60);
    return { kind: 'daysDuration', days: Math.floor(totalHours / 24), hours: totalHours % 24, ...reminderField };
  }

  if (!hasMeetAt) return { kind: 'none' };
  const windowMs = (stop?.meetRedMinutes ?? DEFAULT_REMINDER_MINUTES) * 60_000;
  const remainingMs = meetAt - now;
  if (remainingMs > 0 && remainingMs <= windowMs) {
    const { minutes, seconds, label } = formatCountdownLabel(Math.ceil(remainingMs / 1000));
    return { kind: 'countdown', minutes, seconds, label, hot: true, reminder: zh ? '即將出發' : 'Departing soon' };
  }
  return { kind: 'time', value: formatClock(meetAt, locale), reminder: zh ? '集合出發' : 'Departure' };
}

export function d6TravelTime(eta: number | null, zh: boolean): string {
  if (eta == null || !Number.isFinite(eta)) return '—';
  const minutes = Math.max(0, Math.ceil(eta / 60));
  if (minutes < 60) return `${minutes} ${zh ? '分' : 'min'}`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} ${zh ? '時' : 'h'} ${minutes % 60} ${zh ? '分' : 'min'}`;
  const totalHours = Math.floor(minutes / 60);
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  return hours === 0
    ? `${days} ${zh ? '天' : 'd'}`
    : `${days} ${zh ? '天' : 'd'} ${hours} ${zh ? '時' : 'h'}`;
}
