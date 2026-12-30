import type { AuthError } from '@supabase/supabase-js';
import type { TranslationKey } from '../i18n';

type KnownLiteral<T> = T extends string ? (string extends T ? never : T) : never;
export type SupabaseAuthErrorCode = KnownLiteral<AuthError['code']>;
export type AuthMethod = 'google' | 'apple' | 'email';

type AuthErrorRule = TranslationKey | Readonly<Record<AuthMethod, TranslationKey>>;

const UNAVAILABLE = 'login.authUnavailable';
const METHOD_UNAVAILABLE = 'login.signInMethodUnavailable';
const EMAIL_REGISTERED = 'login.emailAlreadyRegistered';
const EMAIL_UNCONFIRMED = 'login.emailNotConfirmed';
const PASSWORD_FORMAT = 'login.passwordFormatHint';
const RATE_LIMITED = 'operationError.rateLimited';
const SESSION = 'operationError.session';
const TIMEOUT = 'operationError.timeout';

const socialRejected = {
  google: 'login.googleVerificationFailed',
  apple: 'login.appleVerificationFailed',
} as const;
const REJECTED = { ...socialRejected, email: UNAVAILABLE } as const;
const INVALID_CREDENTIALS = { ...socialRejected, email: 'login.credentialsInvalid' } as const;
const INVALID_EMAIL = { ...socialRejected, email: 'login.emailFormatHint' } as const;

export const SUPABASE_AUTH_ERROR_RULES = {
  unexpected_failure: UNAVAILABLE,
  validation_failed: INVALID_EMAIL,
  bad_json: UNAVAILABLE,
  email_exists: EMAIL_REGISTERED,
  phone_exists: UNAVAILABLE,
  bad_jwt: REJECTED,
  not_admin: UNAVAILABLE,
  no_authorization: SESSION,
  user_not_found: UNAVAILABLE,
  session_not_found: SESSION,
  session_expired: SESSION,
  refresh_token_not_found: SESSION,
  refresh_token_already_used: SESSION,
  flow_state_not_found: REJECTED,
  flow_state_expired: REJECTED,
  signup_disabled: METHOD_UNAVAILABLE,
  user_banned: UNAVAILABLE,
  provider_email_needs_verification: EMAIL_UNCONFIRMED,
  invite_not_found: UNAVAILABLE,
  bad_oauth_state: REJECTED,
  bad_oauth_callback: REJECTED,
  oauth_provider_not_supported: METHOD_UNAVAILABLE,
  unexpected_audience: REJECTED,
  single_identity_not_deletable: UNAVAILABLE,
  email_conflict_identity_not_deletable: UNAVAILABLE,
  identity_already_exists: 'login.identityAlreadyLinked',
  email_provider_disabled: METHOD_UNAVAILABLE,
  phone_provider_disabled: METHOD_UNAVAILABLE,
  too_many_enrolled_mfa_factors: UNAVAILABLE,
  mfa_factor_name_conflict: UNAVAILABLE,
  mfa_factor_not_found: UNAVAILABLE,
  mfa_ip_address_mismatch: UNAVAILABLE,
  mfa_challenge_expired: UNAVAILABLE,
  mfa_verification_failed: UNAVAILABLE,
  mfa_verification_rejected: UNAVAILABLE,
  insufficient_aal: UNAVAILABLE,
  captcha_failed: UNAVAILABLE,
  saml_provider_disabled: METHOD_UNAVAILABLE,
  manual_linking_disabled: METHOD_UNAVAILABLE,
  sms_send_failed: UNAVAILABLE,
  email_not_confirmed: EMAIL_UNCONFIRMED,
  phone_not_confirmed: UNAVAILABLE,
  reauth_nonce_missing: UNAVAILABLE,
  saml_relay_state_not_found: UNAVAILABLE,
  saml_relay_state_expired: UNAVAILABLE,
  saml_idp_not_found: UNAVAILABLE,
  saml_assertion_no_user_id: UNAVAILABLE,
  saml_assertion_no_email: UNAVAILABLE,
  user_already_exists: EMAIL_REGISTERED,
  sso_provider_not_found: UNAVAILABLE,
  saml_metadata_fetch_failed: UNAVAILABLE,
  saml_idp_already_exists: UNAVAILABLE,
  sso_domain_already_exists: UNAVAILABLE,
  saml_entity_id_mismatch: UNAVAILABLE,
  conflict: UNAVAILABLE,
  provider_disabled: METHOD_UNAVAILABLE,
  user_sso_managed: UNAVAILABLE,
  reauthentication_needed: UNAVAILABLE,
  same_password: UNAVAILABLE,
  reauthentication_not_valid: UNAVAILABLE,
  otp_expired: UNAVAILABLE,
  otp_disabled: METHOD_UNAVAILABLE,
  identity_not_found: UNAVAILABLE,
  weak_password: PASSWORD_FORMAT,
  over_request_rate_limit: RATE_LIMITED,
  over_email_send_rate_limit: RATE_LIMITED,
  over_sms_send_rate_limit: RATE_LIMITED,
  bad_code_verifier: REJECTED,
  anonymous_provider_disabled: METHOD_UNAVAILABLE,
  hook_timeout: TIMEOUT,
  hook_timeout_after_retry: TIMEOUT,
  hook_payload_over_size_limit: UNAVAILABLE,
  hook_payload_invalid_content_type: UNAVAILABLE,
  request_timeout: TIMEOUT,
  mfa_phone_enroll_not_enabled: UNAVAILABLE,
  mfa_phone_verify_not_enabled: UNAVAILABLE,
  mfa_totp_enroll_not_enabled: UNAVAILABLE,
  mfa_totp_verify_not_enabled: UNAVAILABLE,
  mfa_webauthn_enroll_not_enabled: UNAVAILABLE,
  mfa_webauthn_verify_not_enabled: UNAVAILABLE,
  mfa_verified_factor_exists: UNAVAILABLE,
  invalid_credentials: INVALID_CREDENTIALS,
  email_address_not_authorized: INVALID_EMAIL,
  email_address_invalid: INVALID_EMAIL,
} as const satisfies Readonly<Record<SupabaseAuthErrorCode, AuthErrorRule>>;

const APP_AUTH_ERROR_RULES = {
  apple_token_missing: 'login.appleVerificationFailed',
  auth_actor_changed: UNAVAILABLE,
  auth_callback_rejected: REJECTED,
  auth_user_missing: UNAVAILABLE,
  recovery_not_active: UNAVAILABLE,
  google_native_configure_failed: 'login.googleVerificationFailed',
  google_native_sign_in_failed: 'login.googleVerificationFailed',
  google_native_unavailable: 'login.googleVerificationFailed',
  google_not_configured: 'login.googleVerificationFailed',
  google_token_missing: 'login.googleVerificationFailed',
  google_token_exchange_failed: 'login.googleVerificationFailed',
  google_token_exchange_network: 'login.googleVerificationNetwork',
  google_token_exchange_timeout: 'login.googleVerificationTimeout',
  google_profile_bootstrap_failed: 'login.googleProfileFailed',
  google_profile_bootstrap_network: 'login.googleProfileNetwork',
  google_profile_bootstrap_timeout: 'login.googleProfileTimeout',
} as const satisfies Readonly<Record<string, AuthErrorRule>>;

const LEGACY_AUTH_ERROR_RULES = {
  user_exists: EMAIL_REGISTERED,
  invalid_login_credentials: INVALID_CREDENTIALS,
  email_unconfirmed: EMAIL_UNCONFIRMED,
  password_too_short: PASSWORD_FORMAT,
} as const satisfies Readonly<Record<string, AuthErrorRule>>;

export type AppAuthErrorCode = keyof typeof APP_AUTH_ERROR_RULES;
export type KnownAuthErrorCode = AppAuthErrorCode | SupabaseAuthErrorCode;

const RULES: ReadonlyMap<string, AuthErrorRule> = new Map<string, AuthErrorRule>([
  ...Object.entries(LEGACY_AUTH_ERROR_RULES),
  ...Object.entries(APP_AUTH_ERROR_RULES),
  ...Object.entries(SUPABASE_AUTH_ERROR_RULES),
]);

const MESSAGE_RULES: readonly (readonly [RegExp, AuthErrorRule])[] = [
  [/identity is already linked|already linked to another user/, 'login.identityAlreadyLinked'],
  [/invalid login credentials|invalid credentials|email or password/, INVALID_CREDENTIALS],
  [/already registered|already been registered|user already exists|email.*taken/, EMAIL_REGISTERED],
  [/invalid email|email.*valid|email_address_invalid/, INVALID_EMAIL],
  [/weak password|weak_password|password.*(character|length|short|weak)/, PASSWORD_FORMAT],
];

export function isSupabaseAuthErrorCode(code: string | undefined): code is SupabaseAuthErrorCode {
  return code !== undefined && Object.prototype.hasOwnProperty.call(SUPABASE_AUTH_ERROR_RULES, code);
}

function lowercase(value: unknown): string {
  return typeof value === 'string' ? value.toLowerCase() : '';
}

export function knownAuthErrorKey(error: unknown, method: AuthMethod): TranslationKey | null {
  const candidate = error as { code?: unknown; message?: unknown } | null;
  const message = lowercase(candidate?.message);
  const rule = RULES.get(lowercase(candidate?.code))
    ?? MESSAGE_RULES.find(([pattern]) => pattern.test(message))?.[1];
  if (!rule) return null;
  return typeof rule === 'string' ? rule : rule[method];
}

export function authErrorKey(error: unknown, method: AuthMethod): TranslationKey {
  return knownAuthErrorKey(error, method) ?? UNAVAILABLE;
}

export function isIdentityAlreadyLinkedError(error: unknown): boolean {
  return knownAuthErrorKey(error, 'email') === 'login.identityAlreadyLinked';
}
