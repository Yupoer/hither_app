/**
 * Master switch for purchase surfaces (Premium subscriptions, trip pass, paywall,
 * restore/redeem). Off unless EXPO_PUBLIC_PAID_CONTENT_ENABLED=true while the app
 * ships free; the StoreKit modules stay in the binary so purchases can return
 * without a new native build.
 */
export const PAID_CONTENT_ENABLED: boolean = process.env.EXPO_PUBLIC_PAID_CONTENT_ENABLED === 'true';

/**
 * Master switch for the store (store tab, settings store page, rewarded ads and the
 * coin shop). Off unless EXPO_PUBLIC_STORE_ENABLED=true while the app ships free.
 */
export const STORE_ENABLED: boolean = process.env.EXPO_PUBLIC_STORE_ENABLED === 'true';
