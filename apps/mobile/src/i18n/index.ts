import { useMemo } from 'react';
import { usePreferences, type Language } from '../state/PreferencesContext';
import { en } from './locales/en';
import { zh } from './locales/zh';

/**
 * Lightweight in-app i18n.
 *
 * Each language owns a complete catalog under `locales/`. Screens read copy via
 * `useTranslation()`, which resolves against the language in PreferencesContext.
 *
 * `t(key, params)` does simple `{name}`-style interpolation.
 * Expand phase: locale files are complete; call sites keep using this module.
 */

type Dict = Record<string, string>;

export const translations: Record<Language, Dict> = {
  zh: zh as Dict,
  en: en as Dict,
};

/** Last language chosen by PreferencesProvider (for class components / non-hooks). */
let activeLanguage: Language = 'zh';

const languageListeners = new Set<(language: Language) => void>();

/** Called from PreferencesProvider whenever language changes. */
export function setActiveLanguage(language: Language): void {
  if (language === activeLanguage) return;
  activeLanguage = language;
  for (const listener of languageListeners) listener(language);
}

/** Notified when PreferencesProvider switches the app language. */
export function onActiveLanguageChange(listener: (language: Language) => void): () => void {
  languageListeners.add(listener);
  return () => {
    languageListeners.delete(listener);
  };
}

export function getActiveLanguage(): Language {
  return activeLanguage;
}

/**
 * Public key type for `t()`. Kept as `keyof` the runtime catalog map so existing
 * call sites that pass dynamic keys stay type-compatible (expand phase).
 */
export type TranslationKey = keyof typeof translations.zh;

/** Interpolate `{name}` placeholders from `params`. */
function interpolate(template: string, params?: Record<string, string | number>): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in params ? String(params[key]) : match,
  );
}

export function translate(
  language: Language,
  key: TranslationKey,
  params?: Record<string, string | number>,
): string {
  const dict = translations[language];
  return interpolate(dict[key] ?? translations.zh[key] ?? key, params);
}

export interface Translator {
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
  language: Language;
}

/** Resolve user-facing strings against the active language. */
export function useTranslation(): Translator {
  const { language } = usePreferences();
  // Keep non-hook callers (error boundary, FGS) in sync with the UI language.
  setActiveLanguage(language);
  const dict = translations[language];
  return useMemo(() => ({
    language,
    t: (key, params) => translate(language, key, params),
  }), [dict, language]);
}

/** Flat key list for catalog-contract tests (sorted). */
export function translationKeys(language: Language = 'zh'): string[] {
  return Object.keys(translations[language]).sort();
}
