const mockAssertCurrentActor = jest.fn<Promise<void>, [string]>(async () => undefined);
const mockResumeInstallationCapabilities = jest.fn();
const mockRevokeInstallationCapabilities = jest.fn();
const mockChangeAuthSessionForActor = jest.fn((
  actorId: string,
  operation: (lease: { actorId: string; assertCurrent: () => Promise<void> }) => Promise<unknown>,
) => operation({ actorId, assertCurrent: () => mockAssertCurrentActor(actorId) }));
jest.mock('../api/installationCapabilities', () => ({
  assertCurrentAuthActor: mockAssertCurrentActor,
  changeAuthSession: (operation: () => Promise<unknown>) => operation(),
  changeAuthSessionForActor: mockChangeAuthSessionForActor,
  resumeInstallationCapabilities: mockResumeInstallationCapabilities,
  revokeInstallationCapabilities: mockRevokeInstallationCapabilities,
}));
jest.mock('../auth/callbacks', () => ({ beginAuthCallback: jest.fn(async () => 'https://hithera-legal.pages.dev/auth/callback?state=test'), cancelAuthCallback: jest.fn(), consumeAuthCallback: jest.fn() }));
const mockRpc = jest.fn();
const mockGetLocalAuthActor = jest.fn();
const mockSignOut = jest.fn();
const mockSignInAnonymously = jest.fn();
const mockSignInWithPassword = jest.fn();
const mockSignUp = jest.fn();
const mockUpdateUser = jest.fn();
const mockGetUser = jest.fn();
const mockSignInWithOAuth = jest.fn();
const mockSignInWithIdToken = jest.fn();
const mockLinkIdentity = jest.fn();
const mockSetSession = jest.fn();
const mockOpenAuth = jest.fn();
const mockGetQueryParams = jest.fn();
const mockAppleSignIn = jest.fn();
const mockUpsert = jest.fn();
const mockMaybeSingle = jest.fn();
const mockUpdateNickname = jest.fn();
const mockUpdateProfile = jest.fn();
const mockGetGoogleAuthCredentials = jest.fn();
let mockUsesNativeGoogle = true;

jest.mock('react', () => ({ useCallback: (fn: unknown) => fn, useRef: (current: unknown) => ({ current }) }));
jest.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
jest.mock('expo-web-browser', () => ({
  openAuthSessionAsync: (...args: unknown[]) => mockOpenAuth(...args),
}));
jest.mock('expo-auth-session', () => ({ makeRedirectUri: jest.fn(() => 'hither://auth/callback') }));
jest.mock('expo-auth-session/build/QueryParams', () => ({
  getQueryParams: (...args: unknown[]) => mockGetQueryParams(...args),
}));
jest.mock('expo-crypto', () => ({
  randomUUID: () => 'raw-nonce',
  digestStringAsync: jest.fn().mockResolvedValue('hashed-nonce'),
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
}));
jest.mock('expo-apple-authentication', () => ({
  signInAsync: (...args: unknown[]) => mockAppleSignIn(...args),
  AppleAuthenticationScope: { FULL_NAME: 0, EMAIL: 1 },
}));
jest.mock('../api/client', () => ({
  updateNickname: (...args: unknown[]) => mockUpdateNickname(...args),
  updateProfile: (...args: unknown[]) => mockUpdateProfile(...args),
  orThrow: (error: unknown) => {
    if (!error) return;
    const message = error && typeof error === 'object' && 'message' in error
      ? String((error as { message?: unknown }).message ?? 'Supabase operation failed')
      : String(error);
    throw new Error(message);
  },
}));
jest.mock('../state/googleSignIn', () => ({
  getGoogleAuthCredentials: (...args: unknown[]) => mockGetGoogleAuthCredentials(...args),
  get usesNativeGoogleSignIn() { return mockUsesNativeGoogle; },
}));
jest.mock('../api/supabase', () => ({
  supabase: {
    rpc: (...args: unknown[]) => mockRpc(...args),
    getLocalAuthActorId: () => mockGetLocalAuthActor(),
    auth: {
      signOut: (...args: unknown[]) => mockSignOut(...args),
      signInAnonymously: (...args: unknown[]) => mockSignInAnonymously(...args),
      signInWithPassword: (...args: unknown[]) => mockSignInWithPassword(...args),
      signUp: (...args: unknown[]) => mockSignUp(...args),
      updateUser: (...args: unknown[]) => mockUpdateUser(...args),
      getUser: (...args: unknown[]) => mockGetUser(...args),
      signInWithOAuth: (...args: unknown[]) => mockSignInWithOAuth(...args),
      linkIdentity: (...args: unknown[]) => mockLinkIdentity(...args),
      signInWithIdToken: (...args: unknown[]) => mockSignInWithIdToken(...args),
      setSession: (...args: unknown[]) => mockSetSession(...args),
      exchangeCodeForSession: jest.fn(),
    },
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: mockMaybeSingle }) }),
      upsert: mockUpsert,
    }),
  },
}));

import { useAuthFlow } from '../state/useAuthFlow';
import { GOOGLE_AUTH_STAGE_TIMEOUT_MS } from '../state/useAuthFlow';
import * as callbackFlow from '../auth/callbacks';

function invokingSetUser() {
  const seed = { id: 'u1', name: 'Ada', email: 'ada@example.test', provider: 'anonymous' as const };
  return jest.fn((next: unknown) => {
    if (typeof next === 'function') {
      return (next as (prev: typeof seed) => unknown)(seed);
    }
    return next;
  });
}

function makeFlow(overrides: Partial<Parameters<typeof useAuthFlow>[0]> = {}) {
  // This test invokes the hook-shaped service factory without rendering React.
  // eslint-disable-next-line react-hooks/rules-of-hooks
  return useAuthFlow({
    user: overrides.user ?? { id: 'u1', name: 'Ada', email: 'ada@example.test' },
    isAnonymous: overrides.isAnonymous ?? false,
    setUser: overrides.setUser ?? invokingSetUser(),
    setIsAnonymous: overrides.setIsAnonymous ?? jest.fn(),
    setIsPro: overrides.setIsPro ?? jest.fn(),
    setMembershipState: overrides.setMembershipState ?? jest.fn(),
  });
}

describe('useAuthFlow deleteAccount and signOut', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUsesNativeGoogle = true;
    mockRpc.mockResolvedValue({ error: null });
    mockGetLocalAuthActor.mockResolvedValue('u1');
    mockAssertCurrentActor.mockResolvedValue(undefined);
    mockRevokeInstallationCapabilities.mockResolvedValue(undefined);
    mockSignOut.mockResolvedValue({ error: null });
    mockMaybeSingle.mockResolvedValue({ data: { nickname: 'Ada' } });
    mockUpsert.mockResolvedValue({ error: null });
    mockUpdateNickname.mockResolvedValue('Ada');
    mockUpdateProfile.mockResolvedValue(undefined);
    mockGetGoogleAuthCredentials.mockResolvedValue({
      provider: 'google', idToken: 'google-id-token', accessToken: null, nonce: 'raw-google-nonce',
    });
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1', is_anonymous: false } }, error: null });
    mockUpdateUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null });
  });

  it.each(['signInWithGoogle', 'linkWithGoogle'] as const)('uses the installed SDK HTTPS callback option for hosted %s', async method => {
    mockUsesNativeGoogle = false;
    mockGetGoogleAuthCredentials.mockRejectedValueOnce({ code: 'google_native_unavailable' });
    mockSignInWithOAuth.mockResolvedValue({ data: { url: 'https://provider.test/authorize' }, error: null });
    mockLinkIdentity.mockResolvedValue({ data: { url: 'https://provider.test/authorize' }, error: null });
    mockOpenAuth.mockResolvedValue({ type: 'success', url: 'https://hithera-legal.pages.dev/auth/callback?state=test&code=pkce-code' });
    jest.mocked(callbackFlow.consumeAuthCallback).mockResolvedValue({ user: { id: 'u1', email: 'linked@example.test' }, recovery: false } as never);
    const flow = makeFlow();
    expect(await flow[method]()).toMatchObject({ id: 'u1' });
    expect(callbackFlow.beginAuthCallback).toHaveBeenCalledWith(...(
      method === 'linkWithGoogle' ? ['link', 'u1'] : ['oauth']
    ));
    expect(mockOpenAuth).toHaveBeenCalledWith('https://provider.test/authorize',
      'https://hithera-legal.pages.dev/auth/callback?state=test', { preferUniversalLinks: true });
    expect(callbackFlow.consumeAuthCallback).toHaveBeenCalledWith(expect.stringContaining('code=pkce-code'));
  });

  it('deleteAccount RPCs then local-signs-out registered users', async () => {
    const setUser = jest.fn();
    const setIsAnonymous = jest.fn();
    const setIsPro = jest.fn();
    const setMembershipState = jest.fn();
    const flow = makeFlow({
      isAnonymous: false,
      setUser,
      setIsAnonymous,
      setIsPro,
      setMembershipState,
    });

    await flow.deleteAccount();

    expect(mockRpc).toHaveBeenCalledWith('delete_anonymous_account');
    expect(mockSignOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(mockRpc.mock.invocationCallOrder[0]).toBeLessThan(mockSignOut.mock.invocationCallOrder[0]);
    expect(setUser).toHaveBeenCalledWith(null);
    expect(setIsAnonymous).toHaveBeenCalledWith(false);
    expect(setIsPro).toHaveBeenCalledWith(false);
    expect(setMembershipState).toHaveBeenCalledWith(null);
    expect(mockAssertCurrentActor).toHaveBeenNthCalledWith(1, 'u1');
    expect(mockAssertCurrentActor).toHaveBeenNthCalledWith(2, 'u1');
    expect(mockAssertCurrentActor.mock.invocationCallOrder[1]).toBeLessThan(mockRpc.mock.invocationCallOrder[0]);
  });

  it('deleteAccount keeps the session when the RPC fails', async () => {
    mockRpc.mockResolvedValueOnce({ error: { message: 'fk blocked' } });
    const setUser = jest.fn();
    const flow = makeFlow({ setUser, isAnonymous: false });

    await expect(flow.deleteAccount()).rejects.toThrow('fk blocked');
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(setUser).not.toHaveBeenCalled();
    await expect(flow.deleteAccount()).resolves.toBeUndefined();
    expect(mockRpc).toHaveBeenCalledTimes(2);
  });

  it('registered signOut only ends the session', async () => {
    const flow = makeFlow({ isAnonymous: false });
    await flow.signOut();
    expect(mockRpc).not.toHaveBeenCalled();
    expect(mockSignOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('rejects deletion if the actor changes before the server call', async () => {
    const actorChanged = Object.assign(new Error('The active account changed.'), { code: 'auth_actor_changed' });
    mockAssertCurrentActor.mockResolvedValueOnce(undefined).mockRejectedValueOnce(actorChanged);

    await expect(makeFlow().deleteAccount()).rejects.toBe(actorChanged);
    expect(mockRevokeInstallationCapabilities).toHaveBeenCalledTimes(1);
    expect(mockRpc).not.toHaveBeenCalled();
    expect(mockSignOut).not.toHaveBeenCalled();
  });

  it('keeps local identity when durable logout rejects', async () => {
    const failure = new Error('session deletion failed');
    mockSignOut.mockRejectedValueOnce(failure);
    const setUser = jest.fn();
    const setIsAnonymous = jest.fn();
    const setIsPro = jest.fn();
    const setMembershipState = jest.fn();
    const flow = makeFlow({ setUser, setIsAnonymous, setIsPro, setMembershipState });

    await expect(flow.signOut()).rejects.toBe(failure);

    expect(setUser).not.toHaveBeenCalled();
    expect(setIsAnonymous).not.toHaveBeenCalled();
    expect(setIsPro).not.toHaveBeenCalled();
    expect(setMembershipState).not.toHaveBeenCalled();

    mockGetLocalAuthActor.mockResolvedValue(null);
    await expect(flow.signOut()).resolves.toBeUndefined();
    expect(mockAssertCurrentActor).toHaveBeenCalledTimes(2);
    expect(mockRevokeInstallationCapabilities).toHaveBeenCalledTimes(1);
    expect(mockRpc).not.toHaveBeenCalled();
    expect(mockSignOut).toHaveBeenCalledTimes(2);
    expect(setUser).toHaveBeenCalledWith(null);
  });

  it.each([
    ['deleteAccount', false],
    ['signOut', true],
  ] as const)('retries only local cleanup after %s removed the account', async (endSession, isAnonymous) => {
    const failure = new Error('session deletion failed');
    mockSignOut.mockRejectedValueOnce(failure);
    const setUser = jest.fn();
    const setIsAnonymous = jest.fn();
    const setIsPro = jest.fn();
    const setMembershipState = jest.fn();
    const flow = makeFlow({ isAnonymous, setUser, setIsAnonymous, setIsPro, setMembershipState });

    await expect(flow[endSession]()).rejects.toBe(failure);
    expect(setUser).not.toHaveBeenCalled();
    expect(setIsAnonymous).not.toHaveBeenCalled();
    expect(setIsPro).not.toHaveBeenCalled();
    expect(setMembershipState).not.toHaveBeenCalled();

    mockGetLocalAuthActor.mockResolvedValue(null);
    await expect(flow[endSession]()).resolves.toBeUndefined();
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(mockRpc).toHaveBeenCalledWith('delete_anonymous_account');
    expect(mockRevokeInstallationCapabilities).toHaveBeenCalledTimes(1);
    expect(mockSignOut).toHaveBeenCalledTimes(2);
    expect(setUser).toHaveBeenCalledWith(null);
    expect(setIsAnonymous).toHaveBeenCalledWith(false);
    expect(setIsPro).toHaveBeenCalledWith(false);
    expect(setMembershipState).toHaveBeenCalledWith(null);
  });

  it('rejects a local deletion retry when a different account is now signed in', async () => {
    mockSignOut.mockRejectedValueOnce(new Error('session deletion failed'));
    const setUser = jest.fn();
    const flow = makeFlow({ setUser });
    await expect(flow.deleteAccount()).rejects.toThrow('session deletion failed');

    mockGetLocalAuthActor.mockResolvedValue('replacement');
    await expect(flow.deleteAccount()).rejects.toMatchObject({ code: 'auth_actor_changed' });
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(mockRevokeInstallationCapabilities).toHaveBeenCalledTimes(1);
    expect(mockSignOut).toHaveBeenCalledTimes(1);
    expect(callbackFlow.cancelAuthCallback).toHaveBeenCalledTimes(1);
    expect(setUser).not.toHaveBeenCalled();
  });

  it('anonymous signOut still permanently deletes via the same RPC', async () => {
    const flow = makeFlow({ isAnonymous: true });
    await flow.signOut();
    expect(mockRpc).toHaveBeenCalledWith('delete_anonymous_account');
    expect(mockSignOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(mockAssertCurrentActor).toHaveBeenNthCalledWith(2, 'u1');
  });

  it('covers neighboring auth helpers so changed-function coverage stays honest', async () => {
    mockSignInAnonymously.mockResolvedValue({ data: { user: { id: 'anon-1' } }, error: null });
    mockSignInWithPassword.mockResolvedValue({
      data: { user: { id: 'u2', email: 'a@b.c' } },
      error: null,
    });
    mockSignUp.mockResolvedValue({
      data: { session: {}, user: { id: 'u3', email: 'c@d.e' } },
      error: null,
    });
    mockSignInWithIdToken.mockResolvedValue({ data: null, error: { message: 'oauth off' } });
    mockLinkIdentity.mockResolvedValue({ data: null, error: { message: 'link off' } });

    const flow = makeFlow();
    await expect(flow.signIn({ name: 'Guest' })).resolves.toMatchObject({ id: 'anon-1' });
    await expect(flow.signInWithEmail({ email: 'a@b.c', password: 'secret1' })).resolves.toMatchObject({
      id: 'u2',
    });
    await expect(
    flow.signUpWithEmail({ email: 'c@d.e', password: 'secret1' }),
    ).resolves.toMatchObject({ status: 'signed_in', user: { id: 'u3' } });
    await expect(flow.signInWithGoogle()).rejects.toThrow('oauth off');
    expect(mockSignInWithIdToken).toHaveBeenCalledWith({
      provider: 'google',
      token: 'google-id-token',
      nonce: 'raw-google-nonce',
    });
    await expect(flow.linkWithGoogle()).rejects.toThrow('link off');
    await expect(flow.linkWithApple()).rejects.toThrow();
    await flow.updateNickname('Ada');
    await flow.updateProfile({ nickname: 'Ada' });
    await flow.upgradeToEmailAccount('ada@example.test', 'secret1');
    expect(mockUpdateUser).toHaveBeenLastCalledWith({ password: 'secret1' });
  });

  it('completes Google sign-in with the native ID token and preserves the profile', async () => {
    mockSignInWithIdToken.mockResolvedValue({
      data: {
        user: {
          id: 'google-u1',
          email: 'google@example.test',
          app_metadata: { provider: 'google' },
          user_metadata: { name: 'Google User' },
        },
      },
      error: null,
    });
    const setUser = jest.fn();
    const flow = makeFlow({ setUser });

    await expect(flow.signInWithGoogle()).resolves.toMatchObject({
      id: 'google-u1',
      email: 'google@example.test',
      provider: 'google',
    });
    expect(mockSignInWithIdToken).toHaveBeenCalledWith({
      provider: 'google',
      token: 'google-id-token',
      nonce: 'raw-google-nonce',
    });
    expect(mockSignInWithOAuth).not.toHaveBeenCalled();
    expect(setUser).toHaveBeenCalledWith(expect.objectContaining({ id: 'google-u1' }));
  });

  it('passes the native Google access token with the ID token to Supabase', async () => {
    mockGetGoogleAuthCredentials.mockResolvedValueOnce({
      provider: 'google',
      idToken: 'google-id-token',
      accessToken: 'google-access-token',
      nonce: 'raw-google-nonce',
    });
    mockSignInWithIdToken.mockResolvedValueOnce({
      data: {
        user: {
          id: 'google-u2',
          email: 'google2@example.test',
          app_metadata: { provider: 'google' },
        },
      },
      error: null,
    });
    const flow = makeFlow();

    await expect(flow.signInWithGoogle()).resolves.toMatchObject({ id: 'google-u2' });
    expect(mockSignInWithIdToken).toHaveBeenCalledWith({
      provider: 'google',
      token: 'google-id-token',
      nonce: 'raw-google-nonce',
      access_token: 'google-access-token',
    });
  });

  it('classifies a Supabase Google token-exchange rejection separately', async () => {
    mockSignInWithIdToken.mockResolvedValueOnce({
      data: null,
      error: { code: 'invalid_token', status: 400, message: 'invalid audience' },
    });

    await expect(makeFlow().signInWithGoogle()).rejects.toMatchObject({
      code: 'google_token_exchange_failed',
      message: expect.stringContaining('invalid audience'),
    });
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it('keeps a known Supabase code from the Google token exchange', async () => {
    mockSignInWithIdToken.mockResolvedValueOnce({
      data: null,
      error: { code: 'provider_disabled', status: 400, message: 'Provider is not enabled' },
    });

    await expect(makeFlow().signInWithGoogle()).rejects.toMatchObject({ code: 'provider_disabled', status: 400 });
  });

  it('classifies a Supabase Google network failure separately', async () => {
    mockSignInWithIdToken.mockResolvedValueOnce({
      data: null,
      error: { code: 'NETWORK_ERROR', message: 'network unavailable' },
    });

    await expect(makeFlow().signInWithGoogle()).rejects.toMatchObject({
      code: 'google_token_exchange_network',
      message: expect.stringContaining('network unavailable'),
    });
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it('classifies an empty Supabase token-exchange response without throwing', async () => {
    mockSignInWithIdToken.mockResolvedValueOnce({ data: null, error: null });

    await expect(makeFlow().signInWithGoogle()).rejects.toMatchObject({
      code: 'google_token_exchange_failed',
    });
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it('classifies profile bootstrap failures after a successful token exchange', async () => {
    mockSignInWithIdToken.mockResolvedValueOnce({
      data: {
        user: {
          id: 'google-profile-failure',
          email: 'profile-failure@example.test',
          app_metadata: { provider: 'google' },
        },
      },
      error: null,
    });
    mockMaybeSingle.mockResolvedValueOnce({
      data: null,
      error: { code: 'PGRST001', message: 'profile lookup unavailable' },
    });

    await expect(makeFlow().signInWithGoogle()).rejects.toMatchObject({
      code: 'google_profile_bootstrap_failed',
      message: expect.stringContaining('profile lookup unavailable'),
    });
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it('classifies profile bootstrap network failures separately', async () => {
    mockSignInWithIdToken.mockResolvedValueOnce({
      data: {
        user: {
          id: 'google-profile-network',
          email: 'profile-network@example.test',
          app_metadata: { provider: 'google' },
        },
      },
      error: null,
    });
    mockMaybeSingle.mockResolvedValueOnce({
      data: null,
      error: { code: 'NETWORK_ERROR', message: 'profile network unavailable' },
    });

    await expect(makeFlow().signInWithGoogle()).rejects.toMatchObject({
      code: 'google_profile_bootstrap_network',
      message: expect.stringContaining('profile network unavailable'),
    });
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it('keeps a real Google exchange timeout distinct from generic auth failure', async () => {
    mockSignInWithIdToken.mockRejectedValueOnce({
      name: 'AbortError',
      code: 'ETIMEDOUT',
      message: 'request timed out',
    });

    await expect(makeFlow().signInWithGoogle()).rejects.toMatchObject({
      code: 'google_token_exchange_timeout',
      message: 'Google verification timed out. Check your connection and try again.',
    });
  });

  it('reports a stage timeout when the Supabase exchange never settles', async () => {
    jest.useFakeTimers();
    try {
      mockSignInWithIdToken.mockReturnValueOnce(new Promise(() => undefined));
      const pending = makeFlow().signInWithGoogle();
      const result = expect(pending).rejects.toMatchObject({
        code: 'google_token_exchange_timeout',
        message: 'Google verification timed out. Check your connection and try again.',
      });

      await jest.advanceTimersByTimeAsync(GOOGLE_AUTH_STAGE_TIMEOUT_MS);

      await result;
    } finally {
      jest.useRealTimers();
    }
  });

  it('returns null when native Google account selection is cancelled', async () => {
    mockGetGoogleAuthCredentials.mockResolvedValueOnce(null);
    await expect(makeFlow().signInWithGoogle()).resolves.toBeNull();
    expect(mockSignInWithIdToken).not.toHaveBeenCalled();
  });

  it('does not fall back to the hosted project prompt on iOS native failure', async () => {
    mockGetGoogleAuthCredentials.mockRejectedValueOnce({
      code: 'google_native_unavailable',
      message: 'native module missing',
    });
    await expect(makeFlow().signInWithGoogle()).rejects.toMatchObject({
      code: 'google_native_unavailable',
    });
    expect(mockSignInWithOAuth).not.toHaveBeenCalled();
  });

  it('links Google natively with nonce without replacing the existing account UID', async () => {
    mockLinkIdentity.mockResolvedValueOnce({
      data: { user: { id: 'u1', email: 'linked@example.test' } },
      error: null,
    });
    const setUser = jest.fn();
    const flow = makeFlow({ setUser, user: { id: 'u1', name: 'Ada', email: '' } });

    await expect(flow.linkWithGoogle()).resolves.toMatchObject({
      id: 'u1',
      email: 'linked@example.test',
      provider: 'google',
    });
    expect(mockLinkIdentity).toHaveBeenCalledWith({
      provider: 'google',
      token: 'google-id-token',
      nonce: 'raw-google-nonce',
    });
    expect(mockResumeInstallationCapabilities).toHaveBeenCalled();
    expect(mockOpenAuth).not.toHaveBeenCalled();
    expect(mockChangeAuthSessionForActor).toHaveBeenCalledWith('u1', expect.any(Function));
    const updater = setUser.mock.calls[0][0] as (previous: { id: string }) => unknown;
    expect(updater({ id: 'u1' })).toEqual(expect.objectContaining({ id: 'u1' }));
    expect(updater({ id: 'account-b' })).toEqual({ id: 'account-b' });
  });

  it.each(['linkWithGoogle', 'linkWithApple'] as const)(
    'rejects a %s result for an account other than the initiator',
    async method => {
      mockLinkIdentity.mockResolvedValueOnce({
        data: { user: { id: 'account-b', email: 'other@example.test' } },
        error: null,
      });
      mockAppleSignIn.mockResolvedValue({
        identityToken: 'apple.jwt',
        email: 'other@example.test',
      });
      const setUser = jest.fn();

      await expect(makeFlow({ setUser })[method]()).rejects.toMatchObject({
        code: 'auth_actor_changed',
      });
      expect(setUser).not.toHaveBeenCalled();
    },
  );

  it('rejects a link when the refreshed session belongs to another account', async () => {
    mockLinkIdentity.mockResolvedValueOnce({
      data: { user: { id: 'u1', email: 'linked@example.test' } },
      error: null,
    });
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: 'account-b', is_anonymous: false } },
      error: null,
    });
    const setUser = jest.fn();

    await expect(makeFlow({ setUser }).linkWithGoogle()).rejects.toMatchObject({
      code: 'auth_actor_changed',
    });
    expect(setUser).not.toHaveBeenCalled();
  });

  it('links Google/Apple and applies profile updaters on success and RPC reject', async () => {
    mockLinkIdentity.mockResolvedValue({
      data: { user: { id: 'u1', email: 'g@example.test' } },
      error: null,
    });
    mockAppleSignIn.mockResolvedValue({
      identityToken: 'apple.jwt',
      email: 'a@example.test',
    });

    const googleFlow = makeFlow();
    await expect(googleFlow.linkWithGoogle()).resolves.toMatchObject({
      email: 'g@example.test',
      provider: 'google',
    });
    expect(mockLinkIdentity).toHaveBeenCalledWith({
      provider: 'google',
      token: 'google-id-token',
      nonce: 'raw-google-nonce',
    });
    expect(mockOpenAuth).not.toHaveBeenCalled();

    mockRpc.mockRejectedValueOnce(new Error('already cleared'));
    mockLinkIdentity.mockResolvedValue({
      data: { user: { id: 'u1', email: 'a@example.test' } },
      error: null,
    });
    const appleFlow = makeFlow();
    await expect(appleFlow.linkWithApple()).resolves.toMatchObject({
      email: 'a@example.test',
      provider: 'apple',
    });

    mockRpc.mockRejectedValueOnce(new Error('already cleared'));
    const upgradeFlow = makeFlow();
    await upgradeFlow.upgradeToEmailAccount('ada@example.test', 'secret1');
    expect(mockUpdateUser).toHaveBeenLastCalledWith({ password: 'secret1' });
    expect(mockChangeAuthSessionForActor).toHaveBeenCalledWith('u1', expect.any(Function));
    await upgradeFlow.updateProfile({ nickname: 'Ada', avatar: 'fox' });
  });
});
