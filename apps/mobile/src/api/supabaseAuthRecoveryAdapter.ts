import type { AuthAdapterResult, AuthRecoveryAdapter, AuthSessionLike } from './authRecovery';
import type { SupabaseAuthStorage } from './authStorage';
import { isPlainRecord, parseStoredJsonWith } from '../utils/storedJson';

function parseAuthSessionLike(value: unknown): AuthSessionLike | null {
  if (!isPlainRecord(value)) return null;
  if (typeof value.access_token !== 'string' || typeof value.refresh_token !== 'string') return null;
  if (!isPlainRecord(value.user) || typeof value.user.id !== 'string') return null;
  return {
    access_token: value.access_token,
    refresh_token: value.refresh_token,
    ...(typeof value.expires_at === 'number' ? { expires_at: value.expires_at } : {}),
    user: { id: value.user.id },
  };
}

export function createSupabaseAuthRecoveryAdapter(auth: {
  getSession: () => Promise<AuthAdapterResult>;
  refreshSession: () => Promise<AuthAdapterResult>;
  stopAutoRefresh: () => void | Promise<void>;
}, storage: SupabaseAuthStorage, key: string): AuthRecoveryAdapter {
  const getLocalSession = async (): Promise<AuthAdapterResult> => {
    const raw = await storage.getItem(key);
    const session = parseStoredJsonWith(raw, parseAuthSessionLike);
    return { data: { session }, error: null };
  };
  return {
    getLocalSession,
    getSession: () => auth.getSession(),
    refreshSession: async () => {
      const before = (await getLocalSession()).data?.session;
      // SDK getSession may already refresh an expired/near-expiry JWT. Reuse
      // that rotation rather than invoking refreshSession's second rotation.
      const observed = await auth.getSession();
      if (observed.error) return observed;
      if (observed.data?.session && before
        && observed.data.session.refresh_token !== before.refresh_token) return observed;
      return auth.refreshSession();
    },
    invalidateSession: async expected => {
      const current = (await getLocalSession()).data?.session;
      if (current && (!expected || current.refresh_token !== expected.refresh_token
        || current.user?.id !== expected.user?.id || current.access_token !== expected.access_token)) return false;
      void auth.stopAutoRefresh();
      // No server logout or anonymous deletion. Remove only the rejected
      // credential; a new OAuth flow's verifier and durable drafts are retained.
      await storage.removeItem(key);
      return true;
    },
  };
}
