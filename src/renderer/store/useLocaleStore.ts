import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import i18n from '../i18n';

// Interface language only — never dates/currency (dateFormat.ts / currencyFormat.ts
// stay pinned to is-IS regardless of this toggle) and never Atlas's reply language
// (that is the separate, existing useSettingsStore `language` / "AI Response
// Language" setting, which already mirrors the user's own message language on 'auto').
export type UiLanguage = 'en' | 'is';

/** The only two supported interface languages. Anything else is English. */
export function normaliseUiLanguage(value: unknown): UiLanguage {
  return value === 'is' ? 'is' : 'en';
}

interface LocaleStore {
  uiLanguage: UiLanguage;
  setUiLanguage: (lang: UiLanguage) => void;
}

export const useLocaleStore = create<LocaleStore>()(
  persist(
    (set) => ({
      uiLanguage: 'en',
      setUiLanguage: (uiLanguage) => {
        i18n.changeLanguage(uiLanguage);
        set({ uiLanguage });
      },
    }),
    {
      name: 'gunnars-ui-locale',
      version: 1,
      // localStorage rehydration is synchronous, but the callback form is the
      // documented-correct way to react to it rather than assuming timing.
      onRehydrateStorage: () => (state) => {
        if (state) i18n.changeLanguage(normaliseUiLanguage(state.uiLanguage));
      },
    }
  )
);

/**
 * Apply the persisted interface language at BOOT.
 *
 * The store above is created when this module is first imported, and its
 * `onRehydrateStorage` runs at that moment. Until this existed the ONLY importer
 * was `Settings.tsx` — which is a lazy route — so the persisted language did not
 * reach i18next until the user opened Settings. The application therefore
 * booted in English and translated itself only after a visit to Settings.
 *
 * `main.tsx` calls this before the first render, so the stored language is
 * active for the first meaningful paint. Reuse is deliberate: one persisted
 * value, one store, one i18next instance.
 *
 * A missing value keeps the application's existing English default; an
 * unreadable/corrupt value is normalised to English rather than throwing, and
 * the store is corrected so the Settings picker shows the language actually in
 * use.
 */
export function applyPersistedUiLanguage(): UiLanguage {
  const stored = useLocaleStore.getState().uiLanguage;
  const language = normaliseUiLanguage(stored);
  if (stored !== language) {
    useLocaleStore.setState({ uiLanguage: language });
  }
  if (i18n.language !== language) {
    // Resources are bundled eagerly (see i18n/index.ts), so this resolves on the
    // microtask queue and has settled long before `renderApp()` runs — the
    // bootstrap continues with an awaited adapter initialisation.
    void i18n.changeLanguage(language);
  }
  return language;
}
