import { useMountEffect } from '../hooks/useMountEffect';
import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { isPlainRecord, parseStoredJsonWith } from '../utils/storedJson';
import { readSystemLanguage, subscribeSystemLanguage } from './systemLanguage';
import type { TravelMode } from '../utils/geo';
import {
  DEFAULT_THEME,
  themes,
  type Palette,
  type ThemeName,
} from '../theme';
import {
  getDiagnosticConsentEnabled,
  isDiagnosticConsentEnabled,
  setDiagnosticConsentEnabled,
} from './diagnosticConsent';
import {
  LEGACY_LOCATION_SHARING_KEY,
  LOCATION_SHARING_KEY,
  setLocationSharingConsent,
  subscribeLocationSharingConsent,
} from './locationPrivacy';

/**
 * Device-local user preferences: display settings and the selected transport mode.
 *
 * These are personal display settings (not group state), so they live outside
 * the session/group contexts and persist to AsyncStorage — a relaunch restores
 * the user's last language/theme. The values are read by `useTheme()` (palette)
 * and `useTranslation()` (strings); changing them re-renders the whole tree.
 */

/** Supported UI languages. */
export type Language = 'zh' | 'en';

export const DEFAULT_LANGUAGE: Language = 'zh';

/**
 * In-app text size multiplier (Settings). Applied to design fontSize / layout
 * chrome only — not as a second system Dynamic Type scale. Emoji avatars ignore this.
 * Range: 0.8 (smallest) … 1.2 (largest). Default 1.0 = design sizes.
 */
export type TextScalePref = 0.8 | 0.9 | 1.0 | 1.1 | 1.2;
export const TEXT_SCALE_OPTIONS = [0.8, 0.9, 1.0, 1.1, 1.2] as const;
export const DEFAULT_TEXT_SCALE: TextScalePref = 1.0;

const LANGUAGE_KEY = 'pref.language';
const TRAVEL_MODE_KEY = 'pref.travelMode';
const THEME_KEY = 'pref.theme';
const TEXT_SCALE_KEY = 'pref.textScale';
const HIGH_ACCURACY_KEY = 'pref.highAccuracy';
const OBLIQUE_LOCATE_KEY = 'pref.obliqueLocate';
const LIVE_ACTIVITY_KEY = 'pref.liveActivity';
const MEET_RED_KEY = 'pref.meetRedMin';
const DAY_COLORS_KEY = 'pref.dayColors';
const GATHER_CARD_DEFAULT_EXPANDED_KEY = 'pref.gatherCardDefaultExpanded';
const GATHER_CARD_TITLE_MARQUEE_KEY = 'pref.gatherCardTitleMarquee';
const GATHER_CARD_MARQUEE_SPEED_KEY = 'pref.gatherCardMarqueeSpeed';
const ARRIVAL_RADIUS_KEY = 'pref.arrivalRadiusM';
/** Device-local OTA-07 passive companion presentation (not synced). */
const PASSIVE_COMPANION_MODE_KEY = 'pref.passiveCompanionMode';

/** Marquee scroll speed (px/s). Same constant speed for every gathering title. */
export const MARQUEE_SPEED_MIN = 20;
export const MARQUEE_SPEED_MAX = 80;
export const DEFAULT_MARQUEE_SPEED = 40;

/** Local geofence radius for "arrived" (metres). Four stepped detents. */
export const ARRIVAL_RADIUS_OPTIONS = [30, 50, 100, 300, 500] as const;
export const ARRIVAL_RADIUS_MIN_M = ARRIVAL_RADIUS_OPTIONS[0];
export const ARRIVAL_RADIUS_MAX_M = ARRIVAL_RADIUS_OPTIONS[ARRIVAL_RADIUS_OPTIONS.length - 1];
export const DEFAULT_ARRIVAL_RADIUS_M = 50;

/** Snap to nearest detent; ties choose the lower option. NaN → default 50. */
export function clampArrivalRadiusM(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_ARRIVAL_RADIUS_M;
  let best: (typeof ARRIVAL_RADIUS_OPTIONS)[number] = ARRIVAL_RADIUS_OPTIONS[0];
  let bestDist = Math.abs(value - best);
  for (const option of ARRIVAL_RADIUS_OPTIONS) {
    const dist = Math.abs(value - option);
    if (dist < bestDist || (dist === bestDist && option < best)) {
      best = option;
      bestDist = dist;
    }
  }
  return best;
}

export function clampMarqueeSpeed(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_MARQUEE_SPEED;
  return Math.min(MARQUEE_SPEED_MAX, Math.max(MARQUEE_SPEED_MIN, Math.round(value)));
}

/** Minutes-remaining at which the meet-time countdown turns red. */
export const MEET_RED_OPTIONS = [3, 5, 10] as const;
export const DEFAULT_MEET_RED_MIN = 5;

interface PreferencesValue {
  /** Personal transport mode, persisted on this device outside journey/group state. */
  travelMode: TravelMode;
  setTravelMode: (mode: TravelMode) => void;
  language: Language;
  themeName: ThemeName;
  /** App text size multiplier (0.8–1.2). Default 1.0 = design sizes. */
  textScale: TextScalePref;
  followSystemTextSize: boolean;
  /** Opt-in location tracking with finer fixes and a faster cadence. */
  highAccuracy: boolean;
  /** Master switch for uploading and retaining this device's location. */
  sharingEnabled: boolean;
  /** When true, locate-me tilts the camera to a 30° oblique view. */
  obliqueLocate: boolean;
  /** When true, start iOS Live Activity during an active journey. Default on. */
  liveActivityEnabled: boolean;
  /** Countdown turns red when this many minutes (or fewer) remain. */
  meetRedMin: number;
  /** Custom colors for each day */
  dayColors: Record<number, string>;
  /** Default gathering-card density on this device. */
  gatherCardDefaultExpanded: boolean;
  /** Scroll long collapsed gathering-card titles. Default on. */
  gatherCardTitleMarquee: boolean;
  /** Constant marquee speed in px/s (20–80). Default 40. */
  gatherCardMarqueeSpeed: number;
  /**
   * How close (metres) counts as arrived for local auto-arrival + tools
   * geofence. Device preference; does not require network.
   */
  arrivalRadiusM: number;
  /**
   * OTA-07: simplified passive companion presentation on MapScreen.
   * Device-local only; default off. Not a second navigation tree.
   */
  passiveCompanionMode: boolean;
  /**
   * Opt-in diagnostic / performance / MetricKit logging + batch upload.
   * Default off; enable only after explicit warning confirmation.
   */
  diagnosticUploadEnabled: boolean;
  /** True once the persisted preferences have been loaded from storage. */
  ready: boolean;
  setLanguage: (language: Language) => void;
  followSystemLanguage: () => Promise<void>;
  setThemeName: (theme: ThemeName) => void;
  setTextScale: (scale: TextScalePref) => void;
  setFollowSystemTextSize: () => void;
  setHighAccuracy: (on: boolean) => void;
  setSharingEnabled: (on: boolean) => void;
  setObliqueLocate: (on: boolean) => void;
  setLiveActivityEnabled: (on: boolean) => void;
  setMeetRedMin: (min: number) => void;
  setDayColor: (day: number, color: string) => void;
  setGatherCardDefaultExpanded: (expanded: boolean) => void;
  setGatherCardTitleMarquee: (on: boolean) => void;
  setGatherCardMarqueeSpeed: (pxPerSec: number) => void;
  setArrivalRadiusM: (meters: number) => void;
  setPassiveCompanionMode: (on: boolean) => void;
  setDiagnosticUploadEnabled: (enabled: boolean) => Promise<void>;
  resetDisplayPreferences: () => Promise<void>;
}

const PreferencesContext = createContext<PreferencesValue | undefined>(undefined);

function isLanguage(value: string | null): value is Language {
  return value === 'zh' || value === 'en';
}

function isThemeName(value: string | null): value is ThemeName {
  return value != null && Object.prototype.hasOwnProperty.call(themes, value);
}

function parseTextScalePref(value: string | null): TextScalePref | null {
  if (value == null) return null;
  const n = Number(value);
  return (TEXT_SCALE_OPTIONS as readonly number[]).includes(n)
    ? (n as TextScalePref)
    : null;
}

function isTravelMode(value: string | null | undefined): value is TravelMode {
  return value === 'walk' || value === 'drive' || value === 'transit' || value === 'bicycle';
}

export function PreferencesProvider({ children }: { children: React.ReactNode }) {
  const [travelMode, setTravelModeState] = useState<TravelMode>('walk');
  // A choice made while the storage read is pending owns the mode.
  const travelModeChosenRef = useRef(false);
  const [languageOverride, setLanguageOverride] = useState<Language | null>(null);
  const languageChosen = useRef(false);
  const [systemLanguage, setSystemLanguage] = useState(readSystemLanguage);
  const language = languageOverride ?? systemLanguage;
  useMountEffect(() => subscribeSystemLanguage(setSystemLanguage));
  const [themeName, setThemeNameState] = useState<ThemeName>(DEFAULT_THEME);
  const [textScale, setTextScaleState] = useState<TextScalePref>(DEFAULT_TEXT_SCALE);
  const [followSystemTextSize, setFollowSystemTextSizeState] = useState(true);
  const [highAccuracy, setHighAccuracyState] = useState(false);
  const [sharingEnabled, setSharingEnabledState] = useState(true);
  useMountEffect(() => subscribeLocationSharingConsent(setSharingEnabledState));
  // Default on: locate-me tilts to 30° unless the user opts out in Settings.
  const [obliqueLocate, setObliqueLocateState] = useState(true);
  // Default on: Live Activity during journey unless the user opts out.
  const [liveActivityEnabled, setLiveActivityEnabledState] = useState(true);
  const [meetRedMin, setMeetRedMinState] = useState<number>(DEFAULT_MEET_RED_MIN);
  const [dayColors, setDayColorsState] = useState<Record<number, string>>({});
  const [gatherCardDefaultExpanded, setGatherCardDefaultExpandedState] = useState(false);
  // Default on: long collapsed titles marquee unless the user opts out.
  const [gatherCardTitleMarquee, setGatherCardTitleMarqueeState] = useState(true);
  const [gatherCardMarqueeSpeed, setGatherCardMarqueeSpeedState] =
    useState(DEFAULT_MARQUEE_SPEED);
  const [arrivalRadiusM, setArrivalRadiusMState] = useState(DEFAULT_ARRIVAL_RADIUS_M);
  const [passiveCompanionMode, setPassiveCompanionModeState] = useState(false);
  const [diagnosticUploadEnabled, setDiagnosticUploadEnabledState] = useState(false);
  const [ready, setReady] = useState(false);

  // Restore persisted preferences on launch.
  useMountEffect(() => {
    let active = true;
    (async () => {
      try {
        const [
          storedLang,
          storedTheme,
          storedTextScale,
          storedHighAccuracy,
          storedSharingEnabled,
          storedLegacySharingEnabled,
          storedObliqueLocate,
          storedLiveActivity,
          storedMeetRed,
          storedDayColors,
          storedGatherCardDefaultExpanded,
          storedGatherCardTitleMarquee,
          storedGatherCardMarqueeSpeed,
          storedArrivalRadius,
          storedPassiveCompanionMode,
          storedTravelMode,
        ] = await AsyncStorage.multiGet([
          LANGUAGE_KEY,
          THEME_KEY,
          TEXT_SCALE_KEY,
          HIGH_ACCURACY_KEY,
          LOCATION_SHARING_KEY,
          LEGACY_LOCATION_SHARING_KEY,
          OBLIQUE_LOCATE_KEY,
          LIVE_ACTIVITY_KEY,
          MEET_RED_KEY,
          DAY_COLORS_KEY,
          GATHER_CARD_DEFAULT_EXPANDED_KEY,
          GATHER_CARD_TITLE_MARQUEE_KEY,
          GATHER_CARD_MARQUEE_SPEED_KEY,
          ARRIVAL_RADIUS_KEY,
          PASSIVE_COMPANION_MODE_KEY,
          TRAVEL_MODE_KEY,
        ]);
        const diagnosticConsent = await getDiagnosticConsentEnabled();
        if (!active) return;
        setDiagnosticUploadEnabledState(diagnosticConsent);
        if (!travelModeChosenRef.current) {
          const mode = storedTravelMode?.[1];
          setTravelModeState(isTravelMode(mode) ? mode : 'walk');
        }
        if (!languageChosen.current && isLanguage(storedLang[1])) setLanguageOverride(storedLang[1]);
        if (isThemeName(storedTheme[1])) setThemeNameState(storedTheme[1]);
        const parsedTextScale = parseTextScalePref(storedTextScale[1]);
        setFollowSystemTextSizeState(parsedTextScale === null);
        if (parsedTextScale != null) setTextScaleState(parsedTextScale);
        if (storedHighAccuracy[1] === 'true') setHighAccuracyState(true);
        const persistedSharing =
          storedSharingEnabled[1] ?? storedLegacySharingEnabled[1];
        if (persistedSharing === 'false') setSharingEnabledState(false);
        else if (persistedSharing === 'true') setSharingEnabledState(true);
        if (storedSharingEnabled[1] == null && storedLegacySharingEnabled[1] != null) {
          await AsyncStorage.setItem(
            LOCATION_SHARING_KEY,
            storedLegacySharingEnabled[1],
          );
          await AsyncStorage.removeItem(LEGACY_LOCATION_SHARING_KEY);
        }
        // Only override default-on when the user has explicitly stored a value.
        if (storedObliqueLocate[1] === 'false') setObliqueLocateState(false);
        else if (storedObliqueLocate[1] === 'true') setObliqueLocateState(true);
        if (storedLiveActivity[1] === 'false') setLiveActivityEnabledState(false);
        else if (storedLiveActivity[1] === 'true') setLiveActivityEnabledState(true);
        const red = Number(storedMeetRed[1]);
        if ((MEET_RED_OPTIONS as readonly number[]).includes(red)) setMeetRedMinState(red);
        if (storedDayColors[1]) {
          const parsedColors = parseStoredJsonWith(storedDayColors[1], (parsed) => {
            if (!isPlainRecord(parsed)) return null;
            const valid: Record<number, string> = {};
            for (const [key, value] of Object.entries(parsed)) {
              const day = Number(key);
              if (Number.isInteger(day) && typeof value === 'string') {
                valid[day] = value;
              }
            }
            return valid;
          });
          if (parsedColors) setDayColorsState(parsedColors);
        }
        if (storedGatherCardDefaultExpanded[1] === 'true') {
          setGatherCardDefaultExpandedState(true);
        }
        // Default on; only override when the user has explicitly stored a value.
        if (storedGatherCardTitleMarquee[1] === 'false') {
          setGatherCardTitleMarqueeState(false);
        } else if (storedGatherCardTitleMarquee[1] === 'true') {
          setGatherCardTitleMarqueeState(true);
        }
        if (storedGatherCardMarqueeSpeed[1] != null) {
          const speed = Number(storedGatherCardMarqueeSpeed[1]);
          if (Number.isFinite(speed)) {
            setGatherCardMarqueeSpeedState(clampMarqueeSpeed(speed));
          }
        }
        if (storedArrivalRadius[1] != null) {
          const radius = Number(storedArrivalRadius[1]);
          if (Number.isFinite(radius)) {
            setArrivalRadiusMState(clampArrivalRadiusM(radius));
          }
        }
        if (storedPassiveCompanionMode[1] === 'true') {
          setPassiveCompanionModeState(true);
        } else if (storedPassiveCompanionMode[1] === 'false') {
          setPassiveCompanionModeState(false);
        }
      } finally {
        if (active) setReady(true);
      }
    })();
    return () => {
      active = false;
    };
  });

  const setTravelMode = useCallback((mode: TravelMode) => {
    const next = isTravelMode(mode) ? mode : 'walk';
    travelModeChosenRef.current = true;
    setTravelModeState(next);
    void AsyncStorage.setItem(TRAVEL_MODE_KEY, next);
  }, []);

  const setLanguage = useCallback((next: Language) => {
    languageChosen.current = true;
    setLanguageOverride(next);
    void AsyncStorage.setItem(LANGUAGE_KEY, next);
  }, []);

  const followSystemLanguage = useCallback(async () => {
    await AsyncStorage.removeItem(LANGUAGE_KEY);
    languageChosen.current = true;
    setLanguageOverride(null);
  }, []);

  const setThemeName = useCallback((next: ThemeName) => {
    setThemeNameState(next);
    void AsyncStorage.setItem(THEME_KEY, next);
  }, []);

  const setTextScale = useCallback((next: TextScalePref) => {
    setFollowSystemTextSizeState(false);
    setTextScaleState(next);
    void AsyncStorage.setItem(TEXT_SCALE_KEY, String(next));
  }, []);

  const setFollowSystemTextSize = useCallback(() => {
    setFollowSystemTextSizeState(true);
    setTextScaleState(DEFAULT_TEXT_SCALE);
    void AsyncStorage.removeItem(TEXT_SCALE_KEY);
  }, []);

  const setHighAccuracy = useCallback((on: boolean) => {
    setHighAccuracyState(on);
    void AsyncStorage.setItem(HIGH_ACCURACY_KEY, on ? 'true' : 'false');
  }, []);

  const setSharingEnabled = useCallback((on: boolean) => {
    setLocationSharingConsent(on);
    setSharingEnabledState(on);
    void AsyncStorage.setItem(LOCATION_SHARING_KEY, on ? 'true' : 'false');
  }, []);

  const setObliqueLocate = useCallback((on: boolean) => {
    setObliqueLocateState(on);
    void AsyncStorage.setItem(OBLIQUE_LOCATE_KEY, on ? 'true' : 'false');
  }, []);

  const setLiveActivityEnabled = useCallback((on: boolean) => {
    setLiveActivityEnabledState(on);
    void AsyncStorage.setItem(LIVE_ACTIVITY_KEY, on ? 'true' : 'false');
  }, []);

  const setMeetRedMin = useCallback((min: number) => {
    setMeetRedMinState(min);
    void AsyncStorage.setItem(MEET_RED_KEY, String(min));
  }, []);

  const setDayColor = useCallback((day: number, color: string) => {
    setDayColorsState((prev) => {
      const next = { ...prev, [day]: color };
      void AsyncStorage.setItem(DAY_COLORS_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const setGatherCardDefaultExpanded = useCallback((expanded: boolean) => {
    setGatherCardDefaultExpandedState(expanded);
    void AsyncStorage.setItem(
      GATHER_CARD_DEFAULT_EXPANDED_KEY,
      expanded ? 'true' : 'false',
    );
  }, []);

  const setGatherCardTitleMarquee = useCallback((on: boolean) => {
    const next = Boolean(on);
    setGatherCardTitleMarqueeState(next);
    void AsyncStorage.setItem(
      GATHER_CARD_TITLE_MARQUEE_KEY,
      next ? 'true' : 'false',
    );
  }, []);

  const setGatherCardMarqueeSpeed = useCallback((pxPerSec: number) => {
    const next = clampMarqueeSpeed(pxPerSec);
    setGatherCardMarqueeSpeedState(next);
    void AsyncStorage.setItem(GATHER_CARD_MARQUEE_SPEED_KEY, String(next));
  }, []);

  const setArrivalRadiusM = useCallback((meters: number) => {
    const next = clampArrivalRadiusM(meters);
    setArrivalRadiusMState(next);
    void AsyncStorage.setItem(ARRIVAL_RADIUS_KEY, String(next));
  }, []);

  const setPassiveCompanionMode = useCallback((on: boolean) => {
    const next = Boolean(on);
    setPassiveCompanionModeState(next);
    void AsyncStorage.setItem(PASSIVE_COMPANION_MODE_KEY, next ? 'true' : 'false');
  }, []);

  const setDiagnosticUploadEnabled = useCallback(async (next: boolean) => {
    const pending = setDiagnosticConsentEnabled(next);
    if (!next) setDiagnosticUploadEnabledState(false);
    try { await pending; }
    finally { setDiagnosticUploadEnabledState(isDiagnosticConsentEnabled()); }
  }, []);

  const resetDisplayPreferences = useCallback(async () => {
    await AsyncStorage.multiRemove([
      LANGUAGE_KEY, THEME_KEY, TEXT_SCALE_KEY, TRAVEL_MODE_KEY, OBLIQUE_LOCATE_KEY,
      LIVE_ACTIVITY_KEY, MEET_RED_KEY, DAY_COLORS_KEY, GATHER_CARD_DEFAULT_EXPANDED_KEY,
      GATHER_CARD_TITLE_MARQUEE_KEY, GATHER_CARD_MARQUEE_SPEED_KEY, ARRIVAL_RADIUS_KEY,
      PASSIVE_COMPANION_MODE_KEY,
    ]);
    languageChosen.current = true;
    setLanguageOverride(null);
    setThemeNameState(DEFAULT_THEME);
    setTextScaleState(DEFAULT_TEXT_SCALE);
    setFollowSystemTextSizeState(true);
    travelModeChosenRef.current = true;
    setTravelModeState('walk');
    setObliqueLocateState(true);
    setLiveActivityEnabledState(true);
    setMeetRedMinState(DEFAULT_MEET_RED_MIN);
    setDayColorsState({});
    setGatherCardDefaultExpandedState(false);
    setGatherCardTitleMarqueeState(true);
    setGatherCardMarqueeSpeedState(DEFAULT_MARQUEE_SPEED);
    setArrivalRadiusMState(DEFAULT_ARRIVAL_RADIUS_M);
    setPassiveCompanionModeState(false);
    await setDiagnosticUploadEnabled(false);
  }, [setDiagnosticUploadEnabled]);

  const value = useMemo<PreferencesValue>(
    () => ({
      travelMode,
      setTravelMode,
      language,
      themeName,
      textScale,
      followSystemTextSize,
      highAccuracy,
      sharingEnabled,
      obliqueLocate,
      liveActivityEnabled,
      meetRedMin,
      dayColors,
      gatherCardDefaultExpanded,
      gatherCardTitleMarquee,
      gatherCardMarqueeSpeed,
      arrivalRadiusM,
      passiveCompanionMode,
      diagnosticUploadEnabled,
      ready,
      setLanguage,
      followSystemLanguage,
      setThemeName,
      setTextScale,
      setFollowSystemTextSize,
      setHighAccuracy,
      setSharingEnabled,
      setObliqueLocate,
      setLiveActivityEnabled,
      setMeetRedMin,
      setDayColor,
      setGatherCardDefaultExpanded,
      setGatherCardTitleMarquee,
      setGatherCardMarqueeSpeed,
      setArrivalRadiusM,
      setPassiveCompanionMode,
      setDiagnosticUploadEnabled,
      resetDisplayPreferences,
    }),
    [
      travelMode,
      setTravelMode,
      language,
      themeName,
      textScale,
      followSystemTextSize,
      highAccuracy,
      sharingEnabled,
      obliqueLocate,
      liveActivityEnabled,
      meetRedMin,
      dayColors,
      gatherCardDefaultExpanded,
      gatherCardTitleMarquee,
      gatherCardMarqueeSpeed,
      arrivalRadiusM,
      passiveCompanionMode,
      diagnosticUploadEnabled,
      ready,
      setLanguage,
      followSystemLanguage,
      setThemeName,
      setTextScale,
      setFollowSystemTextSize,
      setHighAccuracy,
      setSharingEnabled,
      setObliqueLocate,
      setLiveActivityEnabled,
      setMeetRedMin,
      setDayColor,
      setGatherCardDefaultExpanded,
      setGatherCardTitleMarquee,
      setGatherCardMarqueeSpeed,
      setArrivalRadiusM,
      setPassiveCompanionMode,
      setDiagnosticUploadEnabled,
      resetDisplayPreferences,
    ],
  );

  return (
    <PreferencesContext.Provider value={value}>
      {children}
    </PreferencesContext.Provider>
  );
}

export function usePreferences(): PreferencesValue {
  const ctx = useContext(PreferencesContext);
  if (!ctx) {
    throw new Error('usePreferences must be used within a PreferencesProvider');
  }
  return ctx;
}

/**
 * The active colour palette plus its name. Screens build their styles from
 * `colors` (e.g. `useMemo(() => makeStyles(colors), [colors])`) so switching
 * the theme restyles the whole app.
 */
export function useTheme(): { colors: Palette; themeName: ThemeName } {
  const { themeName } = usePreferences();
  return { colors: themes[themeName], themeName };
}
