import { createElement, useState } from 'react';
import { useMountEffect } from '../hooks/useMountEffect';
import { useVisibleUi } from './foregroundUi';

const DEFAULT_MEETING_WINDOW_MINUTES = 15;
const MAX_TIMER_MS = 2_147_483_647;

function meetingWindowMs(windowMinutes: number) {
  return Number.isFinite(windowMinutes) && windowMinutes > 0
    ? windowMinutes * 60_000
    : DEFAULT_MEETING_WINDOW_MINUTES * 60_000;
}

function nearMeetingAt(meetAt: string | null | undefined, now: number, windowMs: number) {
  const meeting = meetAt ? Date.parse(meetAt) : NaN;
  return Number.isFinite(meeting) && meeting >= now && meeting - now <= windowMs;
}

export function useNearMeeting(
  meetAt: string | null | undefined,
  enabled: boolean,
  windowMinutes: number = DEFAULT_MEETING_WINDOW_MINUTES,
) {
  const visible = useVisibleUi();
  const active = enabled && visible;
  const windowMs = meetingWindowMs(windowMinutes);
  const [window, setWindow] = useState(() => ({
    meetAt,
    windowMs,
    nearMeeting: nearMeetingAt(meetAt, Date.now(), windowMs),
  }));
  if (window.meetAt !== meetAt || window.windowMs !== windowMs) {
    setWindow({ meetAt, windowMs, nearMeeting: false });
  }
  const update = (nearMeeting: boolean) => setWindow(current =>
    current.meetAt !== meetAt || current.windowMs !== windowMs || current.nearMeeting === nearMeeting
      ? current
      : { meetAt, windowMs, nearMeeting });
  return {
    nearMeeting: window.nearMeeting,
    lifecycle: createElement(MeetingWindowSchedule, { key: `${meetAt}:${windowMs}:${active}`, meetAt, windowMs, active, update }),
  };
}

function MeetingWindowSchedule({ meetAt, windowMs, active, update }: {
  meetAt: string | null | undefined;
  windowMs: number;
  active: boolean;
  update: (nearMeeting: boolean) => void;
}) {
  useMountEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      const now = Date.now();
      const meeting = meetAt ? Date.parse(meetAt) : NaN;
      update(nearMeetingAt(meetAt, now, windowMs));
      if (!Number.isFinite(meeting) || now > meeting) return;
      const next = now < meeting - windowMs ? meeting - windowMs : meeting + 1;
      timer = setTimeout(tick, Math.min(MAX_TIMER_MS, Math.max(1, next - now)));
    };
    tick();
    return () => clearTimeout(timer);
  });
  return null;
}
