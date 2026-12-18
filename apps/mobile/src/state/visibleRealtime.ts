import type { RealtimeChannel } from '@supabase/supabase-js';
import { AppState } from 'react-native';
import { supabase } from '../api/supabase';
import { subscribeForegroundUi } from './foregroundUi';

/**
 * Runs `start` while the app is not in the background and its cleanup whenever the app moves to
 * the background, starting again on return. Brief inactive covers (Control Center, system
 * prompts) keep it running.
 */
export function whileVisible(start: () => () => void): () => void {
  let stop: (() => void) | null = null;
  const sync = () => {
    const visible = AppState.currentState !== 'background';
    if (visible && !stop) {
      stop = start();
    } else if (!visible && stop) {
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
 * Joins a realtime channel whose events only refresh on-screen state, leaving it in the
 * background so its events stop waking the radio. Every return builds a fresh channel; its
 * SUBSCRIBED status is the owner's cue to reload what it missed. Channels whose events notify,
 * alert or change the Live Activity while the app is in the background must not use this.
 */
export function subscribeWhileVisible(
  build: () => RealtimeChannel,
  onStatus?: (status: string) => void,
): () => void {
  return whileVisible(() => {
    const channel = build().subscribe(onStatus);
    return () => { void supabase.removeChannel(channel); };
  });
}
