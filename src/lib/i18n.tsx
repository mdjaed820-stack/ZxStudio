import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  EN_TO_BN_DICT,
  interpolateTemplate,
  readStoredLocale,
  translateDynamicProductText,
  writeStoredLocale,
  type AppLocale,
  type TranslationKey,
} from './banglaTranslator';

interface I18nContextValue {
  locale: AppLocale;
  setLocale: (next: AppLocale) => void;
  toggleLocale: () => void;
  t: (key: TranslationKey, fallbackEn: string, vars?: Record<string, string | number>) => string;
  td: (englishText: string) => string;
}

const I18nContext = createContext<I18nContextValue>({
  locale: 'en',
  setLocale: () => {},
  toggleLocale: () => {},
  t: (_key, fallbackEn, vars) => interpolateTemplate(fallbackEn, vars),
  td: (englishText) => englishText,
});

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<AppLocale>(() => readStoredLocale());

  const setLocale = useCallback((next: AppLocale) => {
    setLocaleState(next);
    writeStoredLocale(next);
  }, []);

  const toggleLocale = useCallback(() => {
    setLocaleState((prev) => {
      const next: AppLocale = prev === 'en' ? 'bn' : 'en';
      writeStoredLocale(next);
      return next;
    });
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = locale;
    }
  }, [locale]);

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      setLocale,
      toggleLocale,
      t: (key, fallbackEn, vars) => {
        const template = locale === 'bn' ? EN_TO_BN_DICT[key] : fallbackEn;
        return interpolateTemplate(template, vars);
      },
      td: (englishText) => translateDynamicProductText(englishText, locale),
    }),
    [locale, setLocale, toggleLocale]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
