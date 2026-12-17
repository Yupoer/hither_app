import {
  detectedTravelMode, recordMotionActivity, recordMotionSample, subscribeDetectedTravelMode,
} from '../state/journeyMotion';
import type { LocationSample } from '../native/location';

const T0 = Date.UTC(2026, 11, 14, 1, 0, 0);
const sampleAt = (second: number, east: number, speed: number): LocationSample => ({
  coordinates: { latitude: 25.04, longitude: 121.5 + east / 100_000 }, timestamp: T0 + second * 1000, accuracy: 6, speed,
} as LocationSample);

describe('journey motion', () => {
  it('recognises a subway ride from Core Motion when the fixes stop coming', () => {
    jest.useFakeTimers();
    try {
      const listener = jest.fn();
      const unsub = subscribeDetectedTravelMode(listener);
      recordMotionActivity(null);
      for (let second = 0; second < 40; second += 1) recordMotionSample('me', sampleAt(second, second * 1.3, 1.3));
      expect(detectedTravelMode('me')).toBe('walk');
      expect(listener).toHaveBeenCalled();

      // Walked down into the station: no fix for a minute while Core Motion feels a vehicle.
      for (let second = 41; second <= 100; second += 1) {
        jest.setSystemTime(T0 + second * 1000);
        recordMotionActivity('drive');
      }
      expect(detectedTravelMode('me')).toBe('transit');
      expect(detectedTravelMode('someone-else')).toBeNull();
      unsub();
    } finally {
      jest.useRealTimers();
    }
  });
});
