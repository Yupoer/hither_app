import type { AuthAdapterResult, AuthRecoveryAdapter, AuthSessionLike } from './authRecovery';
import type { SupabaseAuthStorage } from './authStorage';
import { isPlainRecord, parseStoredJsonWith } from '../utils/storedJson';

function isAuthSessionLike(value: unknown): value is AuthSessionLike {
  return isPlainRecord(value) && typeof value.access_token === 'string' && typeof value.refresh_token === 'string'
    && isPlainRecord(value.user) && typeof value.user.id === 'string';
}

export function createSupabaseAuthRecoveryAdapter(auth: {
  getSession: () => Promise<AuthAdapterResult>;
  refreshSession: () => Promise<AuthAdapterResult>;
  stopAutoRefresh: () => void | Promise<void>;
}, storage: SupabaseAuthStorage, key: string): AuthRecoveryAdapter {
  const getLocalSession = async (): Promise<AuthAdapterResult> => {
    const raw = await storage.getItem(key);
    const session = parseStoredJsonWith(raw, value => isAuthSessionLike(value) ? value : null);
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
