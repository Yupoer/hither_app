import * as AppleAuthentication from 'expo-apple-authentication';
import type { SignInWithIdTokenCredentials } from '@supabase/supabase-js';
import { supabase } from '../api/supabase';
import { createOidcNonce, type RawNonce } from './oidcNonce';
import { AuthFlowError } from './types';

export const IDENTITY_PROVIDERS = ['google', 'apple'] as const;
export type IdentityProvider = (typeof IDENTITY_PROVIDERS)[number];

export type IdTokenCredential = {
  provider: IdentityProvider;
  idToken: string;
  nonce: RawNonce;
  accessToken?: string | null;
};

function tokenRequest({ provider, idToken, nonce, accessToken }: IdTokenCredential): SignInWithIdTokenCredentials {
  return {
    provider,
    token: idToken,
    nonce,
    ...(accessToken ? { access_token: accessToken } : {}),
  };
}

function hostedRequest(provider: IdentityProvider, redirectTo: string) {
  return {
    provider,
    options: {
      redirectTo,
      skipBrowserRedirect: true,
      queryParams: { prompt: 'select_account' },
    },
  };
}

export function signInWithIdentityToken(credential: IdTokenCredential) {
  return supabase.auth.signInWithIdToken(tokenRequest(credential));
}

export function linkIdentityToken(credential: IdTokenCredential) {
  return supabase.auth.linkIdentity(tokenRequest(credential));
}

export function startHostedSignIn(provider: IdentityProvider, redirectTo: string) {
  return supabase.auth.signInWithOAuth(hostedRequest(provider, redirectTo));
}

export function startHostedLink(provider: IdentityProvider, redirectTo: string) {
  return supabase.auth.linkIdentity(hostedRequest(provider, redirectTo));
}

export async function requestAppleCredential() {
  const nonce = await createOidcNonce();
  const { identityToken, email, fullName } = await AppleAuthentication.signInAsync({
    nonce: nonce.hashed,
    requestedScopes: [
      AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
      AppleAuthentication.AppleAuthenticationScope.EMAIL,
    ],
  });
  if (!identityToken) {
    throw new AuthFlowError('Apple did not return an identity token.', 'apple_token_missing');
  }
  return { provider: 'apple' as const, idToken: identityToken, nonce: nonce.raw, email, fullName };
}
