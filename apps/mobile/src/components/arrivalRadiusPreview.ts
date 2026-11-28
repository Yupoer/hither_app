import { useSyncExternalStore } from 'react';

/**
 * Uncommitted arrival radius in metres while the slider is held. Lives outside
 * React state so a slider tick re-renders only its subscribers, not the screen
 * that owns the map.
 */
export type ArrivalRadiusPreview = {
  get: () => number | undefined;
  set: (meters: number | undefined) => void;
  subscribe: (listener: () => void) => () => void;
};

export function createArrivalRadiusPreview(): ArrivalRadiusPreview {
  let meters: number | undefined;
  const listeners = new Set<() => void>();
  return {
    get: () => meters,
    set: next => {
      if (next === meters) return;
      meters = next;
      for (const listener of listeners) listener();
    },
    subscribe: listener => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

export function useArrivalRadiusPreview(preview: ArrivalRadiusPreview): number | undefined {
  return useSyncExternalStore(preview.subscribe, preview.get, preview.get);
}
