import { useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { useMountEffect } from './useMountEffect';

export function useReduceTransparency(): boolean {
  const [reduced, setReduced] = useState(false);
  useMountEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceTransparencyEnabled?.().then(value => {
      if (mounted) setReduced(value);
    });
    const subscription = AccessibilityInfo.addEventListener?.('reduceTransparencyChanged', setReduced);
    return () => { mounted = false; subscription?.remove(); };
  });
  return reduced;
}
