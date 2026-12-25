import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Appearance, Platform, type AppStateStatus, View } from 'react-native';
import {
  DarkTheme,
  DefaultTheme,
  NavigationContainer,
  createNavigationContainerRef,
  type NavigationState,
} from '@react-navigation/native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import * as Updates from 'expo-updates';
import { useFonts, Fredoka_500Medium, Fredoka_600SemiBold } from '@expo-google-fonts/fredoka';
import RootNavigator from './src/navigation/RootNavigator';
import OnboardingScreen from './src/onboarding/OnboardingScreen';
import {
  readOnboardingReplayIntent,
} from './src/onboarding/sync';
import {
  isOnboardingHomeBoundary,
  shouldRecheckOnboardingOnRouteChange,
} from './src/onboarding/gate';
import AppErrorBoundary from './src/components/AppErrorBoundary';
import CrookIcon from './src/components/CrookIcon';
import WaveLoading from './src/components/WaveLoading';
import { installGlobalErrorLogger } from './src/utils/activityLog';
import { SessionProvider, useSession } from './src/state/SessionContext';
import {
  PreferencesProvider,
  usePreferences,
  useTheme,
} from './src/state/PreferencesContext';
import { metrics } from './src/native';
import { ensureTrackingAuthorization } from './src/native/trackingTransparency';
import { diagnostics } from './src/state/diagnostics';
import { RESUME_SETTLE_MS } from './src/state/foregroundUi';
import { uploadMetricPayloadBatch } from './src/api/services/DiagnosticService';
import {
  classifyCrashClass,
  classifyMetricPayload,
} from './src/utils/crashClass';
import { uploadPerformanceBatch } from './src/api/services/PerformanceService';
import {
  configurePerformanceTracing,
  flushPerformance,
  purgePerformance,
  setLastLaunchPhase,
  setLastRoute,
  setPerformanceAppState,
  setPerformancePlatform,
  startPerformanceMonitor,
} from './src/state/performance';
import {
  configureEnergySignpost,
  energyObservability,
} from './src/state/energyObservability';
import {
  configureLogBatchScheduler,
  setLogBatchSchedulerAppState,
  setLogBatchSchedulerEnabled,
  stopLogBatchScheduler,
} from './src/state/logBatchScheduler';
import { getDiagnosticConsentRevision, isDiagnosticConsentCurrent } from './src/state/diagnosticConsent';
import { uploadLocalLogs } from './src/utils/uploadLocalLogs';
import { startOtaUpdateBootstrap } from './src/utils/otaUpdates';
import AppRuntimes from './src/components/AppRuntimes';
import PasswordRecoveryScreen from './src/screens/PasswordRecoveryScreen';
import { initializeCoreDataLayer } from './src/state/coreDataSync';
import { startCoreSyncRuntime } from './src/state/coreSyncRuntime';
import { MotionView } from './src/components/MotionView';

// Keep every RN-native presentation dark, regardless of the iOS system scheme.
Appearance.setColorScheme('dark');

/**
 * Navigation theme + status bar follow the active palette, so the header and
 * screen backgrounds restyle when the user switches theme in Settings.
 */
function ThemedNavigation() {

  const { colors } = useTheme();
  const { ready, diagnosticUploadEnabled } = usePreferences();
  const { initializing, user, membership, isPasswordRecovery, passwordRecoverySuccess } = useSession();
  // Fredoka is the design's display face (gathering-point titles, ETA numerals,
  // Live Activity numbers). Held alongside the session/onboarding splash so the
  // first screen never flashes system font before Fredoka swaps in.
  const userId = user?.id;
  const [fontsLoaded, fontError] = useFonts({ Fredoka_500Medium, Fredoka_600SemiBold, BricolageGrotesque: require('./assets/fonts/BricolageGrotesque.ttf') });
  const fontsReady = fontsLoaded || Boolean(fontError);

  useEffect(() => metrics.startRuntimePowerMonitoring(), []);

  // ATT is only shown while the app is active; wait until the first screen is ready.
  useEffect(() => {
    if (initializing || !fontsReady) return;
    void ensureTrackingAuthorization();
  }, [initializing, fontsReady]);

  useEffect(() => {
    if (initializing) return;
    setLastLaunchPhase('session_resolved');
    void metrics.markLaunchPhase('session_resolved');
  }, [initializing]);

  // OTA-04: open SQLite core snapshot + operation outbox on session ready.
  useEffect(() => {
    if (initializing) return;
    void initializeCoreDataLayer().catch(() => undefined);
    if (user?.id) return startCoreSyncRuntime();
  }, [initializing, user?.id]);

  useEffect(() => {
    if (!ready || initializing || !userId) return;

    if (!diagnosticUploadEnabled) {
      stopLogBatchScheduler();
      setLogBatchSchedulerEnabled(false);
      void diagnostics.purge().catch(() => undefined);
      void purgePerformance().catch(() => undefined);
      void metrics.setCollectionEnabled(false).catch(() => undefined);
      void metrics.purgePayloads().catch(() => undefined);
      return;
    }

    let cancelled = false;
    const consentRevision = getDiagnosticConsentRevision();
    const isCurrent = () => !cancelled && isDiagnosticConsentCurrent(consentRevision);
    const recordForeground = (source: 'launch' | 'resume') => diagnostics.write({
      event: 'app_foreground',
      source,
      updateId: Updates.isEmbeddedLaunch ? 'embedded' : Updates.updateId ?? 'embedded',
      runtimeVersion: String(Updates.runtimeVersion ?? 'unknown'),
    });
    configurePerformanceTracing(uploadPerformanceBatch);
    configureLogBatchScheduler(async () => {
      if (!isCurrent()) return { sent: 0, remaining: 0 };
      const logs = await uploadLocalLogs();
      if (!isCurrent()) return { sent: 0, remaining: 0 };
      const allPayloads = await metrics.drainPayloads();
      if (!isCurrent()) return { sent: 0, remaining: 0 };
      const { acceptedIds, expiredIds } = await uploadMetricPayloadBatch(allPayloads, isCurrent);
      if (!isCurrent()) return { sent: 0, remaining: 0 };
      for (const payload of allPayloads.filter(item => acceptedIds.includes(item.id))) {
        // Allow-listed crash class only — never raw MetricKit JSON in diagnostics.
        const crashClass = classifyMetricPayload(payload.kind, payload.json);
        void diagnostics
          .write({
            event: 'metric_payload_classified',
            source: payload.kind,
            errorCode: crashClass,
            reason: crashClass,
            success: true,
          })
          .catch(() => undefined);
      }
      await metrics.removePayloads([...acceptedIds, ...expiredIds]);
      return {
        sent: logs.diagnosticSent + logs.performanceSent + acceptedIds.length,
        remaining:
          logs.diagnosticRemaining +
          logs.performanceRemaining +
          Math.max(0, allPayloads.length - acceptedIds.length - expiredIds.length),
      };
    });
    setLogBatchSchedulerEnabled(true);
    setLogBatchSchedulerAppState(AppState.currentState);
    setPerformanceAppState(AppState.currentState);
    setPerformancePlatform(Platform.OS);
    // Login / consent restored: flush any queued errors immediately.
    void flushPerformance().catch(() => undefined);
    let stopMonitor: (() => void) | null = null;
    void recordForeground('launch').catch(() => undefined);
    void metrics
      .setCollectionEnabled(true)
      .then(() => {
        if (cancelled) return;
        stopMonitor = startPerformanceMonitor();
      })
      .catch(() => undefined);

    // Foreground resume: retry pending uploads; push app state for sample gating.
    let settle: ReturnType<typeof setTimeout> | undefined;
    const onAppState = (next: AppStateStatus) => {
      if (next === 'background') {
        energyObservability.event('background_transition');
      }
      setPerformanceAppState(next);
      clearTimeout(settle);
      if (next !== 'active') {
        setLogBatchSchedulerAppState(next);
        return;
      }
      settle = setTimeout(() => {
        setLogBatchSchedulerAppState(next);
        void recordForeground('resume').catch(() => undefined);
        void flushPerformance().catch(() => undefined);
      }, RESUME_SETTLE_MS);
    };
    const appSub = AppState.addEventListener('change', onAppState);

    return () => {
      cancelled = true;
      clearTimeout(settle);
      stopMonitor?.();
      stopLogBatchScheduler();
      setLogBatchSchedulerEnabled(false);
      void metrics.setCollectionEnabled(false).catch(() => undefined);
      appSub.remove();
    };
  }, [ready, diagnosticUploadEnabled, initializing, userId]);

  const [needsOnboarding, setNeedsOnboarding] = useState<boolean | null>(null);
  const onboardingReadGen = useRef(0);
  const lastRouteNameRef = useRef<string | null>(null);

  const reevaluateOnboarding = useCallback((mode: 'session' | 'consume') => {
    const gen = ++onboardingReadGen.current;
    const routeName = mode === 'consume' ? 'RoleSelect' : lastRouteNameRef.current;
    const atHomeBoundary = isOnboardingHomeBoundary({
      hasUser: Boolean(user),
      hasMembership: Boolean(membership),
      routeName,
    });
    if (!atHomeBoundary) {
      setNeedsOnboarding(false);
      return;
    }
    void (async () => {
      const replayIntent = await readOnboardingReplayIntent();
      if (gen !== onboardingReadGen.current) return;
      setNeedsOnboarding(replayIntent);
    })();
  }, [user, membership]);

  useEffect(() => {
    reevaluateOnboarding('session');
  }, [reevaluateOnboarding]);

  const navigatorReady =
    !initializing && needsOnboarding === false && fontsReady;

  const startupReloadAllowedRef = useRef(true);
  useEffect(() => {
    if (!initializing && needsOnboarding !== null && fontsReady) {
      startupReloadAllowedRef.current = false;
    }
  }, [initializing, needsOnboarding, fontsReady]);
  useEffect(() => startOtaUpdateBootstrap(() => startupReloadAllowedRef.current), []);

  useEffect(() => {
    if (!navigatorReady) return;
    energyObservability.endSpan('launch');
    setLastLaunchPhase('navigation_ready');
    void metrics.markLaunchPhase('navigation_ready');
    const timer = setTimeout(() => {
      setLastLaunchPhase('stable');
      void metrics.markLaunchPhase('stable');
    }, 30_000);
    return () => clearTimeout(timer);
  }, [navigatorReady]);

  if (initializing || needsOnboarding === null || !fontsReady) {
    return (
      <MotionView
        key="splash"
        exit="fade"
        style={{
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.background,
        }}
      >
        <CrookIcon size={96} color={colors.accent} glow />
        <View
          testID="splash-bouncing-dots"
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: '33%',
            alignItems: 'center',
          }}
        >
          <WaveLoading size="large" color={colors.accent} />
        </View>
      </MotionView>
    );
  }

  if (isPasswordRecovery || passwordRecoverySuccess) {
    return (
      // eslint-disable-next-line hither/no-fading-glass -- its SafePressable never takes the native glass form
      <MotionView key="password-recovery" enter="fade" style={{ flex: 1 }}>
        <PasswordRecoveryScreen />
        <StatusBar style="light" />
      </MotionView>
    );
  }

  if (needsOnboarding) {
    return (
      <MotionView key="onboarding" enter="fade" exit="fade" style={{ flex: 1 }}>
        <OnboardingScreen onDone={() => setNeedsOnboarding(false)} />
        {/* BUG-04: glass chrome is always dark — force light status icons. */}
        <StatusBar style="light" />
      </MotionView>
    );
  }

  // Glass UI is always dark (see glass.ts); map theme can still be day/dusk/night.
  // Prefer DarkTheme for chrome so system-tinted controls don't go light.
  const base = DarkTheme;
  const navTheme = {
    ...base,
    colors: {
      ...base.colors,
      background: colors.background,
      card: colors.background,
      text: colors.textPrimary,
      primary: colors.accent,
      border: colors.border,
    },
  };

  return (
    <View key="navigation" style={{ flex: 1 }}>
      <NavigationContainer
        ref={navigationRef}
        theme={navTheme}
        onReady={() => {
          const deepest = getDeepestRoute(navigationRef.getRootState());
          if (deepest) {
            setLastRoute(deepest.name, deepest.key);
            lastRouteNameRef.current = deepest.name;
          }
        }}
        onStateChange={(state) => {
          const deepest = getDeepestRoute(state);
          if (deepest) setLastRoute(deepest.name, deepest.key);
          const nextName = deepest?.name ?? null;
          if (shouldRecheckOnboardingOnRouteChange(lastRouteNameRef.current, nextName)) {
            lastRouteNameRef.current = nextName;
            reevaluateOnboarding('consume');
            return;
          }
          lastRouteNameRef.current = nextName;
        }}
      >
        <RootNavigator />
        <StatusBar style="light" />
      </NavigationContainer>
    </View>
  );
}

const navigationRef = createNavigationContainerRef();

/** Deepest focused route name/key for error correlation. */
function getDeepestRoute(
  state: NavigationState | undefined,
): { name: string; key: string } | null {
  if (!state || !state.routes?.length) return null;
  let current: NavigationState | undefined = state;
  let route = current.routes[current.index ?? 0];
  while (route?.state && typeof route.state === 'object' && 'routes' in route.state) {
    current = route.state as NavigationState;
    route = current.routes[current.index ?? 0];
  }
  if (!route || typeof route.name !== 'string') return null;
  return {
    name: route.name,
    key: typeof route.key === 'string' ? route.key : '',
  };
}

installGlobalErrorLogger();

export default function App() {
  useEffect(() => {
    configureEnergySignpost((name, phase, token) => metrics.signpost(name, phase, token));
    energyObservability.markLaunch();
    const launchSpan = energyObservability.beginSpan('launch');
    setLastLaunchPhase('js_root_mounted');
    void metrics.markLaunchPhase('js_root_mounted');
    void metrics
      .previousLaunch()
      .then((previous) => {
        if (!previous) return;
        const crashClass = classifyCrashClass({
          event: 'previous_launch_incomplete',
          errorCode: 'previous_launch_incomplete',
        });
        return diagnostics.write({
          event: 'previous_launch_incomplete',
          source: previous.phase,
          mode: previous.build,
          errorCode: crashClass,
          reason: crashClass,
          success: false,
        });
      })
      .catch(() => undefined);
    return () => {
      energyObservability.endSpan('launch', launchSpan ?? undefined);
    };
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <AppErrorBoundary>
        <SafeAreaProvider>
          <PreferencesProvider>
            <SessionProvider>
              <View collapsable={false} style={{ flex: 1 }}>
                <ThemedNavigation />
              </View>
              <AppRuntimes />
            </SessionProvider>
          </PreferencesProvider>
        </SafeAreaProvider>
      </AppErrorBoundary>
    </GestureHandlerRootView>
  );
}
