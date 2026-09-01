import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import i18n from '../i18n';

// Interface language only — never dates/currency (dateFormat.ts / currencyFormat.ts
// stay pinned to is-IS regardless of this toggle) and never Atlas's reply language
// (that is the separate, existing useSettingsStore `language` / "AI Response
// Language" setting, which already mirrors the user's own message language on 'auto').
export type UiLanguage = 'en' | 'is';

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
        if (state) i18n.changeLanguage(state.uiLanguage);
      },
    }
  )
);
