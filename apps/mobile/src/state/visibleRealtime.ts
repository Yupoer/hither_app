import type { RealtimeChannel } from '@supabase/supabase-js';
import { AppState } from 'react-native';
import { supabase } from '../api/supabase';
import { subscribeForegroundUi } from './foregroundUi';

/**
 * Runs `start` while the app is not in the background and its cleanup whenever the app moves to
 * the background, starting again on return. Brief inactive covers (Control Center, system
 * prompts) keep it running, and so does `keepInBackground` when it returns true.
 */
export function whileVisible(start: () => () => void, keepInBackground = () => false): () => void {
  let stop: (() => void) | null = null;
  const sync = () => {
    const visible = AppState.currentState !== 'background';
    if (visible && !stop) {
      stop = start();
    } else if (!visible && stop && !keepInBackground()) {
      const leave = stop;
      stop = null;
      leave();
    }
  };
  const stopListening = subscribeForegroundUi(sync);
  sync();
  return () => {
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
