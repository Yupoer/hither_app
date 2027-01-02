import { AuthFlowError } from '../auth/types';
import type { GoogleAuthCredentials } from './googleSignInTypes';

export type { GoogleAuthCredentials } from './googleSignInTypes';

/** Android keeps the existing Supabase hosted OAuth flow in useAuthFlow. */
export const usesNativeGoogleSignIn = false;

export async function getGoogleAuthCredentials(): Promise<GoogleAuthCredentials | null> {
  throw new AuthFlowError(
    'Native Google Sign-In is only available on iOS.',
    'google_native_unavailable',
  );
}
