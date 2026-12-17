const mockStore = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async (key: string) => mockStore.get(key) ?? null),
    setItem: jest.fn(async (key: string, value: string) => { mockStore.set(key, value); }),
    multiRemove: jest.fn(async (keys: string[]) => { keys.forEach(k => mockStore.delete(k)); }),
    clear: jest.fn(async () => { mockStore.clear(); }),
  },
}));
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  clampWalkingSpeed, createDefaultWalkPaceProfile, DEFAULT_WALKING_SPEED_MPS,
  extractWalkingObservation, MAX_WALKING_SPEED_MPS, MIN_WALKING_SPEED_MPS,
  observeWalkingSpeed, scaleWalkRouteEta,
} from '../utils/walkingPace';
import {
  getLearnedWalkingSpeedMps, getWalkingPaceProfile, primeWalkingPace,
  purgeWalkingPace, recordWalkingSample, subscribeWalkingPace,
} from '../state/walkingPace';
import { derivePersonalProgress } from '../utils/personalProgress';
import { etaSecondsFor } from '../utils/geo';

function fixAt(second: number, metersEast: number, speed?: number | null, accuracy = 8) {
  return {
    coordinates: { latitude: 25.06, longitude: 121.55 + metersEast / 100_900 },
    timestamp: 1_700_000_000_000 + second * 1_000,
    accuracy,
    speed,
  };
}

describe('walkingPace math', () => {
  it('converges toward a fast walker over cumulative usage while staying resistant to brief bursts', () => {
    let profile = createDefaultWalkPaceProfile(0);
    // Brief 3-second sprint shouldn't hijack the estimate.
    profile = observeWalkingSpeed(profile, 2.2, 3, 3_000);
    expect(profile.speedMps).toBeCloseTo(1.42, 2);

    // 20 minutes of steady brisk walking at 1.80 m/s converges closely.
    profile = createDefaultWalkPaceProfile(0);
    for (let s = 0; s < 1_200; s += 2) {
      profile = observeWalkingSpeed(profile, 1.8, 2, s * 1_000);
    }
    expect(profile.speedMps).toBeGreaterThan(1.74);
    expect(profile.speedMps).toBeLessThan(1.81);
    expect(profile.walkingSeconds).toBe(1_200);
  });

  it('converges toward a slower walker and keeps adapting even after hours of history', () => {
    let profile = createDefaultWalkPaceProfile(0);
    for (let s = 0; s < 5_000; s += 5) {
      profile = observeWalkingSpeed(profile, 1.05, 5, s * 1_000);
    }
    expect(profile.speedMps).toBeCloseTo(1.06, 2);

    // Later habit shift to 1.6 m/s still adapts because effective weight is capped.
    const beforeShift = profile.speedMps;
    for (let s = 5_000; s < 7_400; s += 5) {
      profile = observeWalkingSpeed(profile, 1.6, 5, s * 1_000);
    }
    expect(profile.speedMps).toBeGreaterThan(beforeShift + 0.2);
  });

  it('rejects poor accuracy, stationary stops, and non-walking speeds', () => {
    const a = fixAt(0, 0, 1.4);
    expect(extractWalkingObservation(a, fixAt(2, 2.8, 1.4, 50))).toBeNull();
    expect(extractWalkingObservation(a, fixAt(2, 0.2, 0.1, 8))).toBeNull();
    expect(extractWalkingObservation(a, fixAt(2, 16, 8.0, 8))).toBeNull();
    const ok = extractWalkingObservation(a, fixAt(2, 3.2, 1.6, 8));
    expect(ok).toEqual({ speedMps: 1.6, dtSeconds: 2 });
  });

  it('clamps speeds and scales generic walk route ETAs', () => {
    expect(clampWalkingSpeed(0.2)).toBe(MIN_WALKING_SPEED_MPS);
    expect(clampWalkingSpeed(5.0)).toBe(MAX_WALKING_SPEED_MPS);
    expect(clampWalkingSpeed(NaN)).toBe(DEFAULT_WALKING_SPEED_MPS);
    expect(scaleWalkRouteEta(700, 1.75)).toBeCloseTo(560, 1);
    expect(scaleWalkRouteEta(700, null)).toBe(700);
  });
});

describe('walkingPace store', () => {
  beforeEach(async () => {
    await purgeWalkingPace();
    await AsyncStorage.clear();
  });

  it('learns only during walk mode, persists across reloads, and purges cleanly', async () => {
    const updates = jest.fn();
    const unsub = subscribeWalkingPace(updates);

    // Driving fixes must never affect the user's walking speed.
    for (let s = 0; s < 40; s += 2) {
      recordWalkingSample('walker-1', fixAt(s, s * 10, 10), 'drive');
    }
    expect(getLearnedWalkingSpeedMps('walker-1')).toBe(DEFAULT_WALKING_SPEED_MPS);

    // Steady brisk walking at 1.85 m/s over 5 minutes.
    for (let s = 100; s <= 400; s += 2) {
      recordWalkingSample('walker-1', fixAt(s, (s - 100) * 1.85, 1.85), 'walk');
    }
    const learned = getLearnedWalkingSpeedMps('walker-1');
    expect(learned).toBeGreaterThan(1.68);
    expect(getWalkingPaceProfile('walker-1')?.walkingSeconds).toBeGreaterThanOrEqual(290);
    expect(updates).toHaveBeenCalled();

    // Wait a tick for async flush, then clear memory and reload from AsyncStorage.
    await new Promise(resolve => setTimeout(resolve, 20));
    const stored = await AsyncStorage.getItem('hither.walkPace.v1:walker-1');
    expect(stored).not.toBeNull();

    // Feed learned walking speed into ETA and personal progress.
    expect(etaSecondsFor(1_000, 'walk', learned)).toBeLessThan(etaSecondsFor(1_000, 'walk'));
    const progress = derivePersonalProgress({
      deviceCoords: { latitude: 25.06, longitude: 121.55 },
      targetCoords: { latitude: 25.06, longitude: 121.56 },
      travelMode: 'walk',
      walkingSpeedMps: learned,
    });
    const baseline = derivePersonalProgress({
      deviceCoords: { latitude: 25.06, longitude: 121.55 },
      targetCoords: { latitude: 25.06, longitude: 121.56 },
      travelMode: 'walk',
    });
    expect(progress.etaSeconds!).toBeLessThan(baseline.etaSeconds!);

    // Purge clears both memory and storage.
    await purgeWalkingPace();
    expect(getLearnedWalkingSpeedMps('walker-1')).toBe(DEFAULT_WALKING_SPEED_MPS);
    const reloaded = await primeWalkingPace('walker-1');
    expect(reloaded.walkingSeconds).toBe(0);
    unsub();
  });

  it('primes a stored profile from AsyncStorage, deduplicates concurrent loads, and survives storage errors', async () => {
    await AsyncStorage.setItem(
      'hither.walkPace.v1:walker-stored',
      JSON.stringify({ speedMps: 1.72, walkingSeconds: 420, updatedAt: 1_700_000_000_000 }),
    );
    await AsyncStorage.setItem('hither.walkPace.index.v1', JSON.stringify(['walker-stored']));
    const [first, second] = await Promise.all([
      primeWalkingPace('walker-stored'),
      primeWalkingPace('walker-stored'),
    ]);
    expect(first).toBe(second);
    expect(getLearnedWalkingSpeedMps('walker-stored')).toBeCloseTo(1.72, 2);
    expect(getWalkingPaceProfile(null)).toBeNull();
    expect(getLearnedWalkingSpeedMps(null)).toBe(DEFAULT_WALKING_SPEED_MPS);

    // Storage failures are swallowed cleanly without throwing.
    const origGet = AsyncStorage.getItem;
    const origSet = AsyncStorage.setItem;
    const origRemove = AsyncStorage.multiRemove;
    (AsyncStorage as any).getItem = jest.fn(async () => { throw new Error('disk'); });
    (AsyncStorage as any).setItem = jest.fn(async () => { throw new Error('disk'); });
    (AsyncStorage as any).multiRemove = jest.fn(async () => { throw new Error('disk'); });
    try {
      const fallback = await primeWalkingPace('walker-err');
      expect(fallback.speedMps).toBe(DEFAULT_WALKING_SPEED_MPS);
      for (let s = 0; s <= 40; s += 2) {
        recordWalkingSample('walker-err', fixAt(s, s * 1.7, 1.7), 'walk');
      }
      await new Promise(resolve => setTimeout(resolve, 10));
      await expect(purgeWalkingPace()).resolves.toBeUndefined();
    } finally {
      (AsyncStorage as any).getItem = origGet;
      (AsyncStorage as any).setItem = origSet;
      (AsyncStorage as any).multiRemove = origRemove;
    }
  });
});
