import type { RealtimeChannel } from '@supabase/supabase-js';
import { AppState } from 'react-native';
import { supabase } from '../api/supabase';
import { RESUME_SETTLE_MS, subscribeForegroundUi } from './foregroundUi';

/**
 * Runs `start` while the app is not in the background and its cleanup whenever the app moves to
 * the background, starting again once a return has settled. Brief inactive covers (Control Center, system
 * prompts) keep it running, and so does `keepInBackground` when it returns true.
 */
export function whileVisible(start: () => () => void, keepInBackground = () => false): () => void {
  let stop: (() => void) | null = null;
  let settle: ReturnType<typeof setTimeout> | undefined;
  const isVisible = () => AppState.currentState !== 'background';
  const sync = () => {
    clearTimeout(settle);
    if (isVisible() && !stop) {
      settle = setTimeout(() => { stop = start(); }, RESUME_SETTLE_MS);
    } else if (!isVisible() && stop && !keepInBackground()) {
      const leave = stop;
      stop = null;
      leave();
    }
  };
  const stopListening = subscribeForegroundUi(sync);
  if (isVisible()) stop = start();
  return () => {
    clearTimeout(settle);
    stopListening();
    const leave = stop;
    stop = null;
    leave?.();
  };
}

/**
 * Joins a realtime channel only while the app is visible, so neither its events nor the socket
 * heartbeat wake the radio in the background. Every return builds a fresh channel; its
 * SUBSCRIBED status is the owner's cue to reload what it missed. Anything the user must learn
 * in the background has to reach them by server push instead.
 */
export function subscribeWhileVisible(
  build: () => RealtimeChannel,
  onStatus?: (status: string) => void,
  keepInBackground?: () => boolean,
): () => void {
  return whileVisible(() => {
    const channel = build().subscribe(onStatus);
    return () => { void supabase.removeChannel(channel); };
  }, keepInBackground);
}
