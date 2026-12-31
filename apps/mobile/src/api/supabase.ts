// URL/atob polyfill 必須在 supabase-js 之前載入（RN 沒有完整 URL 實作）。
import 'react-native-url-polyfill/auto';
import { requestWithDeadline } from '../utils/requestDeadline';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '../types/database.types';
import { supabaseAuthStorage } from './authStorage';
import { withSupabasePerformanceTracing } from './instrumentedSupabase';
import { configureDefaultAuthRecovery } from './authRecovery';
import { createSupabaseAuthRecoveryAdapter } from './supabaseAuthRecoveryAdapter';
import { withAuthenticatedTransport } from './authenticatedTransport';
import { withRetryableAuthRefresh } from './authRefreshFetch';
import {
  defaultSupabaseAuthStorageKey,
  readLocalAuthActor,
} from './localAuthActor';

/**
 * 單例 Supabase client，RN 端直連（不經 Vapor，Vapor 已退役）。
 *
 * 連線設定走 Expo 的 EXPO_PUBLIC_* 環境變數（apps/mobile/.env），build 時
 * 由 babel-preset-expo 注入 process.env。這裡只用 publishable（anon）key —
 * service_role 永遠不可進入 client bundle。
 *
 * Auth 用 expo-secure-store 持久化 session，確保 JWT token 安全，並自動續期 token。
 * RN 沒有 URL 導向流程，故 detectSessionInUrl 關閉。
 */

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    'Missing Supabase env. 請在 apps/mobile/.env 設定 EXPO_PUBLIC_SUPABASE_URL 與 EXPO_PUBLIC_SUPABASE_ANON_KEY（見 .env.example）。',
  );
}

export const baseSupabase = createClient<Database>(supabaseUrl, supabaseAnonKey, {
  global: { fetch: withRetryableAuthRefresh((input, init) => requestWithDeadline(signal => fetch(input, { ...init, signal }), 10_000, init?.signal)) },
  auth: {
    storage: supabaseAuthStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
    flowType: 'pkce',
  },
});

// @supabase/supabase-js derives this key when auth.storageKey is omitted.
// Keep this read-only local identity lookup on the same SecureStore namespace;
// it must never call auth.getSession()/refreshSession().
export const SUPABASE_AUTH_STORAGE_KEY = defaultSupabaseAuthStorageKey(supabaseUrl);

export async function getLocalAuthActorId(): Promise<string | null> {
  return readLocalAuthActor(supabaseAuthStorage, SUPABASE_AUTH_STORAGE_KEY);
}

// Keep Auth recovery injectable while ensuring production requests share the
// same single-flight refresh coordinator as the guarded mutation transport.
const authRecovery = configureDefaultAuthRecovery(
  createSupabaseAuthRecoveryAdapter(baseSupabase.auth, supabaseAuthStorage, SUPABASE_AUTH_STORAGE_KEY),
);

const authenticatedSupabase = withAuthenticatedTransport(baseSupabase, { authRecovery });

const tracedSupabase = withSupabasePerformanceTracing(authenticatedSupabase);

// Preserve the normal Supabase client surface while exposing the local-only
// draft actor seam used by durable offline enqueue callers.
export const supabase = Object.assign(tracedSupabase, { getLocalAuthActorId });
