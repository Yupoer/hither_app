const mockRandomUUID = jest.fn(() => 'raw-value');
const mockDigest = jest.fn(async (..._args: unknown[]) => 'hashed-value');
const mockLinkIdentity = jest.fn(async (_request: unknown) => ({ data: {}, error: null }));
jest.mock('expo-crypto', () => ({
  randomUUID: () => mockRandomUUID(),
  digestStringAsync: (...args: unknown[]) => mockDigest(...args),
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
}));
jest.mock('expo-apple-authentication', () => ({}));
jest.mock('../api/supabase', () => ({
  supabase: { auth: { linkIdentity: (request: unknown) => mockLinkIdentity(request) } },
}));

import {
  authErrorKey,
  isIdentityAlreadyLinkedError,
  knownAuthErrorKey,
  SUPABASE_AUTH_ERROR_RULES,
  type AuthMethod,
  type SupabaseAuthErrorCode,
} from '../auth/errorCodes';
import { linkIdentityToken, type IdTokenCredential } from '../auth/identityProviders';
import { createOidcNonce, type HashedNonce } from '../auth/oidcNonce';
import { AuthFlowError } from '../auth/types';
import { isTranslationKey, translate, translationKeys, type TranslationKey } from '../i18n';
import { getGoogleAuthCredentials } from '../state/googleSignIn';

describe('ID token credentials', () => {
  it('sends the provider the hash and Supabase the raw nonce', async () => {
    const nonce = await createOidcNonce();
    expect(mockDigest).toHaveBeenCalledWith('SHA-256', 'raw-value');
    const toProvider: HashedNonce = nonce.hashed;
    expect(toProvider).toBe('hashed-value');

    await linkIdentityToken({ provider: 'google', idToken: 'jwt', nonce: nonce.raw });
    expect(mockLinkIdentity).toHaveBeenCalledWith({ provider: 'google', token: 'jwt', nonce: 'raw-value' });
  });

  it('does not compile without the raw nonce', async () => {
    const nonce = await createOidcNonce();
    // @ts-expect-error a credential needs the nonce its token was issued for
    const missing: IdTokenCredential = { provider: 'google', idToken: 'jwt' };
    // @ts-expect-error null is not a nonce
    const empty: IdTokenCredential = { provider: 'google', idToken: 'jwt', nonce: null };
    // @ts-expect-error Supabase compares the raw nonce, not its hash
    const swapped: IdTokenCredential = { provider: 'google', idToken: 'jwt', nonce: nonce.hashed };
    // @ts-expect-error a plain string has no known origin
    const plain: IdTokenCredential = { provider: 'google', idToken: 'jwt', nonce: 'raw-value' };
    // @ts-expect-error providers are declared in IDENTITY_PROVIDERS
    const undeclared: IdTokenCredential = { provider: 'facebook', idToken: 'jwt', nonce: nonce.raw };
    expect([missing, empty, swapped, plain, undeclared]).toHaveLength(5);
  });

  it('reports native Google sign-in as unavailable outside iOS', async () => {
    await expect(getGoogleAuthCredentials()).rejects.toMatchObject({ code: 'google_native_unavailable' });
  });
});

describe('auth error table', () => {
  const failure = (code: string) => ({ code, message: 'server text' });

  it('does not compile when a Supabase code is unclassified or an app code is unknown', () => {
    const { identity_already_exists: removed, ...incomplete } = SUPABASE_AUTH_ERROR_RULES;
    // @ts-expect-error every code the SDK declares needs a rule
    const rules: Record<SupabaseAuthErrorCode, unknown> = incomplete;
    // @ts-expect-error app codes are declared in errorCodes.ts
    const error = new AuthFlowError('text', 'google_unlisted_failure');
    expect([removed, rules, error]).toHaveLength(3);
  });

  it.each<[string, AuthMethod, TranslationKey]>([
    ['identity_already_exists', 'google', 'login.identityAlreadyLinked'],
    ['manual_linking_disabled', 'google', 'login.signInMethodUnavailable'],
    ['manual_linking_disabled', 'apple', 'login.signInMethodUnavailable'],
    ['provider_disabled', 'apple', 'login.signInMethodUnavailable'],
    ['validation_failed', 'google', 'login.googleVerificationFailed'],
    ['validation_failed', 'apple', 'login.appleVerificationFailed'],
    ['validation_failed', 'email', 'login.emailFormatHint'],
    ['invalid_credentials', 'email', 'login.credentialsInvalid'],
    ['invalid_credentials', 'google', 'login.googleVerificationFailed'],
    ['USER_EXISTS', 'email', 'login.emailAlreadyRegistered'],
    ['over_request_rate_limit', 'email', 'operationError.rateLimited'],
  ])('maps %s for %s', (code, method, key) => {
    expect(authErrorKey(failure(code), method)).toBe(key);
  });

  it('falls back to the server text and then to the generic message', () => {
    expect(knownAuthErrorKey({ message: 'User already registered' }, 'email')).toBe('login.emailAlreadyRegistered');
    expect(knownAuthErrorKey(failure('new_server_code'), 'email')).toBeNull();
    expect(authErrorKey(null, 'google')).toBe('login.authUnavailable');
  });

  it('recognises a linked identity by code or by text', () => {
    expect(isIdentityAlreadyLinkedError(failure('identity_already_exists'))).toBe(true);
    expect(isIdentityAlreadyLinkedError(new Error('Identity is already linked to another user'))).toBe(true);
    expect(isIdentityAlreadyLinkedError(failure('manual_linking_disabled'))).toBe(false);
  });
});

describe('translation keys', () => {
  it('does not compile with a key that has no copy', () => {
    // @ts-expect-error the key is not in the zh catalog
    const unknown: TranslationKey = 'login.noSuchCopy';
    expect(isTranslationKey(unknown)).toBe(false);
    expect(isTranslationKey('toString')).toBe(false);
    expect(isTranslationKey('login.google')).toBe(true);
  });

  it('uses the same placeholders in both languages', () => {
    const placeholders = (language: 'zh' | 'en', key: TranslationKey) =>
      [...new Set(translate(language, key).match(/\{\w+\}/g))].sort();
    const mismatched = translationKeys().filter(isTranslationKey)
      .filter(key => placeholders('zh', key).join() !== placeholders('en', key).join());
    expect(mismatched).toEqual([]);
  });
});
