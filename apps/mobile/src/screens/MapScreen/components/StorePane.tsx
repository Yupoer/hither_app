/**
 * Store pane shell + wired balance / ad CTA / catalog redeem.
 * Extracted from MapScreen so the sheet host stays thin.
 */
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { useMountEffect } from '../../../hooks/useMountEffect';
import {
  ActivityIndicator,
  AccessibilityInfo,
  Alert,
  AppState,
  Animated,
  findNodeHandle,
  Platform,
  StyleSheet,
  View,
} from 'react-native';
import { AppText as Text } from '../../../components/AppText';
import Pressable from '../../../components/MotionPressable';
import { MotionView, SkipInitialEntering } from '../../../components/MotionView';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { glass } from '../../../glass';
import { APP_TEXT_SIZE, APP_TEXT_LINE_HEIGHT, GLOBAL_FONT_SCALE_CAP } from '../../../theme/typeScale';
import { useFontLayout } from '../../../a11y/useFontScaleBucket';
import type { TranslationKey } from '../../../i18n';
import {
  createRewardSession,
  getStoreSnapshot,
  redeemStoreProduct,
  updateRewardSessionStatus,
} from '../../../api/services/StoreService';
import { isNetworkRequestError, requireUserId } from '../../../api/services/_helpers';
import {
  createRewardedAdController,
  ensureRewardedAdsReady,
  type StoreAdDebugStep,
} from '../../../native/rewardedAds';
import type {
  RewardedAdUiState,
  StoreCatalogProduct,
  StoreSnapshot,
} from '../../../store/types';
import {
  getConnectivitySnapshot,
  getNavigatorOnline,
  isDefinitelyOffline,
  probeReachability,
  subscribeConnectivity,
} from '../../../store/connectivity';
import {
  diagnostics,
  logStoreAdStep,
  tailId,
  truncateDiagText,
} from '../../../state/diagnostics';
import { nativeBuildNumber } from '../../../native/buildInfo';
import PremiumBanner from '../../../components/PremiumBanner';
import PremiumPresentation from '../../../components/PremiumPresentation';
import { PAID_CONTENT_ENABLED } from '../../../config/paidContent';
import { LinearGradient } from 'expo-linear-gradient';
import { useD6Numbers } from './D6HomeChrome';


/** Soft poll while SSV is pending; then idle CTA + slower background late-SSV poll. */
const VERIFY_POLL_TICKS = 20;
const VERIFY_POLL_MS = 1500;
const LATE_SSV_POLL_MS = 8000;
const LATE_SSV_POLL_TICKS = 45; // ~6 min total soft watch after primary poll

type TFn = (key: TranslationKey, params?: Record<string, string | number>) => string;

type PendingRedeem = {
  userId: string;
  productCode: string;
  groupId: string | null;
  clientRequestKey: string;
  createdAt: number;
};

function snapshotCacheKey(userId: string, groupId: string | null | undefined): string {
  return `hither.store.snapshot.v2:${userId}:${groupId ?? 'none'}`;
}

function pendingRedeemKey(userId: string, productCode: string, groupId: string | null): string {
  return `hither.store.pending_redeem.v1:${userId}:${productCode}:${groupId ?? 'none'}`;
}

async function currentUserIdOrNull(): Promise<string | null> {
  try {
    return await requireUserId();
  } catch {
    return null;
  }
}

async function readCachedSnapshot(
  userId: string,
  groupId: string | null | undefined,
): Promise<StoreSnapshot | null> {
  try {
    const raw = await AsyncStorage.getItem(snapshotCacheKey(userId, groupId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoreSnapshot;
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

async function writeCachedSnapshot(
  userId: string,
  groupId: string | null | undefined,
  snap: StoreSnapshot,
): Promise<void> {
  try {
    await AsyncStorage.setItem(snapshotCacheKey(userId, groupId), JSON.stringify(snap));
  } catch {
    /* ignore quota */
  }
}

async function readPendingRedeem(
  userId: string,
  productCode: string,
  groupId: string | null,
): Promise<PendingRedeem | null> {
  try {
    const raw = await AsyncStorage.getItem(pendingRedeemKey(userId, productCode, groupId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingRedeem;
    if (!parsed?.clientRequestKey) return null;
    // Drop stale pending keys after 24h.
    if (Date.now() - (parsed.createdAt ?? 0) > 24 * 60 * 60 * 1000) {
      await AsyncStorage.removeItem(pendingRedeemKey(userId, productCode, groupId));
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function writePendingRedeem(pending: PendingRedeem): Promise<void> {
  try {
    await AsyncStorage.setItem(
      pendingRedeemKey(pending.userId, pending.productCode, pending.groupId),
      JSON.stringify(pending),
    );
  } catch {
    /* ignore */
  }
}

async function clearPendingRedeem(
  userId: string,
  productCode: string,
  groupId: string | null,
): Promise<void> {
  try {
    await AsyncStorage.removeItem(pendingRedeemKey(userId, productCode, groupId));
  } catch {
    /* ignore */
  }
}

function newClientRequestKey(): string {
  return `crk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

export interface StorePaneProps {
  groupId: string | null | undefined;
  groupName: string | null | undefined;
  isAnonymous: boolean;
  personalPremiumActive: boolean;
  accent: string;
  t: TFn;
  /** When set, surface this product near the top and highlight it. */
  highlightProductCode?: string | null;
  onHighlightConsumed?: () => void;
  onRequireRegistration?: () => void;
  onEntitlementChanged?: () => void;
  onOpenSubscribe?: () => void;
  presentation?: 'coins' | 'shop' | 'hidden';
}

function adCtaLabel(
  state: RewardedAdUiState,
  t: TFn,
  opts?: { fillChecking?: boolean },
): string {
  if (opts?.fillChecking && (state === 'no_fill' || state === 'error' || state === 'network_error')) {
    return t('store.adChecking');
  }
  switch (state) {
    case 'loading':
      return t('store.adLoading');
    case 'ready':
      return t('store.adReady');
    case 'showing':
      return t('store.adShowing');
    case 'verifying':
      return t('store.adVerifying');
    case 'credited':
      return t('store.adCredited');
    case 'no_fill':
      return t('store.adNoFill');
    case 'network_error':
      return t('store.adNetworkError');
    case 'consent_required':
      return t('store.adConsent');
    case 'unsupported':
      return t('store.adUnsupported');
    case 'registration_required':
      return t('store.registerRequired');
    case 'session_active':
      return t('store.adSessionActive');
    case 'error':
      return t('store.adError');
    case 'dismissed':
      return t('store.adDismissed');
    default:
      return t('store.adWatch');
  }
}

/** Transient inventory gaps — CTA stays enabled; auto-probe can recover. */
const AUTO_FILL_PROBE_STATES = new Set<RewardedAdUiState>([
  'no_fill',
  'error',
  'network_error',
  'dismissed',
]);

/** First auto probe after empty inventory (ms). */
const AD_FILL_PROBE_FIRST_MS = 12_000;
/** Repeat auto probe while still empty (ms). */
const AD_FILL_PROBE_INTERVAL_MS = 35_000;

type StoreGroupProps = Pick<StorePaneProps, 'groupId'> & {
  groupIdRef: React.RefObject<StorePaneProps['groupId']>;
  refresh: () => Promise<StoreSnapshot | null>;
  refreshConnectivity: () => Promise<boolean>;
  setSnapshot: React.Dispatch<React.SetStateAction<StoreSnapshot | null>>;
  setLoading: (loading: boolean) => void;
  setOffline: (offline: boolean) => void;
};

function StoreGroupConnection({ groupId, groupIdRef, refresh, refreshConnectivity, setSnapshot, setLoading, setOffline }: StoreGroupProps) {
  useMountEffect(() => {
    setSnapshot(null);
    setLoading(true);
    void (async () => {
      const uid = await currentUserIdOrNull();
      if (uid) {
        const cached = await readCachedSnapshot(uid, groupId);
        if ((groupIdRef.current ?? null) === (groupId ?? null) && cached) setSnapshot(cached);
      }
      await refreshConnectivity();
      await refresh();
    })();
    const unsubNet = subscribeConnectivity((online) => {
      if (online === false) setOffline(true);
      else if (online === true) setOffline(false);
    });
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void (async () => {
          const ok = await refreshConnectivity();
          if (ok !== false) void refresh();
        })();
      }
    });
    return () => { unsubNet(); sub.remove(); };
  });
  return null;
}

function StoreGroupRuntime(props: StoreGroupProps) {
  const [previous, setPrevious] = useState({ ...props, generation: 0 });
  if (!Object.is(previous.groupId, props.groupId) || !Object.is(previous.refresh, props.refresh)
    || !Object.is(previous.refreshConnectivity, props.refreshConnectivity)) {
    setPrevious({ ...props, generation: previous.generation + 1 });
  }
  return <StoreGroupConnection key={previous.generation} {...props} />;
}

type StoreHighlightProps = Pick<StorePaneProps, 'highlightProductCode' | 'onHighlightConsumed'> & {
  setHighlight: (productCode: string) => void;
  highlightCardRef: React.RefObject<View | null>;
};

function StoreProductFocus({ highlightProductCode, onHighlightConsumed, setHighlight, highlightCardRef }: StoreHighlightProps) {
  useMountEffect(() => {
    if (!highlightProductCode) return;
    setHighlight(highlightProductCode);
    onHighlightConsumed?.();
    const timer = setTimeout(() => {
      const node = highlightCardRef.current ? findNodeHandle(highlightCardRef.current) : null;
      if (node != null) AccessibilityInfo.setAccessibilityFocus(node);
    }, 280);
    return () => clearTimeout(timer);
  });
  return null;
}

function StoreHighlight(props: StoreHighlightProps) {
  const [previous, setPrevious] = useState({ ...props, generation: 0 });
  if (!Object.is(previous.highlightProductCode, props.highlightProductCode)
    || !Object.is(previous.onHighlightConsumed, props.onHighlightConsumed)) {
    setPrevious({ ...props, generation: previous.generation + 1 });
  }
  return <StoreProductFocus key={previous.generation} {...props} />;
}

function StoreAdSessionLifetime({ pollRef, latePollRef, controllerRef }: {
  pollRef: React.RefObject<ReturnType<typeof setInterval> | null>;
  latePollRef: React.RefObject<ReturnType<typeof setInterval> | null>;
  controllerRef: React.RefObject<ReturnType<typeof createRewardedAdController> | null>;
}) {
  useMountEffect(() => () => {
    if (pollRef.current) clearInterval(pollRef.current);
    if (latePollRef.current) clearInterval(latePollRef.current);
    controllerRef.current?.dispose();
  });
  return null;
}

type StoreFillProps = Pick<StorePaneProps, 'isAnonymous'> & {
  adState: RewardedAdUiState;
  offline: boolean;
  silentFillProbe: () => Promise<void>;
  setFillChecking: (checking: boolean) => void;
};

function StoreFillProbeTimers({ adState, isAnonymous, offline, silentFillProbe, setFillChecking }: StoreFillProps) {
  useMountEffect(() => {
    if (!AUTO_FILL_PROBE_STATES.has(adState)) { setFillChecking(false); return; }
    if (isAnonymous || offline) return;
    let cancelled = false;
    const run = () => { if (!cancelled && AppState.currentState === 'active') void silentFillProbe(); };
    const first = setTimeout(run, AD_FILL_PROBE_FIRST_MS);
    const interval = setInterval(run, AD_FILL_PROBE_INTERVAL_MS);
    return () => { cancelled = true; clearTimeout(first); clearInterval(interval); };
  });
  return null;
}

function StoreFillInventory(props: StoreFillProps) {
  const [previous, setPrevious] = useState({ ...props, generation: 0 });
  if (!Object.is(previous.adState, props.adState) || !Object.is(previous.isAnonymous, props.isAnonymous)
    || !Object.is(previous.offline, props.offline) || !Object.is(previous.silentFillProbe, props.silentFillProbe)) {
    setPrevious({ ...props, generation: previous.generation + 1 });
  }
  return <StoreFillProbeTimers key={previous.generation} {...props} />;
}

export const StorePane = React.memo(function StorePane({
  groupId,
  groupName,
  isAnonymous,
  personalPremiumActive,
  accent,
  t,
  highlightProductCode,
  onHighlightConsumed,
  onRequireRegistration,
  onEntitlementChanged,
  onOpenSubscribe,
  presentation,
}: StorePaneProps) {
  const { scale, boldText } = useFontLayout();
  const isHomeStore = presentation !== undefined;
  const numberFont = useD6Numbers(isHomeStore);
  const [scaleCoin] = useState(() => new Animated.Value(1));
  const [redeemed, setRedeemed] = useState<{ groupId: typeof groupId; codes: ReadonlySet<string> }>();
  const styles = useMemo(() => makeStyles(scale, boldText), [scale, boldText]);
  const [snapshot, setSnapshot] = useState<StoreSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [offline, setOffline] = useState(() => isDefinitelyOffline(getNavigatorOnline()));
  const [adState, setAdState] = useState<RewardedAdUiState>('idle');
  /** UI-safe busy flag (ref alone does not re-render; caused stuck grey CTA). */
  const [adBusy, setAdBusy] = useState(false);
  /** Background inventory probe after no_fill / soft errors. */
  const [fillChecking, setFillChecking] = useState(false);
  /** Last ad debug line for field diagnosis (also uploaded). */
  const [adDebugLine, setAdDebugLine] = useState<string | null>(null);
  const [redeeming, setRedeeming] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const adBusyRef = useRef(false);
  const adSeqRef = useRef(0);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const latePollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const controllerRef = useRef<ReturnType<typeof createRewardedAdController>>(null);
  const balanceAtVerifyRef = useRef<number | null>(null);
  const activeSessionRef = useRef<string | null>(null);
  const verifyingRef = useRef(false);
  const fillProbeInFlightRef = useRef(false);
  const adStateRef = useRef<RewardedAdUiState>('idle');
  adStateRef.current = adState;
  const highlightCardRef = useRef<View | null>(null);
  const groupIdRef = useRef(groupId);
  groupIdRef.current = groupId;

  const setAdBusyBoth = useCallback((next: boolean) => {
    adBusyRef.current = next;
    setAdBusy(next);
  }, []);

  const refreshConnectivity = useCallback(async () => {
    const snap = await getConnectivitySnapshot();
    if (snap.online === false) {
      setOffline(true);
      return false;
    }
    if (snap.online === true) {
      setOffline(false);
      return true;
    }
    const baseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
    const probed = await probeReachability(baseUrl);
    if (probed === false) {
      setOffline(true);
      return false;
    }
    if (probed === true) {
      setOffline(false);
      return true;
    }
    return true;
  }, []);

  const refresh = useCallback(async () => {
    const requestGroup = groupId ?? null;
    try {
      const snap = await getStoreSnapshot(requestGroup);
      // Drop stale responses after group switch.
      if ((groupIdRef.current ?? null) !== requestGroup) return null;
      setSnapshot(snap);
      setOffline(false);
      const uid = await currentUserIdOrNull();
      if (uid) void writeCachedSnapshot(uid, requestGroup, snap);
      return snap;
    } catch (e) {
      if ((groupIdRef.current ?? null) !== requestGroup) return null;
      if (isNetworkRequestError(e) || isDefinitelyOffline(getNavigatorOnline())) {
        setOffline(true);
        const uid = await currentUserIdOrNull();
        if (uid) {
          const cached = await readCachedSnapshot(uid, requestGroup);
          if (cached && (groupIdRef.current ?? null) === requestGroup) {
            setSnapshot((prev) => prev ?? cached);
          }
        }
      }
      return null;
    } finally {
      if ((groupIdRef.current ?? null) === requestGroup) {
        setLoading(false);
      }
    }
  }, [groupId]);

  const failSession = useCallback(async (sessionRef: string | null | undefined) => {
    if (!sessionRef) return;
    try {
      // Server only allows active → failed (not verifying → failed).
      await updateRewardSessionStatus(sessionRef, 'failed');
    } catch {
      /* best-effort; expiry still clears eventually */
    }
    if (activeSessionRef.current === sessionRef) {
      activeSessionRef.current = null;
    }
    verifyingRef.current = false;
  }, []);

  const markVerifyingSession = useCallback(async (sessionRef: string | null | undefined) => {
    if (!sessionRef) return;
    verifyingRef.current = true;
    try {
      await updateRewardSessionStatus(sessionRef, 'verifying');
    } catch {
      /* SSV credit path still works from active */
    }
  }, []);

  const stopPoll = () => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  const stopLatePoll = () => {
    if (latePollRef.current) {
      clearInterval(latePollRef.current);
      latePollRef.current = null;
    }
  };

  const onBalanceCredited = useCallback(() => {
    setAdState('credited');
    if (isHomeStore) {
      void AccessibilityInfo.isReduceMotionEnabled().then(reduced => {
        if (reduced) return;
        Animated.sequence([
          Animated.timing(scaleCoin, { toValue: 1.35, duration: 180, useNativeDriver: true }),
          Animated.spring(scaleCoin, { toValue: 1, useNativeDriver: true, speed: 18, bounciness: 10 }),
        ]).start();
      }).catch(() => undefined);
    }
    stopPoll();
    stopLatePoll();
    activeSessionRef.current = null;
    verifyingRef.current = false;
    void diagnostics.write({
      event: 'store_ledger_credit',
      source: 'store',
      status: 'credited',
      success: true,
    }).catch(() => undefined);
  }, [isHomeStore, scaleCoin]);

  const startLateSsvPoll = useCallback((baseline: number) => {
    stopLatePoll();
    balanceAtVerifyRef.current = baseline;
    let ticks = 0;
    latePollRef.current = setInterval(() => {
      ticks += 1;
      void refresh().then((snap) => {
        if (snap && snap.balance > (balanceAtVerifyRef.current ?? 0)) {
          onBalanceCredited();
          return;
        }
        if (ticks >= LATE_SSV_POLL_TICKS) {
          stopLatePoll();
        }
      });
    }, LATE_SSV_POLL_MS);
  }, [onBalanceCredited, refresh]);

  const startVerifyPoll = useCallback((baseline: number) => {
    stopPoll();
    stopLatePoll();
    balanceAtVerifyRef.current = baseline;
    setAdState('verifying');
    let ticks = 0;
    pollRef.current = setInterval(() => {
      ticks += 1;
      void refresh().then((snap) => {
        // Always evaluate timeout even when snapshot fails (network/RPC errors).
        if (snap && snap.balance > (balanceAtVerifyRef.current ?? 0)) {
          onBalanceCredited();
          return;
        }
        if (ticks >= VERIFY_POLL_TICKS) {
          // Re-enable CTA; keep slower background poll for late SSV.
          // Do NOT mark session failed — server/expiry owns verifying terminal.
          stopPoll();
          setAdState('idle');
          verifyingRef.current = false;
          // Keep activeSessionRef for session_active resume path.
          startLateSsvPoll(balanceAtVerifyRef.current ?? baseline);
        }
      });
    }, VERIFY_POLL_MS);
  }, [onBalanceCredited, refresh, startLateSsvPoll]);

  const onWatchAd = useCallback(async () => {
    if (adBusyRef.current || fillProbeInFlightRef.current) return;
    if (isAnonymous) {
      setAdState('registration_required');
      onRequireRegistration?.();
      return;
    }
    if (offline || isDefinitelyOffline(getNavigatorOnline())) {
      setOffline(true);
      Alert.alert(t('store.offlineTitle'), t('store.offlineBody'));
      return;
    }
    setAdBusyBoth(true);
    setAdState('loading');
    let sessionRef: string | null = null;
    verifyingRef.current = false;
    adSeqRef.current = 0;
    const buildNumber = nativeBuildNumber;
    const platform = Platform.OS === 'ios' ? 'ios' : 'android';
    const attemptTail = tailId(
      `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
      8,
    );

    const pushStep = async (
      step: StoreAdDebugStep & { event?: string; flushNow?: boolean },
    ) => {
      // dispose is noise after terminal outcomes — still log backend, skip UI line.
      const skipUiLine = step.step === 'dispose';
      adSeqRef.current += 1;
      const sequence = adSeqRef.current;
      if (!skipUiLine) {
        const line = [
          step.step,
          step.status ?? step.reason,
          step.errMsg ? truncateDiagText(step.errMsg, 40) : null,
          `b${buildNumber}`,
          `s${sequence}`,
        ]
          .filter(Boolean)
          .join(' · ');
        setAdDebugLine(line);
      }
      await logStoreAdStep({
        event: step.event ?? 'store_ad_load',
        step: step.step,
        phase: step.phase,
        status: step.status ?? step.reason,
        success: step.success,
        reason: step.reason,
        platform: step.platform ?? platform,
        unitMode: step.unitMode,
        unitSuffix: step.unitSuffix,
        sessionTail: step.sessionTail ?? attemptTail,
        modulePresent: step.modulePresent,
        bridgeReady: step.bridgeReady,
        canRequestAds: step.canRequestAds,
        consentFormShown: step.consentFormShown,
        errCode: step.errCode,
        errMsg: step.errMsg,
        sequence,
        buildNumber,
        flushNow: step.flushNow,
      }).catch(() => undefined);
    };

    try {
      const reachable = await refreshConnectivity();
      if (reachable === false) {
        Alert.alert(t('store.offlineTitle'), t('store.offlineBody'));
        setAdState('network_error');
        setAdBusyBoth(false);
        return;
      }
      await pushStep({
        step: 'tap_watch_ad',
        phase: 'preflight',
        status: 'tap',
        success: true,
        platform,
      });

      const ready = await ensureRewardedAdsReady((d) => {
        void pushStep(d);
      });
      if (!ready.available) {
        if (ready.reason === 'consent_required') {
          setAdState('consent_required');
        } else if (ready.reason === 'missing_module' || ready.reason === 'unsupported') {
          // Only a missing native module/platform is fixed by installing a new
          // binary. SDK/network initialization failures remain retryable errors.
          setAdState('unsupported');
        } else {
          setAdState('error');
        }
        setAdBusyBoth(false);
        await pushStep({
          step: 'ready_failed',
          phase: 'terminal',
          status: ready.reason,
          reason: ready.reason,
          success: false,
          flushNow: true,
        });
        return;
      }

      setAdState('loading');
      await pushStep({
        step: 'session_create_start',
        phase: 'load',
        status: 'create_session',
      });
      const session = await createRewardSession(platform);
      if (!session.ok || !session.sessionRef) {
        const err = String(session.error ?? 'unknown');
        if (session.error === 'registration_required') {
          setAdState('registration_required');
          onRequireRegistration?.();
        } else if (session.error === 'session_active') {
          // Unfinished verifying session still open — resume late-SSV poll, not a hard stop.
          setAdState('session_active');
          startVerifyPoll(snapshot?.balance ?? 0);
        } else if (isNetworkRequestError(session.error) || /network|fetch|offline/i.test(err)) {
          setOffline(true);
          setAdState('network_error');
        } else {
          setAdState('error');
        }
        setAdBusyBoth(false);
        await pushStep({
          step: 'session_create_failed',
          phase: 'terminal',
          status: err,
          reason: err,
          success: false,
          errMsg: truncateDiagText(err, 120),
          flushNow: true,
        });
        return;
      }
      sessionRef = session.sessionRef;
      activeSessionRef.current = sessionRef;
      await pushStep({
        step: 'session_create_ok',
        phase: 'load',
        status: 'session_ok',
        success: true,
        sessionTail: tailId(sessionRef, 8),
      });

      // onState only for UI transitions; verify poll starts once from show() path
      // to avoid double markVerifying/startVerifyPoll when earn fires once.
      const controller = createRewardedAdController(platform, {
        onState: (s) => {
          setAdState((prev) => {
            if (prev === 'no_fill' && s === 'error') return prev;
            return s;
          });
        },
        onDebug: (d) => {
          void pushStep(d);
        },
      });
      controllerRef.current?.dispose();
      controllerRef.current = controller;
      if (!controller) {
        setAdState('unsupported');
        setAdBusyBoth(false);
        await pushStep({
          step: 'controller_null',
          phase: 'terminal',
          status: 'missing_module',
          reason: 'missing_module',
          success: false,
          flushNow: true,
        });
        await failSession(sessionRef);
        return;
      }

      const loadState = await controller.load(session.sessionRef);
      await pushStep({
        step: 'load_result',
        phase: loadState === 'ready' ? 'load' : 'terminal',
        status: loadState,
        reason: loadState,
        success: loadState === 'ready',
        sessionTail: tailId(session.sessionRef, 8),
        event: 'store_ad_load',
        flushNow: loadState !== 'ready',
      });

      if (loadState !== 'ready') {
        // Preserve distinct no_fill vs error for CTA copy.
        // Clear busy BEFORE await so a re-render never freezes a grey disabled CTA.
        setAdState(loadState);
        setAdBusyBoth(false);
        controller.dispose();
        controllerRef.current = null;
        await failSession(sessionRef);
        return;
      }

      setAdState('showing');
      await pushStep({
        step: 'show_begin',
        phase: 'show',
        status: 'showing',
        success: true,
        event: 'store_ad_show',
        sessionTail: tailId(session.sessionRef, 8),
      });

      // show() waits for EARNED_REWARD / CLOSED — not present-start.
      // Client reward → verifying only; never mutate wallet balance here.
      const showState = await controller.show();
      controller.dispose();
      controllerRef.current = null;
      if (showState === 'verifying') {
        setAdBusyBoth(false);
        await pushStep({
          step: 'reward_client',
          phase: 'verify',
          status: 'verifying',
          success: true,
          event: 'store_ad_reward_client',
          sessionTail: tailId(sessionRef, 8),
          flushNow: true,
        });
        await markVerifyingSession(sessionRef);
        startVerifyPoll(snapshot?.balance ?? 0);
      } else if (showState === 'dismissed') {
        setAdState('dismissed');
        setAdBusyBoth(false);
        await pushStep({
          step: 'dismissed',
          phase: 'terminal',
          status: 'dismissed',
          success: false,
          event: 'store_ad_dismiss',
          sessionTail: tailId(sessionRef, 8),
          flushNow: true,
        });
        // Only fail if still active (not verifying). Server rejects verifying→failed.
        if (!verifyingRef.current) {
          await failSession(sessionRef);
        }
      } else if (showState === 'no_fill') {
        setAdState('no_fill');
        setAdBusyBoth(false);
        await pushStep({
          step: 'show_no_fill',
          phase: 'terminal',
          status: 'no_fill',
          success: false,
          flushNow: true,
        });
        await failSession(sessionRef);
      } else if (showState === 'network_error') {
        setAdState('network_error');
        setAdBusyBoth(false);
        await pushStep({
          step: 'show_network_error',
          phase: 'terminal',
          status: 'network_error',
          success: false,
          flushNow: true,
        });
        await failSession(sessionRef);
      } else if (showState === 'error') {
        setAdState('error');
        setAdBusyBoth(false);
        await pushStep({
          step: 'show_error',
          phase: 'terminal',
          status: 'error',
          success: false,
          flushNow: true,
        });
        await failSession(sessionRef);
      }
    } finally {
      setAdBusyBoth(false);
    }
  }, [
    isAnonymous,
    offline,
    onRequireRegistration,
    snapshot?.balance,
    startVerifyPoll,
    failSession,
    markVerifyingSession,
    refreshConnectivity,
    setAdBusyBoth,
    t,
  ]);

  /**
   * After no_fill / soft errors, silently re-probe AdMob inventory.
   * When a load succeeds we drop back to idle so the CTA auto-becomes "watch"
   * without the user tapping a grey retry button.
   */
  const silentFillProbe = useCallback(async () => {
    if (fillProbeInFlightRef.current || adBusyRef.current) return;
    if (isAnonymous || offline) return;
    if (!AUTO_FILL_PROBE_STATES.has(adStateRef.current)) return;
    fillProbeInFlightRef.current = true;
    setFillChecking(true);
    let sessionRef: string | null = null;
    try {
      const platform = Platform.OS === 'ios' ? 'ios' : 'android';
      const ready = await ensureRewardedAdsReady();
      if (!ready.available) return;
      const session = await createRewardSession(platform);
      if (!session.ok || !session.sessionRef) return;
      sessionRef = session.sessionRef;
      const controller = createRewardedAdController(platform);
      if (!controller) {
        await failSession(sessionRef);
        return;
      }
      const loadState = await controller.load(session.sessionRef);
      controller.dispose();
      if (loadState === 'ready') {
        // Preloaded fill — free session and surface watch CTA again.
        await failSession(sessionRef);
        sessionRef = null;
        if (AUTO_FILL_PROBE_STATES.has(adStateRef.current)) {
          setAdState('idle');
          setAdDebugLine((prev) =>
            prev ? `${prev} · auto_fill_ready` : 'auto_fill_ready',
          );
          void logStoreAdStep({
            step: 'auto_fill_ready',
            phase: 'ready',
            status: 'idle',
            success: true,
            platform,
            flushNow: true,
          }).catch(() => undefined);
        }
        return;
      }
      await failSession(sessionRef);
      sessionRef = null;
      // Keep existing no_fill/error state; next timer tick will try again.
      if (loadState === 'no_fill' || loadState === 'network_error' || loadState === 'error') {
        setAdState(loadState);
      }
    } catch {
      if (sessionRef) await failSession(sessionRef).catch(() => undefined);
    } finally {
      fillProbeInFlightRef.current = false;
      setFillChecking(false);
    }
  }, [failSession, isAnonymous, offline]);

  const confirmRedeem = useCallback((product: StoreCatalogProduct) => {
    if (isAnonymous) {
      onRequireRegistration?.();
      return;
    }
    if (offline || isDefinitelyOffline(getNavigatorOnline())) {
      setOffline(true);
      Alert.alert(t('store.offlineTitle'), t('store.offlineBody'));
      return;
    }
    if (!snapshot?.canRedeem) return;
    const isTeam = product.scope === 'team';
    if (isTeam && !groupId) {
      Alert.alert(t('store.redeemFailed'), t('store.needTeam'));
      return;
    }
    const teamLine = isTeam
      ? t('store.confirmTeam', { name: groupName ?? t('store.currentTeam') })
      : t('store.confirmPersonal');
    const redeemGroupId = isTeam ? (groupId ?? null) : null;
    Alert.alert(
      t('store.confirmTitle'),
      `${product.displayName}\n${teamLine}\n${t('store.confirmPrice', {
        price: product.priceTokens,
      })}\n${t('store.confirmNonRefundable')}`,
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('store.confirmAction'),
          onPress: () => {
            void (async () => {
              setRedeeming(product.code);
              try {
                const uid = await currentUserIdOrNull();
                if (!uid) {
                  Alert.alert(t('store.redeemFailed'), t('store.registerRequired'));
                  return;
                }
                // Reuse pending key after lost response so retry is idempotent.
                const existing = await readPendingRedeem(uid, product.code, redeemGroupId);
                const clientRequestKey = existing?.clientRequestKey ?? newClientRequestKey();
                if (!existing) {
                  await writePendingRedeem({
                    userId: uid,
                    productCode: product.code,
                    groupId: redeemGroupId,
                    clientRequestKey,
                    createdAt: Date.now(),
                  });
                }
                const result = await redeemStoreProduct(
                  product.code,
                  redeemGroupId,
                  clientRequestKey,
                );
                if (!result.ok) {
                  // Keep pending key only for transport-ish failures so user can retry.
                  if (result.error !== 'insufficient_balance'
                    && result.error !== 'not_applicable'
                    && result.error !== 'product_unavailable'
                    && result.error !== 'not_member'
                    && result.error !== 'idempotency_conflict') {
                    /* keep pending */
                  } else {
                    await clearPendingRedeem(uid, product.code, redeemGroupId);
                  }
                  void diagnostics.write({
                    event: 'store_redemption_failure',
                    source: 'store',
                    status: String(result.error ?? 'error'),
                    success: false,
                  }).catch(() => undefined);
                  if (result.error === 'insufficient_balance') {
                    Alert.alert(
                      t('store.insufficientTitle'),
                      t('store.insufficientBody', {
                        shortfall: result.shortfall ?? product.priceTokens,
                      }),
                    );
                  } else if (result.error === 'not_applicable') {
                    Alert.alert(t('store.notApplicableTitle'), result.message ?? t('store.notApplicableBody'));
                  } else if (result.error === 'idempotency_conflict') {
                    await clearPendingRedeem(uid, product.code, redeemGroupId);
                    Alert.alert(t('store.redeemFailed'), t('store.idempotencyConflict'));
                  } else {
                    Alert.alert(t('store.redeemFailed'), result.error ?? t('store.redeemFailed'));
                  }
                  return;
                }
                await clearPendingRedeem(uid, product.code, redeemGroupId);
                setRedeemed(previous => ({
                  groupId,
                  codes: new Set([...(previous && previous.groupId === groupId ? previous.codes : []), product.code]),
                }));
                void diagnostics.write({
                  event: 'store_redemption_success',
                  source: 'store',
                  status: product.code,
                  success: true,
                }).catch(() => undefined);
                await refresh();
                onEntitlementChanged?.();
              } finally {
                setRedeeming(null);
              }
            })();
          },
        },
      ],
    );
  }, [
    groupId,
    groupName,
    isAnonymous,
    offline,
    onEntitlementChanged,
    onRequireRegistration,
    refresh,
    snapshot?.canRedeem,
    t,
  ]);

  const allProducts = snapshot?.catalog ?? [];
  const teamProducts = allProducts.filter((p) => p.scope === 'team');
  const personalProducts = allProducts.filter((p) => p.scope === 'personal');

  // Deep-link: lift highlighted product to a pin slot under the ad CTA.
  const pinnedProduct = highlight
    ? allProducts.find((p) => p.code === highlight) ?? null
    : null;
  const teamList = pinnedProduct?.scope === 'team'
    ? teamProducts.filter((p) => p.code !== pinnedProduct.code)
    : teamProducts;
  const personalList = pinnedProduct?.scope === 'personal'
    ? personalProducts.filter((p) => p.code !== pinnedProduct.code)
    : personalProducts;

  const balance = snapshot?.balance ?? 0;
  const credits = snapshot?.extraPointCredits ?? 0;

  // Soft inventory / network outcomes stay tappable (or auto-recover). Never
  // gate on a ref — that froze the CTA grey after no_fill (busy cleared post-await).
  const adDisabled =
    (!presentation && isAnonymous)
    || offline
    || adBusy
    || fillChecking
    || adState === 'loading'
    || adState === 'showing'
    || adState === 'verifying'
    || adState === 'unsupported'
    || adState === 'session_active';

  const runtimes = (
    <>
    <StoreGroupRuntime groupId={groupId} groupIdRef={groupIdRef} refresh={refresh} refreshConnectivity={refreshConnectivity}
      setSnapshot={setSnapshot} setLoading={setLoading} setOffline={setOffline} />
    <StoreHighlight highlightProductCode={presentation === undefined || presentation === 'shop' ? highlightProductCode : null} onHighlightConsumed={onHighlightConsumed}
      setHighlight={setHighlight} highlightCardRef={highlightCardRef} />
    <StoreAdSessionLifetime pollRef={pollRef} latePollRef={latePollRef} controllerRef={controllerRef} />
    <StoreFillInventory adState={adState} isAnonymous={isAnonymous} offline={offline} silentFillProbe={silentFillProbe} setFillChecking={setFillChecking} />
    </>
  );

  if (presentation) {
    const adText = adState === 'loading'
      ? t('home.storeAdLoading')
      : adState === 'showing'
        ? t('home.storeAdPlaying')
        : adState === 'verifying' || adState === 'session_active'
          ? t('home.storeAdVerifying')
          : t('home.storeClaim');
    const adFeedback = (offline || ['no_fill', 'error', 'network_error', 'consent_required', 'unsupported'].includes(adState)) && (
      <Text style={homeStoreStyles.hint} accessibilityLiveRegion="polite">
        {offline ? t('store.offlineBody') : adCtaLabel(adState, t, { fillChecking })}
      </Text>
    );
    return (
      <>
        {runtimes}
        {presentation !== 'hidden' ? (
          <View testID={presentation === 'shop' ? 'store-pane' : 'settings-coins'}>
            <View style={homeStoreStyles.wallet}>
              <LinearGradient colors={['#FFF6D6', '#E8C25A', '#A57A1C']}
                start={{ x: 0.16, y: 0.05 }} end={{ x: 0.8, y: 1 }} style={homeStoreStyles.coin} />
              <View style={homeStoreStyles.balanceSlot} testID="store-balance">
                <Animated.View style={{ transform: [{ scale: scaleCoin }] }}>
                  <Text style={[homeStoreStyles.balance, numberFont && { fontFamily: numberFont, fontStyle: 'normal', fontWeight: '400' }]}
                    accessibilityLabel={snapshot ? t('store.balanceA11y', { count: balance }) : t('store.loading')}
                    maxFontSizeMultiplier={GLOBAL_FONT_SCALE_CAP}>
                    {snapshot ? balance : loading ? '…' : '—'}
                  </Text>
                </Animated.View>
              </View>
              <Pressable style={[homeStoreStyles.claim, adDisabled && homeStoreStyles.disabled]}
                onPress={() => { void onWatchAd(); }}
                disabled={adDisabled} accessibilityRole="button" accessibilityState={{ disabled: adDisabled, busy: adBusy }}
                accessibilityLabel={adText} testID="store-ad-cta">
                <Text style={homeStoreStyles.buttonText}>{adText}</Text>
              </Pressable>
            </View>
            {adFeedback}
            {presentation === 'shop' ? (
              <>
                {PAID_CONTENT_ENABLED ? (
                  <PremiumPresentation homeStore showRestore storeAccent={accent} storeNumberFont={numberFont} testID="store-premium"
                    onRequireRegistration={onRequireRegistration} onEntitlementActivated={onEntitlementChanged} />
                ) : null}
                <SkipInitialEntering>
                <View style={homeStoreStyles.products}>
                  {loading && allProducts.length === 0 ? (
                    <View style={homeStoreStyles.product}><ActivityIndicator accessibilityRole="progressbar" color={accent} /></View>
                  ) : null}
                  {!loading && allProducts.length === 0 ? (
                    <MotionView enter="fade"><Text style={homeStoreStyles.hint}>{t('store.emptyCatalog')}</Text></MotionView>
                  ) : null}
                  {(pinnedProduct ? [pinnedProduct, ...allProducts.filter(product => product.code !== pinnedProduct.code)] : allProducts).map((product, index) => {
                    const recent = redeemed && redeemed.groupId === groupId && redeemed.codes.has(product.code);
                    const owned = recent || (product.code === 'personal_live_activity_lifetime' && snapshot?.liveActivityPersonal);
                    const disabled = owned || balance < product.priceTokens || isAnonymous || offline || !!redeeming || !snapshot?.canRedeem;
                    return (
                      <MotionView key={product.code} enter="fade">
                      <View ref={product.code === highlight ? highlightCardRef : undefined}
                        style={[homeStoreStyles.product, index > 0 && homeStoreStyles.divider,
                          product.code === highlight && { backgroundColor: 'rgba(76,111,255,0.14)' }]}>
                        <Text style={homeStoreStyles.productName}>{product.displayName}</Text>
                        <Pressable style={[homeStoreStyles.claim, disabled && homeStoreStyles.unavailable, owned && homeStoreStyles.owned]}
                          testID={`store-redeem-${product.code}`}
                          disabled={disabled} onPress={() => confirmRedeem(product)} accessibilityRole="button"
                          accessibilityState={{ disabled, busy: redeeming === product.code }}
                          accessibilityLabel={owned ? t('home.storeRedeemed') : t('store.confirmPrice', { price: product.priceTokens })}>
                          {owned ? <Ionicons name="checkmark" size={20} color="#34C759" /> : redeeming === product.code ? (
                            <ActivityIndicator accessibilityRole="progressbar" color={accent} />
                          ) : (
                            <>
                              <LinearGradient colors={['#FFF6D6', '#E8C25A', '#A57A1C']} style={homeStoreStyles.smallCoin} />
                              <Text style={[homeStoreStyles.buttonText, disabled && homeStoreStyles.disabledText]}>{product.priceTokens}</Text>
                            </>
                          )}
                        </Pressable>
                      </View>
                      </MotionView>
                    );
                  })}
                </View>
                </SkipInitialEntering>
              </>
            ) : null}
          </View>
        ) : null}
      </>
    );
  }

  return (
    <SkipInitialEntering>
    {runtimes}
    <View
      accessibilityRole="summary"
      accessibilityLabel={t('store.title')}
      testID="store-pane"
    >
      <Text style={[styles.heading, styles.headingFirst]}>{t('store.title')}</Text>

      {PAID_CONTENT_ENABLED && !personalPremiumActive ? (
        <>
          <View style={styles.premiumBlock} testID="store-premium-section">
            <PremiumBanner onPress={() => onOpenSubscribe?.()} testID="store-open-subscribe" />
          </View>

          <View style={styles.sectionDivider} testID="store-premium-ad-divider" />
        </>
      ) : null}

      {loading && !snapshot ? (
        <MotionView enter="fade" style={styles.shellCard} testID="store-loading">
          <ActivityIndicator accessibilityRole="progressbar" color={accent} />
          <Text style={styles.shellHint}>{t('store.loading')}</Text>
        </MotionView>
      ) : null}

      {isAnonymous ? (
        <View style={styles.shellCard} testID="store-anonymous-gate">
          <Text style={styles.balanceLabel}>{t('store.registerRequired')}</Text>
          <Text style={styles.shellHint}>{t('store.registerHint')}</Text>
          <Pressable
            style={[styles.cta, { backgroundColor: accent }]}
            onPress={() => onRequireRegistration?.()}
            testID="store-register"
            accessibilityRole="button"
            accessibilityLabel={t('store.registerCta')}
          >
            <Text style={styles.ctaTextDark}>{t('store.registerCta')}</Text>
          </Pressable>
        </View>
      ) : (
        <>
          <View style={styles.balanceAdRow}>
            <View style={styles.balanceInline} testID="store-balance">
              <Text style={styles.coinGlyph} accessibilityLabel="coin">🪙</Text>
              <Text
                style={styles.balanceInlineValue}
                accessibilityRole="text"
                accessibilityLabel={t('store.balanceA11y', { count: balance })}
                maxFontSizeMultiplier={GLOBAL_FONT_SCALE_CAP}
              >
                {balance}
              </Text>
            </View>
            <Pressable
              style={styles.adChip}
              onPress={() => { void onWatchAd(); }}
              disabled={adDisabled}
              accessibilityRole="button"
              accessibilityState={{
                disabled: adDisabled,
                busy: adState === 'loading' || adState === 'showing' || adState === 'verifying',
              }}
              accessibilityLabel={
                offline
                  ? t('store.offlineTitle')
                  : adCtaLabel(adState, t, { fillChecking })
              }
              testID="store-ad-cta"
            >
              <Text style={styles.adChipText}>
                {offline ? t('store.offlineCta') : t('store.watchAdPlus10')}
              </Text>
            </Pressable>
          </View>
          <Text style={styles.shellHint}>{t('store.adRewardHint')}</Text>
          {adDebugLine ? (
            <Text
              style={styles.adDebugLine}
              testID="store-ad-debug-line"
              selectable
              accessibilityLabel={`ad debug ${adDebugLine}`}
            >
              {`debug: ${adDebugLine}`}
            </Text>
          ) : null}

          {offline ? (
            <Text style={styles.shellHint} testID="store-offline-banner">
              {t('store.offlineBody')}
            </Text>
          ) : null}
        </>
      )}

      {pinnedProduct ? (
        <View ref={highlightCardRef} testID="store-product-pinned" collapsable={false}>
          <Text style={styles.heading}>{t('store.highlightedProduct')}</Text>
          <ProductCard
            product={pinnedProduct}
            balance={balance}
            accent={accent}
            styles={styles}
            t={t}
            highlighted
            redeeming={redeeming === pinnedProduct.code}
            disabled={isAnonymous || offline || !!redeeming}
            onRedeem={() => confirmRedeem(pinnedProduct)}
          />
        </View>
      ) : null}

      <Text style={styles.heading}>{t('store.teamProducts')}</Text>
      {teamList.length === 0 && !loading && !pinnedProduct ? (
        <MotionView key="team-empty" enter="fade" style={styles.shellCard} testID="store-team-empty">
          <Text style={styles.shellHint}>{t('store.emptyCatalog')}</Text>
        </MotionView>
      ) : (
        <MotionView key={teamList.length ? 'team-products' : 'team-grid'} enter="fade" style={styles.productGrid}>
          {teamList.map((p) => (
            <ProductCard
              key={p.code}
              product={p}
              balance={balance}
              accent={accent}
              styles={styles}
              t={t}
              highlighted={false}
              redeeming={redeeming === p.code}
              disabled={isAnonymous || offline || !!redeeming}
              onRedeem={() => confirmRedeem(p)}
            />
          ))}
        </MotionView>
      )}

      <Text style={styles.heading}>{t('store.personalProducts')}</Text>
      {personalList.length === 0 && !loading && pinnedProduct?.scope !== 'personal' ? (
        <MotionView key="personal-empty" enter="fade" style={styles.shellCard} testID="store-personal-empty">
          <Text style={styles.shellHint}>{t('store.emptyCatalog')}</Text>
        </MotionView>
      ) : (
        <MotionView key={personalList.length ? 'personal-products' : 'personal-grid'} enter="fade" style={styles.productGrid}>
          {personalList.map((p) => (
            <ProductCard
              key={p.code}
              product={p}
              balance={balance}
              accent={accent}
              styles={styles}
              t={t}
              highlighted={false}
              redeeming={redeeming === p.code}
              disabled={isAnonymous || offline || !!redeeming}
              onRedeem={() => confirmRedeem(p)}
            />
          ))}
        </MotionView>
      )}

      {credits > 0 ? (
        <Text style={styles.shellHint} testID="store-credits-hint">
          {t('store.extraCreditsRemaining', { count: credits })}
        </Text>
      ) : null}
    </View>
    </SkipInitialEntering>
  );
});

function ProductCard({
  product,
  balance,
  accent,
  styles,
  t,
  highlighted,
  redeeming,
  disabled,
  onRedeem,
}: {
  product: StoreCatalogProduct;
  balance: number;
  accent: string;
  styles: ReturnType<typeof makeStyles>;
  t: TFn;
  highlighted: boolean;
  redeeming: boolean;
  disabled: boolean;
  onRedeem: () => void;
}) {
  const shortfall = Math.max(0, product.priceTokens - balance);
  const canAfford = shortfall === 0;
  return (
    <View
      style={[styles.productCard, highlighted && { borderColor: accent, borderWidth: 1.5 }]}
      accessibilityRole="summary"
      accessibilityLabel={`${product.displayName}, ${product.scope}, ${product.priceTokens}`}
      testID={`store-product-${product.code}`}
      accessibilityState={{ selected: highlighted }}
    >
      <View style={styles.productTop}>
        <View style={styles.productIconBox}>
          <Ionicons
            name={product.scope === 'team' ? 'people-outline' : 'sparkles-outline'}
            size={16}
            color="#37B6FF"
          />
        </View>
        <Text style={styles.productScopeTag}>
          {product.scope === 'team' ? t('store.scopeTeam') : t('store.scopePersonal')}
        </Text>
      </View>
      <Text style={styles.productTitle} numberOfLines={1}>{product.displayName}</Text>
      <Text style={styles.productDesc} numberOfLines={2}>
        {t('store.priceTokens', { count: product.priceTokens })}
      </Text>
      {!canAfford ? (
        <Text style={styles.shortfall}>
          {t('store.shortfall', { count: shortfall })}
        </Text>
      ) : null}
      <Pressable
        style={[
          styles.redeemBtn,
          { backgroundColor: canAfford && !disabled ? accent : glass.fill },
        ]}
        onPress={onRedeem}
        testID={`store-redeem-${product.code}`}
        disabled={disabled || !canAfford || redeeming}
        accessibilityRole="button"
        accessibilityState={{ disabled: disabled || !canAfford || redeeming, busy: redeeming }}
        accessibilityLabel={t('store.redeem')}
      >
        {redeeming ? (
          <ActivityIndicator accessibilityRole="progressbar" color="#111" />
        ) : (
          <Text style={[styles.redeemText, (!canAfford || disabled) && styles.ctaTextMuted]}>
            {t('store.redeem')}
          </Text>
        )}
      </Pressable>
    </View>
  );
}

const makeStyles = (scale: number, boldText: boolean) => {
  const s = (n: number, min = 0) => Math.max(min, Math.round(n * scale));
  return StyleSheet.create({
    heading: {
      fontSize: s(boldText ? 13 : 14, 12),
      fontWeight: boldText ? '600' : '700',
      color: glass.textSecondary,
      marginTop: s(14, 10),
      marginBottom: s(8, 6),
    },
    headingFirst: { marginTop: 0 },
    premiumBlock: {
      marginBottom: s(12, 10),
    },
    balanceAdRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      backgroundColor: 'rgba(255,255,255,0.05)',
      borderRadius: 12,
      minHeight: 58,
      paddingVertical: 10,
      paddingHorizontal: 12,
      marginBottom: s(10, 8),
    },
    balanceInline: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
    coinGlyph: { fontSize: 21, lineHeight: 25 },
    balanceInlineValue: { fontSize: APP_TEXT_SIZE.body, fontWeight: '800', color: '#FFD60A' },
    adChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: 'rgba(255,214,10,0.16)',
      borderRadius: 999,
      minHeight: 44,
      paddingHorizontal: 14,
      paddingVertical: 9,
    },
    adChipText: { color: '#FFD60A', fontSize: APP_TEXT_SIZE.caption, fontWeight: '800' },
    productGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    sectionDivider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: glass.hairline,
      marginBottom: s(12, 10),
    },
    balanceCard: {
      backgroundColor: glass.fill,
      borderRadius: s(14, 12),
      padding: s(14, 12),
      marginBottom: s(10, 8),
    },
    balanceLabel: {
      fontSize: s(13, 12),
      color: glass.textSecondary,
      fontWeight: '600',
    },
    balanceValue: {
      fontSize: s(32, 26),
      fontWeight: '800',
      color: '#fff',
      marginTop: 2,
    },
    shellCard: {
      backgroundColor: glass.fill,
      borderRadius: s(14, 12),
      padding: s(14, 12),
      marginBottom: s(10, 8),
      gap: s(8, 6),
      alignItems: 'flex-start',
    },
    shellHint: {
      fontSize: s(12, 11),
      color: glass.textTertiary,
      marginBottom: s(8, 6),
    },
    adDebugLine: {
      fontSize: s(10, 9),
      color: glass.textTertiary,
      fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
      marginBottom: s(10, 8),
    },
    cta: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      borderRadius: s(14, 12),
      paddingVertical: s(12, 10),
      paddingHorizontal: s(14, 12),
      marginBottom: s(6, 4),
    },
    ctaText: {
      fontSize: s(15, 13),
      fontWeight: '700',
      color: '#111',
    },
    ctaTextDark: {
      fontSize: s(15, 13),
      fontWeight: '700',
      color: '#111',
    },
    ctaTextMuted: { color: glass.textSecondary },
    productCard: {
      backgroundColor: glass.fill,
      borderRadius: 8,
      padding: s(12, 10),
      width: '48%',
      flexGrow: 1,
    },
    productTop: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      gap: 8,
      alignItems: 'center',
      marginBottom: 8,
    },
    productIconBox: {
      width: 28,
      height: 28,
      borderRadius: 8,
      backgroundColor: 'rgba(255,255,255,0.08)',
      alignItems: 'center',
      justifyContent: 'center',
    },
    productScopeTag: {
      backgroundColor: glass.fillStrong,
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 4,
      fontSize: APP_TEXT_SIZE.caption,
      fontWeight: '800',
      color: glass.textSecondary,
    },
    productTitle: {
      fontSize: s(16, 14),
      fontWeight: '700',
      color: '#fff',
    },
    productDesc: {
      fontSize: APP_TEXT_SIZE.caption,
      color: 'rgba(235,235,245,0.48)',
      lineHeight: APP_TEXT_LINE_HEIGHT.caption,
      minHeight: 28,
      marginTop: 4,
      marginBottom: 8,
    },
    productPrice: {
      fontSize: s(14, 12),
      fontWeight: '700',
      color: glass.textSecondary,
    },
    productScope: {
      fontSize: s(12, 11),
      color: glass.textTertiary,
      marginTop: 4,
      marginBottom: 8,
    },
    shortfall: {
      fontSize: s(12, 11),
      color: glass.warn,
      marginBottom: 8,
    },
    redeemBtn: {
      borderRadius: 999,
      minHeight: 44,
      paddingHorizontal: 14,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'rgba(255,255,255,0.1)',
    },
    redeemText: {
      fontSize: APP_TEXT_SIZE.caption,
      fontWeight: '700',
      color: '#fff',
    },
  });
};


const homeStoreStyles = StyleSheet.create({
  wallet: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, marginTop: 14, paddingHorizontal: 16, borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.07)' },
  coin: { width: 34, height: 34, borderRadius: 17 },
  smallCoin: { width: 14, height: 14, borderRadius: 7 },
  balanceSlot: { flex: 1, alignItems: 'flex-start' },
  balance: { fontSize: APP_TEXT_SIZE.heading, fontWeight: '800', fontStyle: 'italic', color: '#fff', fontVariant: ['tabular-nums'] },
  claim: { minWidth: 72, minHeight: 44, borderRadius: 22, paddingHorizontal: 14, paddingVertical: 10, backgroundColor: '#fff', justifyContent: 'center', alignItems: 'center', flexDirection: 'row', gap: 6 },
  disabled: { opacity: 0.6 },
  unavailable: { backgroundColor: 'rgba(255,255,255,0.12)' },
  owned: { backgroundColor: 'transparent' },
  buttonText: { color: '#111', fontSize: APP_TEXT_SIZE.body, fontWeight: '700' },
  disabledText: { color: 'rgba(255,255,255,0.5)' },
  products: { backgroundColor: 'rgba(255,255,255,0.07)', borderRadius: 18, paddingHorizontal: 16, marginTop: 5 },
  product: { flexDirection: 'row', minHeight: 68, paddingVertical: 12, alignItems: 'center', gap: 12 },
  productName: { flex: 1, fontSize: APP_TEXT_SIZE.caption, fontWeight: '600', color: '#fff' },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(255,255,255,0.09)' },
  hint: { paddingVertical: 8, color: 'rgba(255,255,255,0.68)', fontSize: APP_TEXT_SIZE.caption },
});
