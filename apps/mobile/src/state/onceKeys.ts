import AsyncStorage from '@react-native-async-storage/async-storage';

/** Recent keys kept per namespace; older ones may fire again, long after they matter. */
const KEPT_KEYS = 64;

export type OnceNamespace = 'notification_response' | 'roll_call' | 'next_stop_prompt' | 'departure_detected';

const storageKey = (namespace: OnceNamespace) => `hither.once.v1.${namespace}`;
const pending = new Map<OnceNamespace, Promise<unknown>>();

async function readKeys(namespace: OnceNamespace): Promise<string[]> {
  try {
    const parsed: unknown = JSON.parse(await AsyncStorage.getItem(storageKey(namespace)) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((key): key is string => typeof key === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * Resolves true the first time `key` is claimed in `namespace`, on this device,
 * across app launches and between the foreground app and a headless task.
 */
export function claimOnce(namespace: OnceNamespace, key: string): Promise<boolean> {
  const previous = pending.get(namespace) ?? Promise.resolve();
  const claim = previous.then(async () => {
    const keys = await readKeys(namespace);
    if (keys.includes(key)) return false;
    await AsyncStorage.setItem(storageKey(namespace), JSON.stringify([...keys, key].slice(-KEPT_KEYS)));
    return true;
  });
  pending.set(namespace, claim.catch(() => undefined));
  return claim;
}

export async function wasClaimed(namespace: OnceNamespace, key: string): Promise<boolean> {
  return (await readKeys(namespace)).includes(key);
}
