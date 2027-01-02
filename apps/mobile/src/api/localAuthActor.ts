import { isPlainRecord, parseStoredJsonWith } from '../utils/storedJson';

/**
 * Local identity for durable drafts only. This never authorizes a server write
 * and deliberately does not refresh tokens (drafts must work while offline).
 */
export function defaultSupabaseAuthStorageKey(supabaseUrl: string): string {
  // Mirrors @supabase/supabase-js 2.110.3 SupabaseClient.ts. The app does not
  // pass auth.storageKey, so changing this formula would read a different
  // user's persisted session namespace.
  const baseUrl = new URL(supabaseUrl);
  return `sb-${baseUrl.hostname.split('.')[0]}-auth-token`;
}

export async function readLocalAuthActor(
  storage: { getItem: (key: string) => Promise<string | null>; getLocalItem?: (key: string) => Promise<string | null> },
  storageKey: string,
): Promise<string | null> {
  const raw = await (storage.getLocalItem ? storage.getLocalItem(storageKey) : storage.getItem(storageKey));
  return parseStoredJsonWith(raw, (parsed) => {
    if (!isPlainRecord(parsed)) return null;
    if (typeof parsed.access_token !== 'string' || parsed.access_token.length === 0) return null;
    if (!isPlainRecord(parsed.user) || typeof parsed.user.id !== 'string' || parsed.user.id.length === 0) return null;
    return parsed.user.id;
  });
}
