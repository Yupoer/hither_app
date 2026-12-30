import type { IdTokenCredential } from '../auth/identityProviders';

export type GoogleAuthCredentials = IdTokenCredential & { provider: 'google' };
