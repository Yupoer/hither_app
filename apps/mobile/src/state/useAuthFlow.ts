import { useCallback, useRef } from 'react';
import * as WebBrowser from 'expo-web-browser';
import { beginAuthCallback, consumeAuthCallback, cancelAuthCallback } from '../auth/callbacks';
import {
  assertCurrentAuthActor,
  changeAuthSession,
  changeAuthSessionForActor,
  resumeInstallationCapabilities,
  revokeInstallationCapabilities,
  type AuthActorLease,
} from '../api/installationCapabilities';
import * as AppleAuthentication from 'expo-apple-authentication';
import * as Crypto from 'expo-crypto';
import { supabase } from '../api/supabase';
import {
  updateNickname as updateNicknameApi,
  updateProfile as updateProfileApi,
  orThrow,
} from '../api/client';
import {
  normalizeAccountPreferences,
  type AccountPreferences,
  type User,
} from '../types';
import {
  AuthFlowError,
  type EmailSignUpResult,
  toAuthFlowError,
} from '../auth/types';
import type { Membership } from './SessionContext';
import { displayMemberAvatar } from '../constants/avatars';
import {
  getGoogleAuthCredentials,
  usesNativeGoogleSignIn,
} from './googleSignIn';
import type { GoogleAuthCredentials } from './googleSignInTypes';

// Keep the shared 15s UI action timeout as the final safety net, but report
// which Google stage stalled first so a token/profile issue is not shown as a
// generic connectivity error.
export const GOOGLE_AUTH_STAGE_TIMEOUT_MS = 12_000;

type SupabaseAuthUser = {
  id: string;
  email?: string | null;
  is_anonymous?: boolean;
  app_metadata?: { provider?: string };
  user_metadata?: Record<string, unknown>;
  identities?: unknown[] | null;
};

type GoogleAuthStage = 'token_exchange' | 'profile_bootstrap';

function requireAuthActor(
  authUser: SupabaseAuthUser | null | undefined,
  actorId: string,
): SupabaseAuthUser {
  if (!authUser || authUser.id !== actorId) {
    throw new AuthFlowError(
      'The active account changed. Please try again.',
      'auth_actor_changed',
    );
  }
  return authUser;
}

async function linkedUserForActor(
  initiatingUser: User,
  linkedUser: SupabaseAuthUser,
  provider: 'google' | 'apple',
  fallbackEmail: string | null | undefined,
  lease: AuthActorLease,
): Promise<{ nextUser: User; stillAnonymous: boolean }> {
  const actorId = initiatingUser.id;
  const linkedActor = requireAuthActor(linkedUser, actorId);
  await lease.assertCurrent();
  await supabase.rpc('clear_anonymous_expiry_if_registered', {
    p_uid: actorId,
  }).then(() => undefined, () => undefined);

  const { data: refreshed, error } = await supabase.auth.getUser();
  if (error) throw toAuthFlowError(error, `${provider === 'google' ? 'Google' : 'Apple'} linking failed.`);
  const refreshedActor = requireAuthActor(refreshed.user, actorId);
  await lease.assertCurrent();
  const stillAnonymous = !!refreshedActor.is_anonymous;
  return {
    nextUser: {
      ...initiatingUser,
      email: linkedActor.email ?? fallbackEmail ?? initiatingUser.email,
      provider: stillAnonymous ? initiatingUser.provider : provider,
      anonymousExpiresAt: stillAnonymous ? initiatingUser.anonymousExpiresAt : undefined,
    },
    stillAnonymous,
  };
}

function safeGoogleErrorCode(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const code = value.trim();
  return /^[A-Za-z0-9_.-]{1,64}$/.test(code) ? code : undefined;
}

function isGoogleNetworkTimeout(error: unknown): boolean {
  const candidate = error as {
    code?: unknown;
    name?: unknown;
    message?: unknown;
    status?: unknown;
  } | null;
  const code = typeof candidate?.code === 'string' ? candidate.code : '';
  const name = typeof candidate?.name === 'string' ? candidate.name : '';
  const message = typeof candidate?.message === 'string' ? candidate.message : '';
  return candidate?.status === 408
    || ['ETIMEDOUT', 'ECONNABORTED', 'UND_ERR_CONNECT_TIMEOUT'].includes(code.toUpperCase())
    || name === 'AbortError'
    || /(?:timed?\s*out|timeout)/i.test(message);
}

function isGoogleNetworkFailure(error: unknown): boolean {
  const candidate = error as { code?: unknown; message?: unknown } | null;
  const code = typeof candidate?.code === 'string' ? candidate.code : '';
  const message = typeof candidate?.message === 'string' ? candidate.message : '';
  return /network|offline|failed to fetch|connection/i.test(`${code} ${message}`);
}

function toGoogleStageError(error: unknown, stage: GoogleAuthStage): AuthFlowError {
  const fallback = stage === 'token_exchange'
    ? 'Unable to verify your Google account.'
    : 'Unable to finish setting up your Google profile.';
  const normalized = toAuthFlowError(error, fallback);
  const timeout = isGoogleNetworkTimeout(error) || isGoogleNetworkTimeout(normalized);
  const network = !timeout && (isGoogleNetworkFailure(error) || isGoogleNetworkFailure(normalized));
  const stageCode = stage === 'token_exchange' ? 'token_exchange' : 'profile_bootstrap';
  const code = `google_${stageCode}_${timeout ? 'timeout' : network ? 'network' : 'failed'}`;
  const message = timeout
    ? stage === 'token_exchange'
      ? 'Google verification timed out. Check your connection and try again.'
      : 'Google profile setup timed out. Check your connection and try again.'
    : normalized.message === fallback
      ? fallback
      : `${fallback} ${normalized.message}`;
  return new AuthFlowError(message, code, normalized.status);
}

function withGoogleStageTimeout<T>(
  operation: Promise<T>,
  stage: GoogleAuthStage,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timeoutId = setTimeout(() => {
      reject(toGoogleStageError(
        new AuthFlowError('Google request timed out.', 'ETIMEDOUT'),
        stage,
      ));
    }, GOOGLE_AUTH_STAGE_TIMEOUT_MS);
    operation.then(
      (value) => {
        clearTimeout(timeoutId);
        resolve(value);
      },
      (error) => {
        clearTimeout(timeoutId);
        reject(error);
      },
    );
  });
}

function googleTokenCredentials(credentials: GoogleAuthCredentials) {
  return {
    provider: 'google' as const,
    token: credentials.idToken,
    ...(credentials.accessToken ? { access_token: credentials.accessToken } : {}),
    ...(credentials.nonce ? { nonce: credentials.nonce } : {}),
  };
}

async function materializeUser(
  authUser: SupabaseAuthUser,
  nickname?: string,
  googleStage?: 'profile_bootstrap',
): Promise<User> {
  try {
    const meta = authUser.user_metadata ?? {};
    const { data: existing, error: profileReadError } = await supabase
      .from('profiles')
      .select('nickname, avatar, preferences')
      .eq('id', authUser.id)
      .maybeSingle();
    if (profileReadError) throw profileReadError;
    const existingRow = existing as {
      nickname?: string;
      avatar?: string | null;
      preferences?: unknown;
    } | null;
    const metadataName =
      (typeof meta.full_name === 'string' && meta.full_name) ||
      (typeof meta.name === 'string' && meta.name) ||
      (typeof meta.nickname === 'string' && meta.nickname) ||
      '';
    const name =
      nickname?.trim() ||
      existingRow?.nickname ||
      metadataName ||
      authUser.email?.split('@')[0] ||
      '';
    const { error: profileError } = await supabase
      .from('profiles')
      .upsert({ id: authUser.id, nickname: name }, { onConflict: 'id' });
    if (profileError) throw profileError;
    return {
      id: authUser.id,
      name,
      email: authUser.email ?? '',
      avatar: displayMemberAvatar(existingRow?.avatar, authUser.id).emoji,
      provider: authUser.app_metadata?.provider,
      preferences: normalizeAccountPreferences(existingRow?.preferences),
    };
  } catch (error) {
    if (googleStage) throw toGoogleStageError(error, googleStage);
    throw toAuthFlowError(error, 'Unable to save your profile.');
  }
}

export interface UseAuthFlowParams {
  user: User | null;
  isAnonymous?: boolean;
  setUser: React.Dispatch<React.SetStateAction<User | null>>;
  setIsAnonymous: React.Dispatch<React.SetStateAction<boolean>>;
  setIsPro: React.Dispatch<React.SetStateAction<boolean>>;
  setMembershipState: React.Dispatch<React.SetStateAction<Membership | null>>;
}

export function useAuthFlow({
  user,
  isAnonymous = false,
  setUser,
  setIsAnonymous,
  setIsPro,
  setMembershipState,
}: UseAuthFlowParams) {
  const profileWriteRevisions = useRef({ name: 0, avatar: 0, avatarColor: 0, preferences: 0 });
  const pendingSessionCleanup = useRef<{ actorId: string | null; accountDeleted: boolean } | null>(null);
  const captureProfileRead = useCallback(() => {
    const started = profileWriteRevisions.current;
    return (previous: User | null, incoming: User): User => {
      if (previous?.id !== incoming.id) return incoming;
      const latest = profileWriteRevisions.current;
      return {
        ...incoming,
        ...(started.name !== latest.name ? { name: previous.name } : {}),
        ...(started.avatar !== latest.avatar ? { avatar: previous.avatar } : {}),
        ...(started.avatarColor !== latest.avatarColor ? { avatarColor: previous.avatarColor } : {}),
        ...(started.preferences !== latest.preferences ? { preferences: previous.preferences } : {}),
      };
    };
  }, []);

  const signIn = useCallback(
    async ({ name }: { name: string; email?: string }): Promise<User> => {
      const nickname = name.trim();
      const { data, error } = await changeAuthSession(() => supabase.auth.signInAnonymously());
      if (error) throw toAuthFlowError(error, '匿名登入失敗');
      if (!data.user) throw new AuthFlowError('匿名登入失敗', 'auth_user_missing');
      const userId = data.user.id;
      const { error: profileError } = await supabase
        .from('profiles')
        .upsert({ id: userId, nickname }, { onConflict: 'id' });
      if (profileError) throw toAuthFlowError(profileError, 'Unable to save your profile.');
      const nextUser: User = { id: userId, name: nickname, email: '' };
      resumeInstallationCapabilities();
      setUser(nextUser);
      setIsAnonymous(true);
      return nextUser;
    },
    [setUser, setIsAnonymous],
  );

  const signInWithGoogle = useCallback(
    async (nickname?: string): Promise<User | null> => {
      let authUser: SupabaseAuthUser | null = null;
      try {
        const credentials = await getGoogleAuthCredentials();
        if (!credentials) return null;
        console.log('[auth][google] token_exchange_started', {
          hasIdToken: Boolean(credentials.idToken),
          hasAccessToken: Boolean(credentials.accessToken),
        });
        let data: { user?: SupabaseAuthUser | null } | null | undefined;
        let error: unknown;
        try {
          const exchange = changeAuthSession(() => supabase.auth.signInWithIdToken(
            googleTokenCredentials(credentials),
          ));
          ({ data, error } = await withGoogleStageTimeout(exchange, 'token_exchange'));
        } catch (exchangeError) {
          throw toGoogleStageError(exchangeError, 'token_exchange');
        }
        if (error || !data?.user) {
          throw toGoogleStageError(error, 'token_exchange');
        }
        console.log('[auth][google] token_exchange_completed', {
          hasUser: Boolean(data.user),
        });
        authUser = data.user;
      } catch (error) {
        const candidate = error as { code?: unknown; message?: unknown } | null;
        console.warn('[auth][google] token_exchange_failed', {
          code: safeGoogleErrorCode(candidate?.code),
        });
        // Android retains the hosted fallback because the native Google module
        // is iOS-only in this release. iOS must never fall back to the
        // Supabase project host, which is what caused the misleading system
        // prompt and the redirect_uri_mismatch screen.
        if (!usesNativeGoogleSignIn && (error as { code?: string }).code === 'google_native_unavailable') {
          const redirectTo = await beginAuthCallback('oauth');
          const { data, error: oauthError } = await supabase.auth.signInWithOAuth({
            provider: 'google',
            options: {
              redirectTo,
              skipBrowserRedirect: true,
              queryParams: { prompt: 'select_account' },
            },
          });
          if (oauthError || !data?.url) {
            throw toAuthFlowError(oauthError, 'Google Sign-In failed.');
          }
          const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo, { preferUniversalLinks: true });
          if (result.type !== 'success') { await cancelAuthCallback(); return null; }

          const session = await consumeAuthCallback(result.url);
          if (!session?.user) throw new AuthFlowError('Google callback was rejected.', 'auth_callback_rejected');
          authUser = session.user;
        } else {
          throw toAuthFlowError(error, 'Google Sign-In failed.');
        }
      }

      if (!authUser) return null;
      console.log('[auth][google] profile_bootstrap_started', { hasUser: true });
      const nextUser = await withGoogleStageTimeout(
        materializeUser(authUser, nickname, 'profile_bootstrap'),
        'profile_bootstrap',
      );
      console.log('[auth][google] profile_bootstrap_completed', { hasUser: true });
      resumeInstallationCapabilities();
      setUser(nextUser);
      setIsAnonymous(false);
      return nextUser;
    },
    [setUser, setIsAnonymous],
  );

  const signInWithApple = useCallback(async (): Promise<User | null> => {
    try {
      const rawNonce = Crypto.randomUUID();
      const hashedNonce = await Crypto.digestStringAsync(
        Crypto.CryptoDigestAlgorithm.SHA256,
        rawNonce,
      );
      const credential = await AppleAuthentication.signInAsync({
        nonce: hashedNonce,
        requestedScopes: [
          AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
          AppleAuthentication.AppleAuthenticationScope.EMAIL,
        ],
      });
      if (!credential.identityToken) {
        throw new AuthFlowError('Apple did not return an identity token.', 'apple_token_missing');
      }
      const identityToken = credential.identityToken;

      const { data, error } = await changeAuthSession(() => supabase.auth.signInWithIdToken({
        provider: 'apple',
        token: identityToken,
        nonce: rawNonce,
      }));
      if (error || !data.user) {
        throw toAuthFlowError(error, 'Apple Sign-In failed.');
      }

      const authUser = data.user;
      const { data: existing } = await supabase
        .from('profiles')
        .select('nickname, avatar, preferences')
        .eq('id', authUser.id)
        .maybeSingle();
      const existingRow = existing as {
        nickname?: string;
        avatar?: string | null;
        preferences?: unknown;
      } | null;
      const appleName = [
        credential.fullName?.givenName,
        credential.fullName?.middleName,
        credential.fullName?.familyName,
      ].filter(Boolean).join(' ');
      const name = appleName
        || existingRow?.nickname
        || authUser.email?.split('@')[0]
        || credential.email?.split('@')[0]
        || 'Apple User';

      if (appleName) {
        const savedMetadata = await changeAuthSession(async () => {
          const { data: { session }, error: sessionError } = await supabase.auth.getSession();
          if (sessionError) throw toAuthFlowError(sessionError, 'Unable to save your profile.');
          if (session?.user.id !== authUser.id) return false;
          const { error: metadataError } = await supabase.auth.updateUser({
            data: {
              full_name: appleName,
              given_name: credential.fullName?.givenName,
              family_name: credential.fullName?.familyName,
            },
          });
          if (metadataError) throw toAuthFlowError(metadataError, 'Unable to save your profile.');
          return true;
        }, false);
        if (!savedMetadata) return null;
      }
      const { error: profileError } = await supabase
        .from('profiles')
        .upsert({ id: authUser.id, nickname: name }, { onConflict: 'id' });
      if (profileError) throw toAuthFlowError(profileError, 'Unable to save your profile.');

      const nextUser: User = {
        id: authUser.id,
        name,
        email: authUser.email ?? credential.email ?? '',
        avatar: displayMemberAvatar(existingRow?.avatar, authUser.id).emoji,
        provider: authUser.app_metadata?.provider ?? 'apple',
        preferences: normalizeAccountPreferences(existingRow?.preferences),
      };
      setUser(previous => previous?.id === authUser.id ? nextUser : previous);
      return nextUser;
    } catch (error) {
      if ((error as { code?: string }).code === 'ERR_REQUEST_CANCELED') return null;
      throw error;
    }
  }, [setUser]);

  const linkWithGoogle = useCallback(async (): Promise<User | null> => {
    if (!user) throw new Error('No active account to link');

    let useHostedFallback = false;
    try {
      const credentials = await getGoogleAuthCredentials();
      if (!credentials) return null;
      const { idToken: token, accessToken, nonce } = credentials;
      return await changeAuthSessionForActor(user.id, async (lease) => {
        const linked = await supabase.auth.linkIdentity({
          provider: 'google',
          token,
          ...(accessToken ? { access_token: accessToken } : {}),
          ...(nonce ? { nonce } : {}),
        });
        if (linked.error || !linked.data.user) {
          throw toAuthFlowError(linked.error, 'Google linking failed.');
        }
        const { nextUser, stillAnonymous } = await linkedUserForActor(
          user,
          linked.data.user,
          'google',
          undefined,
          lease,
        );
        resumeInstallationCapabilities();
        setUser(previous => previous?.id === user.id ? nextUser : previous);
        setIsAnonymous(stillAnonymous);
        return nextUser;
      });
    } catch (error) {
      // Native iOS linking must not reopen the Supabase-hosted prompt. Android
      // can retain its existing browser flow until its native module is built.
      if (!usesNativeGoogleSignIn && (error as { code?: string }).code === 'google_native_unavailable') {
        useHostedFallback = true;
      } else {
        throw toAuthFlowError(error, 'Google linking failed.');
      }
    }

    if (useHostedFallback) {
      const { data, error, redirectTo } = await changeAuthSessionForActor(user.id, async (lease) => {
        const redirectTo = await beginAuthCallback('link', lease.actorId);
        await lease.assertCurrent();
        const linked = await supabase.auth.linkIdentity({
          provider: 'google',
          options: {
            redirectTo,
            skipBrowserRedirect: true,
            queryParams: { prompt: 'select_account' },
          },
        });
        return { ...linked, redirectTo };
      });
      if (error || !data?.url) {
        throw toAuthFlowError(error, 'Google linking failed.');
      }

      const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo, { preferUniversalLinks: true });
      if (result.type !== 'success') { await cancelAuthCallback(); return null; }

      const session = await consumeAuthCallback(result.url);
      if (!session?.user || session.user.id !== user.id) {
        throw new AuthFlowError('Google linking callback was rejected.', 'auth_callback_rejected');
      }
      return changeAuthSessionForActor(user.id, async (lease) => {
        const { nextUser, stillAnonymous } = await linkedUserForActor(
          user,
          session.user,
          'google',
          undefined,
          lease,
        );
        setUser(previous => previous?.id === user.id ? nextUser : previous);
        setIsAnonymous(stillAnonymous);
        return nextUser;
      });
    }
    return null;
  }, [setIsAnonymous, setUser, user]);

  const linkWithApple = useCallback(async (): Promise<User | null> => {
    if (!user) throw new Error('No active account to link');
    try {
      const rawNonce = Crypto.randomUUID();
      const hashedNonce = await Crypto.digestStringAsync(
        Crypto.CryptoDigestAlgorithm.SHA256,
        rawNonce,
      );
      const credential = await AppleAuthentication.signInAsync({
        nonce: hashedNonce,
        requestedScopes: [
          AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
          AppleAuthentication.AppleAuthenticationScope.EMAIL,
        ],
      });
      const { identityToken } = credential;
      if (!identityToken) throw new Error('Apple linking failed');

      return await changeAuthSessionForActor(user.id, async (lease) => {
        const { data, error } = await supabase.auth.linkIdentity({
          provider: 'apple',
          token: identityToken,
          nonce: rawNonce,
        });
        if (error) throw toAuthFlowError(error, 'Apple linking failed');
        if (!data.user) throw new AuthFlowError('Apple linking failed', 'auth_user_missing');

        const { nextUser, stillAnonymous } = await linkedUserForActor(
          user,
          data.user,
          'apple',
          credential.email,
          lease,
        );
        resumeInstallationCapabilities();
        setUser(previous => previous?.id === user.id ? nextUser : previous);
        setIsAnonymous(stillAnonymous);
        return nextUser;
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'ERR_REQUEST_CANCELED') return null;
      throw error;
    }
  }, [setIsAnonymous, setUser, user]);

  const signInWithEmail = useCallback(
    async ({ email, password }: { email: string; password: string }): Promise<User> => {
      const { data, error } = await changeAuthSession(() => supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      }));
      if (error || !data.user) {
        throw toAuthFlowError(error, 'Email sign-in failed.');
      }
      const userId = data.user.id;
      const { data: profile } = await supabase
        .from('profiles')
        .select('nickname, avatar, preferences')
        .eq('id', userId)
        .maybeSingle();
      const row = profile as {
        nickname?: string;
        avatar?: string | null;
        preferences?: unknown;
      } | null;
      const nextUser: User = {
        id: userId,
        name:
          row?.nickname ??
          (typeof data.user.user_metadata?.nickname === 'string'
            ? data.user.user_metadata.nickname
            : ''),
        email: data.user.email ?? '',
        avatar: displayMemberAvatar(row?.avatar, userId).emoji,
        preferences: normalizeAccountPreferences(row?.preferences),
      };
      resumeInstallationCapabilities();
      setUser(nextUser);
      setIsAnonymous(false);
      return nextUser;
    },
    [setUser, setIsAnonymous],
  );

  const signUpWithEmail = useCallback(
    async ({ email, password }: {
      email: string;
      password: string;
    }): Promise<EmailSignUpResult> => {
      const normalizedEmail = email.trim();
      const redirectTo = await beginAuthCallback('signup');
      const { data, error } = await changeAuthSession(() => supabase.auth.signUp({
        email: normalizedEmail,
        password,
        options: {
          emailRedirectTo: redirectTo,
        },
      }));
      if (error) throw toAuthFlowError(error, 'Email sign-up failed.');
      if (!data.user) {
        throw new AuthFlowError('Email sign-up did not return a user.', 'auth_user_missing');
      }
      if (Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        throw new AuthFlowError('This email is already registered.', 'user_already_exists');
      }
      if (!data.session) {
        return { status: 'verification_required', email: normalizedEmail };
      }
      // Signup no longer creates a profile nickname. The create/join flow is
      // the first point that requires a non-empty display name.
      const nextUser: User = {
        id: data.user.id,
        name: '',
        email: data.user.email ?? normalizedEmail,
        provider: 'email',
      };
      resumeInstallationCapabilities();
      setUser(nextUser);
      setIsAnonymous(false);
      return { status: 'signed_in', user: nextUser };
    },
    [setUser, setIsAnonymous],
  );

  const endSession = useCallback((actorId: string | null, deleteRemoteAccount: boolean) => (
    changeAuthSession(async () => {
      if (deleteRemoteAccount && !actorId) {
        throw new AuthFlowError('No active account to delete.', 'auth_actor_changed');
      }
      const pending = pendingSessionCleanup.current;
      const retryingLocalCleanup = pending !== null && pending.actorId === actorId
        && (!deleteRemoteAccount || pending.accountDeleted);
      if (retryingLocalCleanup) {
        const currentActorId = await supabase.getLocalAuthActorId();
        if (currentActorId !== null && currentActorId !== actorId) {
          throw new AuthFlowError('The active account changed. Please try again.', 'auth_actor_changed');
        }
      } else {
        if (actorId) await assertCurrentAuthActor(actorId);
        await revokeInstallationCapabilities();
      }
      await cancelAuthCallback();
      if (!retryingLocalCleanup) {
        if (actorId) await assertCurrentAuthActor(actorId);
        if (deleteRemoteAccount) {
          const { error } = await supabase.rpc('delete_anonymous_account');
          orThrow(error);
        }
        pendingSessionCleanup.current = { actorId, accountDeleted: deleteRemoteAccount };
      }
      const signedOut = await supabase.auth.signOut({ scope: 'local' });
      orThrow(signedOut.error);
      pendingSessionCleanup.current = null;
      setUser(null);
      setIsAnonymous(false);
      setIsPro(false);
      setMembershipState(null);
    }, false)
  ), [setUser, setIsAnonymous, setIsPro, setMembershipState]);

  const actorId = user?.id ?? null;
  const signOut = useCallback(() => endSession(actorId, isAnonymous), [actorId, endSession, isAnonymous]);
  const deleteAccount = useCallback(() => endSession(actorId, true), [actorId, endSession]);

  const upgradeToEmailAccount = useCallback(
    async (email: string, password: string) => {
      if (!user) throw new Error('No active account to upgrade');
      const uid = user.id;
      // updateUser attaches email/password to the *same* auth.uid() — profiles,
      // memberships, and trip rows keyed by uid are preserved.
      const normalizedEmail = email.trim();
      await changeAuthSessionForActor(uid, async (lease) => {
        const { data, error } = await supabase.auth.updateUser(
          isAnonymous ? { email: normalizedEmail, password } : { password },
        );
        if (error) throw toAuthFlowError(error, 'Unable to update the account.');
        requireAuthActor(data.user, uid);
        await lease.assertCurrent();
        // Never raw-update anonymous_expires_at from the client. The RPC only
        // clears the column when auth.users.is_anonymous is already false
        // (e.g. confirm-email already applied, or project has confirm off).
        if (isAnonymous) {
          await supabase.rpc('clear_anonymous_expiry_if_registered', {
            p_uid: uid,
          }).then(() => undefined, () => undefined);
        }

        const { data: refreshed, error: refreshError } = await supabase.auth.getUser();
        if (refreshError) throw toAuthFlowError(refreshError, 'Unable to update the account.');
        const refreshedActor = requireAuthActor(refreshed.user, uid);
        await lease.assertCurrent();
        const stillAnon = !!refreshedActor.is_anonymous;
        setUser((prev) =>
          prev?.id === uid
            ? {
                ...prev,
                email: normalizedEmail || prev.email,
                // Keep server expiry until identity is actually non-anonymous.
                anonymousExpiresAt: stillAnon
                  ? prev.anonymousExpiresAt
                  : undefined,
                provider: stillAnon
                  ? prev.provider
                  : prev.provider === 'anonymous'
                    ? 'email'
                    : prev.provider,
              }
            : prev,
        );
        // Do not invent registered state while confirm-email is still pending.
        setIsAnonymous(stillAnon);
      });
    },
    [isAnonymous, setIsAnonymous, setUser, user],
  );

  const updateNickname = useCallback(
    async (nickname: string) => {
      const next = await updateNicknameApi(nickname);
      profileWriteRevisions.current = {
        ...profileWriteRevisions.current,
        name: profileWriteRevisions.current.name + 1,
      };
      setUser((prev) => (prev ? { ...prev, name: next } : prev));
    },
    [setUser],
  );

  const updateProfile = useCallback(
    async (fields: {
      nickname?: string;
      avatar?: string;
      avatarColor?: string;
      preferences?: AccountPreferences;
    }) => {
      // #169: profiles row is SoT — commit local session only after server write.
      // Overlay keeps its own draft; do not optimistically pollute committed avatar.
      await updateProfileApi(fields);
      const nickname = fields.nickname?.trim();
      const revisions = profileWriteRevisions.current;
      profileWriteRevisions.current = {
        name: revisions.name + (nickname ? 1 : 0),
        avatar: revisions.avatar + (fields.avatar ? 1 : 0),
        avatarColor: revisions.avatarColor + (fields.avatarColor ? 1 : 0),
        preferences: revisions.preferences + (fields.preferences !== undefined ? 1 : 0),
      };
      setUser((u) =>
        u
          ? {
              ...u,
              name: nickname || u.name,
              avatar: fields.avatar ?? u.avatar,
              avatarColor: fields.avatarColor ?? u.avatarColor,
              preferences: fields.preferences ?? u.preferences,
            }
          : u,
      );
    },
    [setUser],
  );

  return {
    captureProfileRead,
    signIn,
    signInWithGoogle,
    signInWithApple,
    linkWithGoogle,
    linkWithApple,
    signInWithEmail,
    signUpWithEmail,
    signOut,
    deleteAccount,
    upgradeToEmailAccount,
    updateNickname,
    updateProfile,
  };
}
